/** Which models the picker lists, and the letters that stand for an agent. */
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { readEffort } from '@deepseek-ai/dsh-llm-acp/ultracode'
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

/** Pre-indexed model rows reusable across search keystrokes and tab switches. */
export interface RowCatalog {
  readonly all: readonly ModelRow[]
  readonly byAgent: ReadonlyMap<string, readonly ModelRow[]>
  readonly search: (query: string) => readonly ModelRow[]
}

/**
 * Flatten and index catalog groups once so search keystrokes reuse the search index.
 * @param groups - agents in catalog order.
 * @returns pre-indexed row lookup and search helper.
 */
export function createRowCatalog(groups: readonly AgentGroup[]): RowCatalog {
  const all: ModelRow[] = []
  const byAgent = new Map<string, ModelRow[]>()
  for (const group of groups) {
    const groupRows: ModelRow[] = []
    for (const model of group.models) {
      const row: ModelRow = { key: modelKey(group.id, model.id), agent: group, model }
      all.push(row)
      groupRows.push(row)
    }
    byAgent.set(group.id, groupRows)
  }
  let index: TextSearchIndex<ModelRow> | undefined
  return {
    all,
    byAgent,
    search: (query: string) => {
      index ??= new TextSearchIndex(all, row => ({
        fuzzy: [row.model.name, row.model.id], substring: [row.agent.name, row.model.description],
      }))
      return index.search(query)
    },
  }
}

/**
 * Filter a pre-indexed {@link RowCatalog} for the active tab, search query, and favorites.
 * @param catalog - pre-indexed row catalog.
 * @param request - selected agent, search text, and favorites.
 * @param favoriteSet - optional precomputed set of favorite keys for O(1) membership checks.
 * @returns the rows, and whether the list was shortened. The model in use is never left out.
 */
export function selectRows(
  catalog: RowCatalog, request: RowRequest, favoriteSet?: ReadonlySet<string>,
): { readonly rows: readonly ModelRow[]; readonly shortened: boolean } {
  const { agent, query, favorites, current, expanded } = request
  if (query.trim() !== '') return { rows: catalog.search(query), shortened: false }
  if (agent === undefined) {
    const allowed = favoriteSet ?? new Set(favorites)
    return { rows: catalog.all.filter(row => allowed.has(row.key)), shortened: false }
  }
  const rows = catalog.byAgent.get(agent) ?? []
  // Hiding a single row would take as much room as showing it.
  const shortened = !expanded && rows.length > SHORT_LIST + 1 && rows.findIndex(row => row.key === current) < SHORT_LIST
  return { rows: shortened ? rows.slice(0, SHORT_LIST) : rows, shortened }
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
  return selectRows(createRowCatalog(groups), request)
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

/** What the reasoning column offers for one model. */
export interface EffortMenu {
  /** Efforts in catalog order. */
  readonly efforts: Reasoning['efforts']
  /** Whether the model offers Ultracode. */
  readonly ultracode: boolean
}

/**
 * Read a model's efforts, with the entries that combine an effort with Ultracode taken together as one switch.
 * DeepSeek's own routes give poor results with thinking disabled, so `off` is offered there only as the default.
 * @param agent - provider id.
 * @param reasoning - the model's efforts.
 * @returns the efforts and whether Ultracode can be switched.
 */
export function effortMenu(agent: string, reasoning: Reasoning): EffortMenu {
  const ultracode = reasoning.efforts.some(effort => readEffort(effort.id).ultracode)
  const ownRoute = agent === 'deepseek-account' || agent === 'deepseek-official'
  const efforts = reasoning.efforts.filter(({ id }) => {
    if (ultracode) return !readEffort(id).ultracode
    return !ownRoute || id !== 'off' || id === reasoning.defaultEffort
  })
  return { efforts, ultracode }
}
