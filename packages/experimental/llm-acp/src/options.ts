/**
 * Models, efforts, and modes an ACP agent offers through its session
 * configuration options.
 * @module @deepseek-ai/dsh-llm-acp/options
 */
import type { SessionConfigOption, SessionModeState } from '@agentclientprotocol/sdk'

/** One value a person can choose. */
export interface AgentChoice {
  /** Value sent back to the agent. */
  readonly id: string
  readonly name: string
  readonly description?: string
}

/** One selectable setting of a remote session. */
export interface AgentSelect {
  /** ACP option id; absent for modes an agent offers only through `session/set_mode`. */
  readonly configId?: string
  readonly current: string
  readonly choices: readonly AgentChoice[]
}

/** Settings of one remote session that the Harness exposes. */
export interface AgentOptions {
  readonly model?: AgentSelect
  readonly effort?: AgentSelect
  readonly mode?: AgentSelect
}

/** Drop the description key when the agent sends none. */
function choice(id: string, name: string, description: string | null | undefined): AgentChoice {
  return { id, name, ...description === undefined || description === null || description === '' ? {} : { description } }
}

/** Find the select option of one ACP category, flattening grouped values. */
function selectOf(options: readonly SessionConfigOption[], category: string): AgentSelect | undefined {
  for (const option of options) {
    if (option.category !== category || option.type !== 'select') continue
    const choices = option.options.flatMap(entry => 'options' in entry
      ? entry.options.map(item => choice(item.value, `${entry.name}/${item.name}`, item.description))
      : [choice(entry.value, entry.name, entry.description)])
    return { configId: option.id, current: option.currentValue, choices }
  }
  return undefined
}

/**
 * Read the settings the Harness exposes from an agent's session state.
 * @param options - ACP configuration options, when the agent sends them.
 * @param modes - ACP mode state, used when no configuration option covers modes.
 * @returns the model, effort, and mode settings the agent offers.
 */
export function readOptions(
  options: readonly SessionConfigOption[] | null | undefined,
  modes?: SessionModeState | null,
): AgentOptions {
  const listed = options ?? []
  const model = selectOf(listed, 'model')
  const effort = selectOf(listed, 'thought_level')
  const mode = selectOf(listed, 'mode') ?? (modes === undefined || modes === null
    ? undefined
    : { current: modes.currentModeId, choices: modes.availableModes.map(item => choice(item.id, item.name, item.description)) })
  return {
    ...model === undefined ? {} : { model },
    ...effort === undefined ? {} : { effort },
    ...mode === undefined ? {} : { mode },
  }
}

/** Value agents use for "keep my own default", which the Harness already offers as the unset choice. */
export const AGENT_DEFAULT = 'default'

/**
 * List the choices of a setting that differ from the agent's own default.
 * @param select - a setting, when the agent offers it.
 * @returns the choices to show beside the default entry.
 */
export function explicitChoices(select: AgentSelect | undefined): readonly AgentChoice[] {
  return select?.choices.filter(item => item.id !== AGENT_DEFAULT) ?? []
}
