/**
 * Recorded arguments and result metadata of one external-agent tool call,
 * shared by the Host tool that writes them and the Web card that reads them.
 * @module @deepseek-ai/dsh-llm-acp/card
 */

/** Model id every route lists: the agent keeps the model its own settings choose. */
export const AGENT_MODEL = 'agent'

/** Wire name of the Harness tool that records an external agent's tool activity. */
export const AGENT_TOOL = 'agent_tool'

/** One file change an agent reported. */
export interface AgentDiff {
  readonly path: string
  /** Prior text, or `null` for a new file. */
  readonly oldText: string | null
  readonly newText: string
}

/** One step of an agent's plan. */
export interface AgentPlanEntry {
  readonly content: string
  /** ACP plan status, such as `pending`, `in_progress`, or `completed`. */
  readonly status: string
}

/** Facts known when the agent starts a tool call. */
export interface AgentToolCall {
  /** ACP tool kind, such as `read`, `edit`, or `execute`; `plan` marks a plan update. */
  readonly kind: string
  /** The agent's own title for the call. */
  readonly title: string
  /** Shell command of an `execute` call, when the agent reports one. */
  readonly command?: string
  /** Files the call names. */
  readonly paths?: readonly string[]
  /** Plan steps of a `plan` call. */
  readonly entries?: readonly AgentPlanEntry[]
}

/** Facts known when the call settles; the agent may refine the title while it runs. */
export interface AgentToolOutcome extends AgentToolCall {
  readonly diffs?: readonly AgentDiff[]
  /** Exit status of an `execute` call, when the agent reports one. */
  readonly exitCode?: number
  /** Set when the agent reported no output text. */
  readonly noOutput?: true
  /** Set when file changes exceeded the recording limit and were left out. */
  readonly diffsOmitted?: true
}

/**
 * Read one field of an unvalidated value.
 * @param value - parsed JSON or another untrusted value.
 * @param key - field name.
 * @returns the field, or `undefined` when the value is not an object.
 */
export function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
}

function listOf<T>(value: unknown, read: (item: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value.map(read)
  return items.every(item => item !== undefined) ? items : undefined
}

/**
 * Validate recorded call facts.
 * @param value - parsed call arguments or result metadata from the Session log.
 * @returns the facts, or `undefined` when the record is not an agent tool call.
 */
export function readAgentTool(value: unknown): AgentToolOutcome | undefined {
  const kind = field(value, 'kind')
  const title = field(value, 'title')
  if (typeof kind !== 'string' || typeof title !== 'string') return undefined
  const command = field(value, 'command')
  const exitCode = field(value, 'exitCode')
  const paths = listOf(field(value, 'paths'), item => typeof item === 'string' ? item : undefined)
  const entries = listOf(field(value, 'entries'), (item) => {
    const content = field(item, 'content')
    const status = field(item, 'status')
    return typeof content === 'string' && typeof status === 'string' ? { content, status } : undefined
  })
  const diffs = listOf(field(value, 'diffs'), (item) => {
    const path = field(item, 'path')
    const oldText = field(item, 'oldText')
    const newText = field(item, 'newText')
    return typeof path === 'string' && typeof newText === 'string' && (oldText === null || typeof oldText === 'string')
      ? { path, oldText, newText }
      : undefined
  })
  return {
    kind,
    title,
    ...typeof command === 'string' ? { command } : {},
    ...typeof exitCode === 'number' ? { exitCode } : {},
    ...paths === undefined ? {} : { paths },
    ...entries === undefined ? {} : { entries },
    ...diffs === undefined ? {} : { diffs },
    ...field(value, 'noOutput') === true ? { noOutput: true } : {},
    ...field(value, 'diffsOmitted') === true ? { diffsOmitted: true } : {},
  }
}
