/** Display facts of one `agent_tool` call, read from the recorded call and result. */
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { readAgentTool, type AgentToolOutcome } from '../card.ts'

/** Lifecycle state shown by the row. */
export type AgentCardState = 'preparing' | 'running' | 'ok' | 'error' | 'stopped'

/** Error codes of calls that ended because the turn or the agent stopped. */
const STOPPED_CODES: ReadonlySet<string | undefined> = new Set(['interrupted', 'ABORTED', 'AGENT_TOOL_STOPPED'])

/** Facts one row draws. */
export interface AgentCardModel {
  readonly state: AgentCardState
  /** Recorded facts; absent while the call streams or when the record is unreadable. */
  readonly call: AgentToolOutcome | undefined
  /** Result text, or the failure message. */
  readonly output: string
}

function parse(argsRaw: string | undefined): unknown {
  if (argsRaw === undefined) return undefined
  try {
    return JSON.parse(argsRaw)
  } catch {
    // SyntaxError: an interrupted request can store incomplete argument JSON.
    return undefined
  }
}

/**
 * Derive the row from a call at any stage. Settled facts win over announced
 * ones because agents refine titles and paths while a call runs.
 * @param props - stage and recorded block of the call.
 * @returns the display facts.
 */
export function agentCardModel(props: Pick<ToolCallViewProps, 'phase' | 'block'>): AgentCardModel {
  const { phase, block } = props
  if (phase === 'preparing' || !('callId' in block)) return { state: 'preparing', call: undefined, output: '' }
  if (!('kind' in block)) {
    return { state: 'running', call: 'argsRaw' in block ? readAgentTool(parse(block.argsRaw)) : undefined, output: '' }
  }
  const call = readAgentTool(block.meta) ?? readAgentTool(parse(block.call?.argsRaw))
  const text = block.content.flatMap(item => item.type === 'text' ? [item.text] : []).join('\n')
  let state: AgentCardState = block.isError ? 'error' : 'ok'
  if (STOPPED_CODES.has(block.error?.code)) state = 'stopped'
  return { state, call, output: call?.noOutput === true ? '' : text }
}

/**
 * Shorten an absolute path for display.
 * @param path - path the agent reported.
 * @param cwd - Session directory.
 * @param home - account home on the Host.
 * @returns the path relative to the Session directory, or with `~` for the home directory.
 */
export function displayPath(path: string, cwd: string | undefined, home: string | undefined): string {
  if (cwd !== undefined && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1)
  if (home !== undefined && path.startsWith(`${home}/`)) return `~${path.slice(home.length)}`
  return path
}
