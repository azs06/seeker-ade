/**
 * ACP agents as model routes: each configured Agent Client Protocol agent
 * (Claude Code, Codex, pi, opencode, or any other) registers one provider on
 * `ctx.llm`. A Session that selects the route sends its person-typed messages
 * to one persistent remote ACP session and streams the agent's reply, thoughts,
 * tool activity, and plans back as assistant text and reasoning. The agent
 * runs its own model, tools, and context in the Session's working directory.
 * @module @deepseek-ai/dsh-llm-acp
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { RequestPermissionRequest, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { LlmAdapter, LlmError, resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, ResolvedRetryPolicy, StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-working-directory'
import { AGENT_MODEL, assertConfig } from './config.ts'
import { AcpConnection } from './connection.ts'
import { ChunkWriter, finishReasonOf, splitPendingInput, toAcpPrompt, transcriptOf, UpdateDescriber } from './translate.ts'

export const name = 'llm-acp'
export const inject = ['llm', 'subprocess']

/**
 * How a route answers the agent's permission requests: `ask` routes each one
 * to `ctx.approval` for the Session's agent (rejecting when no answerer is
 * composed), `allow` selects the agent's allow-once option, and `reject`
 * declines.
 */
export type PermissionPolicy = 'ask' | 'allow' | 'reject'

/** One ACP agent exposed as a provider route. */
export interface AgentRoute {
  /** Provider id on `ctx.llm`, for example `claude-code`. */
  provider: string
  /** Display name in the model picker. */
  name: string
  /** Executable that starts the agent's ACP server on stdio. */
  command: string
  /** Arguments passed to {@link command}. */
  args: string[]
  /** Explicit environment for the agent, layered over the scrubbed parent environment. */
  env: Record<string, string>
  /** Answer policy for the agent's permission requests. */
  permission: PermissionPolicy
  /**
   * Context window, in tokens, the route reports to the Harness. The agent
   * manages its own context; the Harness reads this only to decide whether
   * its stored text transcript needs compaction before a model switch.
   */
  contextWindow: number
}

/** Plugin settings. */
export interface Config {
  /** Agents to expose, one provider route each. */
  agents: AgentRoute[]
  /** Window after stdin EOF for an agent to exit before termination (ms). */
  disposeEofGraceMs: number
  /** POSIX SIGTERM-to-SIGKILL grace when terminating an agent (ms). */
  disposeGraceMs: number
}

/**
 * A failed agent turn is never re-sent: the agent may already have acted on
 * the prompt, so a retry could repeat its side effects.
 */
const NO_RETRY: ResolvedRetryPolicy = resolveRetryPolicy({ mode: 'normal', maxRetries: 0 }, 'llm-acp')

const AgentRoute: z<AgentRoute> = z.object({
  provider: z.string().required().description('Provider id on the model picker, for example claude-code.'),
  name: z.string().required().description('Display name in the model picker.'),
  command: z.string().required().description('Executable that starts the agent ACP server on stdio.'),
  args: z.array(z.string()).default([]).description('Arguments passed to the command.'),
  env: z.dict(z.string()).default({}).description('Explicit environment for the agent, layered over the credential-scrubbed parent environment.'),
  permission: z.union(['ask', 'allow', 'reject'] as const).default('ask').description('Answer policy for the agent permission requests.'),
  contextWindow: z.natural().min(1).default(1_000_000).description('Context window in tokens reported to the Harness; the agent manages its own context.'),
})

export const Config: z<Config> = z.object({
  agents: z.array(AgentRoute).required().description('Agents to expose, one provider route each.'),
  disposeEofGraceMs: z.natural().default(6_000).description('Window after stdin EOF for an agent to exit before termination (ms).'),
  disposeGraceMs: z.natural().default(3_000).description('POSIX SIGTERM-to-SIGKILL grace when terminating an agent (ms).'),
})

