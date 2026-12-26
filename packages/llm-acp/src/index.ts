/**
 * ACP agents as model routes: each configured Agent Client Protocol agent
 * (Claude Code, Codex, pi, opencode, or any other) registers one provider on
 * `ctx.llm`. A Session that selects the route sends its person-typed messages
 * to one persistent remote ACP session and records the agent's reply, thoughts,
 * tool calls, and plans in its own transcript. The agent runs its own model,
 * tools, and context in the Session's working directory.
 * @module @deepseek-ai/dsh-llm-acp
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-llm'
import { AcpAgentAdapter } from './adapter.ts'
import { installCommands } from './commands.ts'
import { assertConfig } from './config.ts'
import { installAgentTool } from './tool.ts'

export const name = 'llm-acp'
export const inject = ['llm', 'subprocess']

/**
 * How a route answers the agent's permission requests: `ask` routes each one
 * to `ctx.approval` for the Session's agent (rejecting when no answerer is
 * composed, and allowing once when the person gave the Session full access),
 * `allow` selects the agent's allow-once option, and `reject`
 * declines.
 */
export type PermissionPolicy = 'ask' | 'allow' | 'reject'

/** How a route gives the agent the team tool server. */
export type ToolServerDelivery = 'acp' | 'pi'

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
  /** How the team tool server reaches the agent: `acp` offers it in `session/new`; `pi` writes a temporary pi agent directory. */
  toolServerDelivery?: ToolServerDelivery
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
  /** How long an agent may take to acknowledge a cancelled turn before its process is replaced (ms). */
  cancelGraceMs: number
  /** Start each agent once in the background to list its models, efforts, and slash commands. */
  discoverModels: boolean
  /** Limit on one background listing, including a first package download (ms). */
  discoveryTimeoutMs: number
  /** How long a background listing waits for slash commands after the models arrive (ms). */
  discoveryCommandsMs: number
  /** Quiet time after a tool call's last update before the call is recorded (ms). */
  toolAnnounceDelayMs: number
  /** Recording limit, in characters, for one tool call's output and for its file changes. */
  maxToolOutputChars: number
  /** Give each agent tools to ask the other configured agents and their models for help. */
  teamwork: boolean
  /** Longest time one team tool call waits for answers; agents limit how long a tool may run (ms). */
  teamWaitMs: number
}

const AgentRoute: z<AgentRoute> = z.object({
  provider: z.string().required().description('Provider id on the model picker, for example claude-code.'),
  name: z.string().required().description('Display name in the model picker.'),
  command: z.string().required().description('Executable that starts the agent ACP server on stdio.'),
  args: z.array(z.string()).default([]).description('Arguments passed to the command.'),
  env: z.dict(z.string()).default({}).description('Explicit environment for the agent, layered over the credential-scrubbed parent environment.'),
  toolServerDelivery: z.union(['acp', 'pi'] as const satisfies readonly ToolServerDelivery[]).default('acp').description('How the team tool server reaches the agent: acp offers it in session/new; pi writes a temporary pi agent directory because pi-acp ignores ACP MCP servers.'),
  permission: z.union(['ask', 'allow', 'reject'] as const).default('ask').description('Answer policy for the agent permission requests.'),
  contextWindow: z.natural().min(1).default(1_000_000).description('Context window in tokens reported to the Harness; the agent manages its own context.'),
})

export const Config: z<Config> = z.object({
  agents: z.array(AgentRoute).required().description('Agents to expose, one provider route each.'),
  disposeEofGraceMs: z.natural().default(6_000).description('Window after stdin EOF for an agent to exit before termination (ms).'),
  disposeGraceMs: z.natural().default(3_000).description('POSIX SIGTERM-to-SIGKILL grace when terminating an agent (ms).'),
  cancelGraceMs: z.natural().default(15_000).description('How long an agent may take to acknowledge a cancelled turn before its process is replaced (ms).'),
  discoverModels: z.boolean().default(true).description('Start each agent once in the background to list its models, efforts, and slash commands.'),
  discoveryTimeoutMs: z.natural().default(120_000).description('Limit on one background listing, including a first package download (ms).'),
  discoveryCommandsMs: z.natural().default(2_000).description('How long a background listing waits for slash commands after the models arrive (ms).'),
  toolAnnounceDelayMs: z.natural().default(300).description('Quiet time after a tool call\'s last update before the call is recorded (ms).'),
  maxToolOutputChars: z.natural().min(1).default(200_000).description('Recording limit, in characters, for one tool call\'s output and for its file changes.'),
  teamwork: z.boolean().default(true).description('Give each agent tools to ask the other configured agents and their models for help.'),
  teamWaitMs: z.natural().default(45_000).description('Longest time one team tool call waits for answers; agents limit how long a tool may run (ms).'),
})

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
  const providers = config.agents.map(route => route.provider)
  const registration = ctx.llm.registerAdapter(providers, adapter)
  // Re-registering the same routes tells selectors to read the changed catalog.
  adapter.onCatalogChange = () => { registration.replace(providers) }
  ctx.on('agent/disposed', ({ agent }) => {
    void adapter.close(agent.id)
  })
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle') adapter.endTurn(agent.id)
  })
  ctx.effect(() => () => adapter.dispose(), 'llm-acp agents')
  ctx.inject(['tools', 'agents'], (scope) => { installAgentTool(scope, adapter) })
  ctx.inject(['commands', 'agents'], (scope) => { installCommands(scope, adapter) })
}
