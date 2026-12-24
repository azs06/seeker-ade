/**
 * The `agent_tool` record: each tool call an external agent runs is stored as
 * a Harness tool call whose execution waits for the agent's own result.
 * @module @deepseek-ai/dsh-llm-acp/tool
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import type { AcpAgentAdapter } from './adapter.ts'
import { AGENT_TOOL, field, readAgentTool, type AgentToolOutcome } from './card.ts'

/** Text a model reads when it continues a conversation this agent worked in. */
function resultText(text: string, outcome: AgentToolOutcome | undefined): string {
  const changed = outcome?.diffs?.map(diff => `Changed ${diff.path}`) ?? []
  const steps = outcome?.entries?.map(entry => `[${entry.status}] ${entry.content}`) ?? []
  return [text, ...changed, ...steps].filter(line => line !== '').join('\n') || 'Finished with no output.'
}

/**
 * Build the recording tool over the adapter's live turns.
 * @param adapter - source of the live calls.
 * @returns the `agent_tool` definition.
 */
export function agentTool(adapter: Pick<AcpAgentAdapter, 'liveCall'>): ToolDefinition {
  return defineTool({
    name: AGENT_TOOL,
    description: 'Records one tool call that the external coding agent on this route runs itself. The agent reports these calls; they are not requested by name.',
    parameters: {
      kind: { type: 'string', required: true, description: 'Agent Client Protocol tool kind, or `plan` for a plan update.' },
      title: { type: 'string', required: true, description: 'The agent\'s title for the call.' },
      command: { type: 'string', description: 'Shell command of an `execute` call.' },
      paths: { type: 'array', items: { type: 'string' }, description: 'Files the call names.' },
      entries: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: { content: { type: 'string', required: true }, status: { type: 'string', required: true } },
        },
        description: 'Steps of a `plan` update.',
      },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: resultText(String(field(value, 'text')), readAgentTool(field(value, 'outcome'))) }],
      presentationMeta: (_args, value) => typeof value === 'object' && value !== null && !Array.isArray(value) ? value['outcome'] ?? null : null,
    },
    // The agent already runs these calls on its own schedule.
    isConcurrencySafe: () => true,
    async execute(_args, exec) {
      const live = exec.agent === undefined ? undefined : adapter.liveCall(exec.agent.id, exec.callId)
      if (live === undefined) {
        throw new HarnessError('The external agent that made this call is no longer running it.', 'AGENT_TOOL_UNAVAILABLE')
      }
      const onAbort = (): void => { live.cancel(exec.signal.reason) }
      exec.signal.addEventListener('abort', onAbort, { once: true })
      if (exec.signal.aborted) onAbort()
      try {
        const { outcome, text, failure } = await live.call.settled
        exec.signal.throwIfAborted()
        if (failure === 'failed') throw new HarnessError(text || 'The agent reported that this call failed.', 'AGENT_TOOL_FAILED')
        if (failure === 'stopped') throw new HarnessError('The agent stopped before this call finished.', 'AGENT_TOOL_STOPPED')
        return {
          text,
          outcome: {
            kind: outcome.kind,
            title: outcome.title,
            ...(outcome.command === undefined ? {} : { command: outcome.command }),
            ...(outcome.exitCode === undefined ? {} : { exitCode: outcome.exitCode }),
            ...(outcome.noOutput === undefined ? {} : { noOutput: outcome.noOutput }),
            ...(outcome.diffsOmitted === undefined ? {} : { diffsOmitted: outcome.diffsOmitted }),
            ...(outcome.paths === undefined ? {} : { paths: [...outcome.paths] }),
            ...(outcome.entries === undefined
              ? {}
              : { entries: outcome.entries.map(({ content, status }) => ({ content, status })) }),
            ...(outcome.diffs === undefined
              ? {}
              : { diffs: outcome.diffs.map(({ path, oldText, newText }) => ({ path, oldText, newText })) }),
          },
        }
      } finally {
        exec.signal.removeEventListener('abort', onAbort)
      }
    },
  })
}

/**
 * Offer `agent_tool` to exactly the agents whose current route is an external agent.
 * @param ctx - plugin scope with `tools` and `agents`.
 * @param adapter - adapter owning the live turns.
 */
export function installAgentTool(ctx: Context, adapter: AcpAgentAdapter): void {
  const registry = new AgentToolRegistry()
  ctx.effect(() => registry.register(agentTool(adapter)), 'llm-acp.agent-tool')
  ctx.tools.include(registry)
  followRoute(ctx, (agent) => {
    registry.set(agent, adapter.serves(agent.model.current()?.provider) ? [AGENT_TOOL] : [])
  })
}

/**
 * Run a check for every agent now and whenever its route may have changed.
 * @param ctx - plugin scope with `agents`.
 * @param check - reads the agent's current route.
 */
export function followRoute(ctx: Context, check: (agent: Agent) => void): void {
  ctx.on('agent/created', ({ agent }) => { check(agent) })
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'model/selection' && event.type !== 'request/header' && event.type !== 'agent-preset/selected') return
    const agent = ctx.agents.get(session.id)
    if (agent !== undefined) check(agent)
  })
  for (const agent of ctx.agents.list()) check(agent)
}
