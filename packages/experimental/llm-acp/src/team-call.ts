/**
 * Recognizes an agent's calls to the team tools by the titles agents give
 * tool calls of a Model Context Protocol server.
 * @module @deepseek-ai/dsh-llm-acp/team-call
 */
import { field } from './card.ts'
import { TEAM_SERVER } from './team-server.ts'

const TOOL = '(ask_agents|wait_for_agents|list_agents)'
/** `server: tool` (Claude Code, Codex), `mcp__server__tool`, and `tool (server MCP Server)` (Gemini CLI). */
const TITLES = [`${TEAM_SERVER}: ${TOOL}`, `mcp__${TEAM_SERVER}__${TOOL}`, `${TOOL} \\(${TEAM_SERVER} MCP Server\\)`]
  .map(pattern => new RegExp(`^${pattern}$`, 'u'))

/** One call to a team tool. */
export interface TeamCall {
  /** Text for the card and the approval prompt. */
  readonly title: string
  /** Whether the call gives a task to other agents. */
  readonly asks: boolean
}

/**
 * Read a call to a team tool.
 * @param title - the call's complete title.
 * @param rawInput - the call's arguments, directly or under `arguments`.
 * @returns the call, or `undefined` for any other tool.
 */
export function teamCall(title: string | null | undefined, rawInput: unknown): TeamCall | undefined {
  const tool = TITLES.map(pattern => pattern.exec(title ?? '')?.[1]).find(match => match !== undefined)
  switch (tool) {
    case 'ask_agents': {
      const agents = field(rawInput, 'agents') ?? field(field(rawInput, 'arguments'), 'agents')
      const names = Array.isArray(agents) ? agents.filter(name => typeof name === 'string').map(name => `@${name.replace(/^@/u, '')}`) : []
      return { title: names.length === 0 ? 'Ask other agents' : `Ask ${names.join(', ')}`, asks: true }
    }
    case 'wait_for_agents': return { title: 'Wait for other agents', asks: false }
    case 'list_agents': return { title: 'List other agents', asks: false }
    default: return undefined
  }
}
