/**
 * Reasoning effort ids that also state whether the agent's Ultracode setting is
 * on. The model selection stores one effort id, so the pair travels with it.
 * @module @deepseek-ai/dsh-llm-acp/ultracode
 */

/** Display name of the setting; a product name, so it is not translated. */
export const ULTRACODE = 'Ultracode'

/** Effort id that keeps the agent's own effort, for agents and in combined ids. */
export const OWN_EFFORT = 'default'

const SUFFIX = '+ultracode'

/** What one effort id asks for. */
export interface EffortChoice {
  /** The agent's effort, or `undefined` for the agent's own. */
  readonly effort: string | undefined
  readonly ultracode: boolean
}

/**
 * Name the choice of an effort together with Ultracode.
 * @param effort - an effort id of the agent, or `undefined` for its own effort.
 * @returns the combined effort id.
 */
export function ultracodeEffort(effort: string | undefined): string {
  return `${effort ?? OWN_EFFORT}${SUFFIX}`
}

/**
 * Split an effort id.
 * @param id - a plain or combined effort id, or `undefined` when none is chosen.
 * @returns the effort and whether Ultracode is on with it.
 */
export function readEffort(id: string | undefined): EffortChoice {
  const ultracode = id?.endsWith(SUFFIX) === true
  const effort = ultracode ? id.slice(0, -SUFFIX.length) : id
  return { effort: effort === OWN_EFFORT ? undefined : effort, ultracode }
}
