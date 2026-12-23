/** Which models the picker lists, and the letters that stand for an agent. */
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'

/** Models listed before the person asks for more. */
const SHORT_LIST = 6

/** One provider group of the shared model catalog. */
export type AgentGroup = ModelDirectoryState['groups'][number]

/** Reasoning efforts one model offers. */
type Reasoning = NonNullable<AgentGroup['models'][number]['reasoning']>

/** One listed model with the agent that runs it. */
export interface ModelRow {
  /** Identity across agents, also the stored favorite. */
  readonly key: string
  readonly agent: Pick<AgentGroup, 'id' | 'name'>
  readonly model: AgentGroup['models'][number]
}

/** What the person is looking at. */
export interface RowRequest {
  /** Selected agent id, or `undefined` for the favorites. */
  readonly agent: string | undefined
  /** Search text; any text searches every agent. */
  readonly query: string
  readonly favorites: readonly string[]
  /** Key of the model in use. */
  readonly current: string | undefined
  /** Whether the person asked for the complete list. */
  readonly expanded: boolean
}

/**
 * Identify one model of one agent.
 * @param agent - provider id.
 * @param model - model id.
 * @returns the key.
 */
export function modelKey(agent: string, model: string): string {
  return JSON.stringify([agent, model])
}

/**
 * List the models to show.
 * @param groups - agents in catalog order.
 * @param request - selected agent, search text, and favorites.
 * @returns the rows, and whether the list was shortened. The model in use is never left out.
 */
export function listRows(
  groups: readonly AgentGroup[], request: RowRequest,
): { readonly rows: readonly ModelRow[]; readonly shortened: boolean } {
  const { agent, query, favorites, current, expanded } = request
  const all = groups.flatMap(group => group.models.map((model): ModelRow => ({ key: modelKey(group.id, model.id), agent: group, model })))
  if (query.trim() !== '') {
    const index = new TextSearchIndex(all, row => ({
      fuzzy: [row.model.name, row.model.id], substring: [row.agent.name, row.model.description],
    }))
    return { rows: index.search(query), shortened: false }
  }
  if (agent === undefined) return { rows: all.filter(row => favorites.includes(row.key)), shortened: false }
  const rows = all.filter(row => row.agent.id === agent)
  // Hiding a single row would take as much room as showing it.
  const shortened = !expanded && rows.length > SHORT_LIST + 1 && rows.findIndex(row => row.key === current) < SHORT_LIST
  return { rows: shortened ? rows.slice(0, SHORT_LIST) : rows, shortened }
}

/**
 * Abbreviate an agent's name to two letters, such as `CC` for Claude Code.
 * @param name - display name.
 * @returns the letters.
 */
export function agentLetters(name: string): string {
  const [first = '', second] = name.trim().split(/[\s-]+/u)
  const [initial = '', next = ''] = Array.from(first)
  return initial.toUpperCase() + (second === undefined ? next : Array.from(second).slice(0, 1).join('').toUpperCase())
}

/**
 * List the efforts to offer for a model. DeepSeek's own routes give poor
 * results with thinking disabled, so `off` is offered there only as the default.
 * @param agent - provider id.
 * @param reasoning - the model's efforts.
 * @returns the efforts in catalog order.
 */
export function offeredEfforts(agent: string, reasoning: Reasoning): Reasoning['efforts'] {
  if (agent !== 'deepseek-account' && agent !== 'deepseek-official') return reasoning.efforts
  return reasoning.efforts.filter(effort => effort.id !== 'off' || effort.id === reasoning.defaultEffort)
}
