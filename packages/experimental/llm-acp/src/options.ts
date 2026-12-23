/**
 * Models, efforts, modes, and the Ultracode setting an ACP agent offers through its session
 * configuration options.
 * @module @deepseek-ai/dsh-llm-acp/options
 */
import type { SessionConfigOption, SessionModeState } from '@agentclientprotocol/sdk'
import { OWN_EFFORT, ULTRACODE, ultracodeEffort } from './ultracode.ts'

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
  /** Claude Code's switch, with the choices {@link ULTRACODE_ON} and {@link ULTRACODE_OFF}. */
  readonly ultracode?: AgentSelect
}

/** The settings whose choices depend on the model in use. */
export type ModelSettings = Pick<AgentOptions, 'effort' | 'ultracode'>

/** Ultracode choice that turns the setting on. */
export const ULTRACODE_ON = 'on'
/** Ultracode choice that turns the setting off. */
export const ULTRACODE_OFF = 'off'
/** ACP option id; the option's category also holds unrelated settings. */
const ULTRACODE_OPTION = 'ultracode'

/** The agent's own model and effort, before a person chose others. */
export interface ConfiguredChoices {
  readonly model?: string
  readonly effort?: string
}

/** Drop the description key when the agent sends none. */
function choice(id: string, name: string, description: string | null | undefined): AgentChoice {
  return { id, name, ...description === undefined || description === null || description === '' ? {} : { description } }
}

/** Find the first select option that matches, flattening grouped values. */
function selectOf(
  options: readonly SessionConfigOption[], matches: (option: SessionConfigOption) => boolean,
): AgentSelect | undefined {
  for (const option of options) {
    if (option.type !== 'select' || !matches(option)) continue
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
 * @returns the model, effort, mode, and Ultracode settings the agent offers.
 */
export function readOptions(
  options: readonly SessionConfigOption[] | null | undefined,
  modes?: SessionModeState | null,
): AgentOptions {
  const listed = options ?? []
  const model = selectOf(listed, option => option.category === 'model')
  const effort = selectOf(listed, option => option.category === 'thought_level')
  const mode = selectOf(listed, option => option.category === 'mode') ?? (modes === undefined || modes === null
    ? undefined
    : { current: modes.currentModeId, choices: modes.availableModes.map(item => choice(item.id, item.name, item.description)) })
  const ultracode = selectOf(listed, option => option.id === ULTRACODE_OPTION)
  return {
    ...model === undefined ? {} : { model },
    ...effort === undefined ? {} : { effort },
    ...mode === undefined ? {} : { mode },
    ...ultracode === undefined ? {} : { ultracode },
  }
}

/** Value agents use for "keep my own default", which the Harness already offers as the unset choice. */
export const AGENT_DEFAULT = OWN_EFFORT

/**
 * List the choices of a setting that differ from the agent's own default.
 * @param select - a setting, when the agent offers it.
 * @returns the choices to show beside the default entry.
 */
export function explicitChoices(select: AgentSelect | undefined): readonly AgentChoice[] {
  return select?.choices.filter(item => item.id !== AGENT_DEFAULT) ?? []
}

/**
 * Name the model an agent uses when the person chooses none.
 * @param select - the agent's models, when it offers a choice.
 * @param configured - id of the agent's own model.
 * @returns the model's name, or `undefined` when the agent does not say which model it is.
 */
export function configuredModelName(select: AgentSelect | undefined, configured: string | undefined): string | undefined {
  const own = select?.choices.find(item => item.id === configured)
  if (own === undefined || own.id !== AGENT_DEFAULT) return own?.name
  // A default entry names its model only in its description, such as "Opus 5.6".
  return explicitChoices(select).find(item => item.name === own.description)?.name
}

/**
 * List efforts, then the same efforts in combination with Ultracode.
 * @param efforts - efforts a model offers.
 * @returns the plain and the combined efforts, and Ultracode with the agent's own effort.
 */
export function withUltracode(efforts: readonly AgentChoice[]): readonly AgentChoice[] {
  return [
    ...efforts,
    { id: ultracodeEffort(undefined), name: ULTRACODE },
    ...efforts.map(item => ({ ...item, id: ultracodeEffort(item.id), name: `${item.name} · ${ULTRACODE}` })),
  ]
}

/**
 * List what a person can choose as the effort of one model.
 * @param settings - what the model offers.
 * @returns the efforts, also in combination with Ultracode when the model offers it.
 */
export function effortChoices(settings: ModelSettings): readonly AgentChoice[] {
  const efforts = explicitChoices(settings.effort)
  return settings.ultracode === undefined ? efforts : withUltracode(efforts)
}
