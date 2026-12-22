/** Composer `@` source for the agents and models another agent can ask. */
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { AGENT_MODEL } from '../card.ts'

/** One provider of the model catalog. */
export interface ProviderModels {
  readonly id: string
  readonly name: string
  readonly models: readonly { readonly id: string; readonly name: string }[]
}

/** Whether a word of the text starts with the query. */
function matches(query: string, ...texts: readonly string[]): boolean {
  return texts.some(text => ` ${text.toLowerCase().replace(/[-_/:().]+/gu, ' ')} ${text.toLowerCase()}`.includes(` ${query}`))
}

/**
 * Build the source that inserts names such as `@codex` and `@neon:gemini`.
 * An empty query lists the agents; a query also searches their models.
 * @param listGroups - reads the model catalog.
 * @returns the `@` source.
 */
export function createAgentMentionSource(listGroups: () => Promise<readonly ProviderModels[]>): InputTriggerSource {
  return {
    trigger: '@',
    name: 'agent-model',
    // Before files, whose fuzzy search matches almost any name.
    order: -1,
    showGroupTitle: false,
    async candidates(_session, { query, quoted, signal }) {
      const wanted = query.trim().toLowerCase()
      if (quoted === true || wanted.includes('/')) return []
      const groups = await listGroups()
      if (signal.aborted) return []
      // Only external agents list the entry that keeps an agent's own model.
      return groups.filter(group => group.models.some(model => model.id === AGENT_MODEL)).flatMap(group => group.models
        .filter(model => model.id === AGENT_MODEL ? matches(wanted, group.id, group.name) : wanted !== '' && matches(wanted, model.id, model.name))
        .map(model => model.id === AGENT_MODEL
          ? { name: group.id, label: group.name }
          : { name: `${model.id}:${group.id}`, label: model.name, section: group.name }))
    },
    onPick({ candidate }) {
      const mention = `@${candidate.name}`
      return { insert: { source: 'agent-model', ref: mention, label: candidate.label ?? candidate.name, clipboardText: mention } }
    },
    codec: {
      clipboardText: ref => ref,
      serialize: ref => Promise.resolve(ref),
    },
  }
}