/** Pick the agent's option of `kind`, or answer cancelled when it offers none. */
function selectOption(request: RequestPermissionRequest, kinds: readonly string[]): RequestPermissionResponse {
  const option = request.options.find(candidate => kinds.includes(candidate.kind))
  return option === undefined
    ? { outcome: { outcome: 'cancelled' } }
    : { outcome: { outcome: 'selected', optionId: option.optionId } }
}

/** Live remote sessions keyed by provider and harness Session id. */
type ConnectionKey = `${string}\u0000${string}`

/** Adapter serving every configured agent route. */
class AcpAgentAdapter extends LlmAdapter {
  private readonly routes: ReadonlyMap<string, AgentRoute>
  private readonly connections = new Map<ConnectionKey, Promise<AcpConnection>>()

  constructor(private readonly ctx: Context, private readonly config: Config) {
    super()
    this.routes = new Map(config.agents.map(route => [route.provider, route]))
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: this.route(provider).name }
  }

  override providerRetryPolicy(_provider: string): ResolvedRetryPolicy {
    return NO_RETRY
  }

  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve([this.modelInfo(provider)])
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    if (model !== AGENT_MODEL) return Promise.reject(new LlmError(`${this.route(provider).name} serves only model "${AGENT_MODEL}"`, 'INVALID_REQUEST'))
    return Promise.resolve({ ...this.modelInfo(provider), context: { contextWindow: this.route(provider).contextWindow } })
  }

  private modelInfo(provider: string): LlmModelInfo {
    return { provider, id: AGENT_MODEL, name: this.route(provider).name, inputModalities: ['text'] }
  }

  override async * stream(options: GenerateOptions<string>): AsyncIterable<StreamChunk> {
    const route = this.route(options.provider)
    const signal = options.signal ?? new AbortController().signal
    if (options.purpose !== undefined || options.sessionId === undefined) {
      throw new LlmError(`${route.name} answers only Session conversation turns`, 'INVALID_REQUEST')
    }
    const agent = this.ctx.get('agents')?.get(options.sessionId)
    if (agent === undefined) throw new LlmError(`${route.name} needs a live agent for this Session`, 'INVALID_REQUEST')

    const key: ConnectionKey = `${route.provider}\u0000${options.sessionId}`
    const { history, input } = splitPendingInput(options.messages)
    const existing = this.connections.get(key)
    const fresh = existing === undefined
    const connection = await (existing ?? this.connect(key, route, agent, signal))
    const prompt = toAcpPrompt(input, fresh ? transcriptOf(history) : undefined)
    if (prompt.length === 0) throw new LlmError(`${route.name} received no user text to answer`, 'INVALID_REQUEST')

    // Updates arrive as notifications while the prompt request is pending.
    const writer = new ChunkWriter()
    const describer = new UpdateDescriber()
    const queue: StreamChunk[] = []
    let wake: (() => void) | undefined
    const turn = connection.prompt(prompt, (update) => {
      const content = describer.describe(update)
      if (content === undefined) return
      queue.push(...writer.push(content.kind, content.text))
      wake?.()
    }, signal)
    const state = { settled: false }
    const done = turn.then(
      (reason) => { state.settled = true; wake?.(); return reason },
      (error: unknown) => { state.settled = true; wake?.(); throw error },
    )
    done.catch(() => { /* rethrown below after draining */ })
    try {
      while (!state.settled || queue.length > 0) {
        if (queue.length > 0) {
          yield* queue.splice(0)
          continue
        }
        await new Promise<void>((resolve) => { wake = resolve })
        wake = undefined
      }
      const reason = await done
      yield* writer.close()
      yield { type: 'finish', reason: finishReasonOf(reason) }
    } catch (error: unknown) {
      if (connection.failed) this.drop(key, connection)
      throw error
    }
  }

  /**
   * Close the remote sessions of one harness Session, or of every Session.
   * @param sessionId - the harness Session, or `undefined` for all of them.
   * @returns resolves once every closed agent process has exited; failures are logged.
   */
  close(sessionId?: string): Promise<void> {
    const closing: Promise<AcpConnection>[] = []
    for (const [key, pending] of this.connections) {
      if (sessionId !== undefined && !key.endsWith(`\u0000${sessionId}`)) continue
      this.connections.delete(key)
      closing.push(pending)
    }
    return this.release(closing)
  }

  private route(provider: string): AgentRoute {
    const route = this.routes.get(provider)
    /* v8 ignore if -- the LLM runtime routes only the providers this adapter registered */
    if (route === undefined) {
      throw /* plain-error: the LLM runtime routes only registered providers, so reaching this is a defect. */ new Error(`llm-acp: provider "${provider}" is not registered`)
    }
    return route
  }

  private drop(key: ConnectionKey, connection: AcpConnection): void {
    this.connections.delete(key)
    void this.release([Promise.resolve(connection)])
  }

  /** Stop agent processes; a connection that failed to open has nothing to stop. */
  private async release(pending: readonly Promise<AcpConnection>[]): Promise<void> {
    const results = await Promise.allSettled(pending.map(async connection => (await connection).dispose()))
    for (const result of results) {
      /* v8 ignore if -- the subprocess provider lost its managed range, or the connection failed to open while closing */
      if (result.status === 'rejected') this.ctx.logger.warn('llm-acp: agent teardown failed: %o', result.reason)
    }
  }

  private connect(key: ConnectionKey, route: AgentRoute, agent: Agent, signal: AbortSignal): Promise<AcpConnection> {
    const workingDirectory = this.ctx.get('workingDirectory')
    if (workingDirectory === undefined) {
      return Promise.reject(new LlmError(`${route.name} needs dsh-working-directory to choose its directory`, 'INVALID_CONFIG'))
    }
    const pending = AcpConnection.open({
      command: route.command,
      args: route.args,
      env: route.env,
      cwd: workingDirectory.get(agent.session),
      disposeEofGraceMs: this.config.disposeEofGraceMs,
      disposeGraceMs: this.config.disposeGraceMs,
      spawn: spec => this.ctx.subprocess.spawn(spec),
      answerPermission: (request, promptSignal) => this.answerPermission(route, agent, request, promptSignal),
    }, signal)
    this.connections.set(key, pending)
    pending.catch(() => {
      /* v8 ignore else -- closing the Session already removed the entry */
      if (this.connections.get(key) === pending) this.connections.delete(key)
    })
    return pending
  }

  private async answerPermission(
    route: AgentRoute,
    agent: Agent,
    request: RequestPermissionRequest,
    signal: AbortSignal,
  ): Promise<RequestPermissionResponse> {
    switch (route.permission) {
      case 'allow':
        return selectOption(request, ['allow_once', 'allow_always'])
      case 'reject':
        return selectOption(request, ['reject_once', 'reject_always'])
      case 'ask': {
        const approval = this.ctx.get('approval')
        if (approval === undefined) return selectOption(request, ['reject_once', 'reject_always'])
        const outcome = await approval.request({
          agent,
          toolName: `${route.name}: ${request.toolCall.kind ?? 'other'}`,
          reason: request.toolCall.title ?? request.toolCall.toolCallId,
          signal,
        })
        return outcome === 'allowed-once'
          ? selectOption(request, ['allow_once', 'allow_always'])
          : selectOption(request, ['reject_once', 'reject_always'])
      }
      /* v8 ignore next 2 -- the config schema admits only the policies above */
      default:
        return route.permission satisfies never
    }
  }
}

/**
 * Register one provider route per configured agent for this plugin's
 * lifetime, close an agent's remote sessions when its harness agent is
 * disposed, and close all of them when the plugin unloads.
 * @param ctx - plugin context providing `llm` and `subprocess`.
 * @param config - validated settings.
 */
export function apply(ctx: Context, config: Config): void {
  assertConfig(config)
  const adapter = new AcpAgentAdapter(ctx, config)
  ctx.llm.registerAdapter(config.agents.map(route => route.provider), adapter)
  ctx.on('agent/disposed', ({ agent }) => {
    void adapter.close(agent.id)
  })
  ctx.effect(() => () => adapter.close(), 'llm-acp agents')
}
