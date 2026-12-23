/**
 * Finds the agent and model a person or an agent names, such as `@opus`,
 * `@codex`, or `@opus:opencode`, among what the configured agents offer.
 * @module @deepseek-ai/dsh-llm-acp/roster
 */
import { AGENT_DEFAULT, configuredModelName, type AgentSelect } from './options.ts'

/** One configured agent and the models it reported. */
export interface RosterAgent {
  readonly provider: string
  readonly name: string
  /** Absent until the agent was first reached, and for agents without a model choice. */
  readonly models?: AgentSelect
}

/** One agent, with a model when the name selected one. */
export interface Teammate {
  readonly provider: string
  /** Model id the agent offers; absent for the agent's own configured model. */
  readonly model?: string
  /** Name shown to the person and to the asking agent. */
  readonly label: string
}

/** Compare names without case, spaces, and punctuation: `Opus 5.6` equals `opus-5.6`. */
function plain(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

function namesAgent(agent: RosterAgent, name: string): boolean {
  return plain(agent.provider) === plain(name) || plain(agent.name) === plain(name)
}

/** Match one agent's models by exact name, then by part of a name, then by description. */
function modelOf(agent: RosterAgent, name: string): Teammate | undefined {
  const { models } = agent
  const wanted = plain(name)
  if (models === undefined || wanted === '') return undefined
  // The model in use comes first, so a partial name such as `gpt` keeps the agent's own choice.
  const choices = [...models.choices].sort((a, b) => Number(b.id === models.current) - Number(a.id === models.current))
  const found = choices.find(choice => plain(choice.id) === wanted || plain(choice.name) === wanted)
    ?? choices.find(choice => plain(choice.id).includes(wanted) || plain(choice.name).includes(wanted))
    ?? choices.find(choice => plain(choice.description ?? '').includes(wanted))
  if (found === undefined) return undefined
  if (found.id === AGENT_DEFAULT) return { provider: agent.provider, label: agent.name }
  return { provider: agent.provider, model: found.id, label: `${found.name} (${agent.name})` }
}

/**
 * Find the teammate a name selects. An agent's own name selects the agent with
 * its configured model. When several agents offer a matching model, the agent
 * configured first answers; `model:agent` selects another one.
 * @param roster - configured agents in configuration order.
 * @param mention - the name, with or without a leading `@`.
 * @returns the teammate, or `undefined` when nothing matches.
 */
export function findTeammate(roster: readonly RosterAgent[], mention: string): Teammate | undefined {
  const name = mention.trim().replace(/^@/u, '')
  const agent = roster.find(item => namesAgent(item, name))
  if (agent !== undefined) return { provider: agent.provider, label: agent.name }
  // Model ids may contain colons, so the suffix counts only when it names an agent.
  const colon = name.lastIndexOf(':')
  const owner = colon < 0 ? undefined : roster.find(item => namesAgent(item, name.slice(colon + 1)))
  if (owner !== undefined) return modelOf(owner, name.slice(0, colon))
  for (const item of roster) {
    const found = modelOf(item, name)
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * Describe the agents and models that can be asked.
 * @param roster - configured agents.
 * @param search - part of a model name; without it, only each agent's current model is named.
 * @returns one line per agent.
 */
export function describeRoster(roster: readonly RosterAgent[], search = ''): string {
  const wanted = plain(search)
  return roster.map(({ provider, name, models }) => {
    if (models === undefined) return `@${provider} (${name}): models not known; ask it by this name`
    const listed = models.choices.filter(choice => choice.id !== AGENT_DEFAULT)
    if (wanted === '') {
      const current = configuredModelName(models, models.current) ?? 'its default model'
      return `@${provider} (${name}): uses ${current}; offers ${listed.length} models`
    }
    const matches = listed.filter(choice => [choice.id, choice.name, choice.description ?? ''].some(text => plain(text).includes(wanted)))
    if (matches.length === 0) return `@${provider} (${name}): no matching model`
    return `@${provider} (${name}): ${matches.map(choice => `@${choice.id}:${provider} — ${choice.name}`).join('; ')}`
  }).join('\n')
}
