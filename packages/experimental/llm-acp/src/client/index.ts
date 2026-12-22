/** Conversation card for the tool calls an external agent runs, and the `@` menu entries for agents and models. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import { AGENT_TOOL } from '../card.ts'
import { AgentToolCard } from './AgentToolCard.tsx'
import { createAgentMentionSource } from './mentions.ts'

/** Required services: the UI slot registry. */
export const inject = ['slots']

/**
 * Render `agent_tool` calls with the conversation's own labels, so an agent's
 * work reads like the Harness's native tools, and list agents and models under `@`.
 * @param ctx - Client root context.
 */
export function apply(ctx: Context): void {
  ctx.slots.inject('tool.call.toolview', () =>
    ctx.slots.register({ name: 'tool.call.toolview', key: AGENT_TOOL, locale: 'conversation' }, AgentToolCard))
  ctx.inject(['inputTriggers', 'remote', 'remote.models'], (scope) => {
    scope.effect(() => scope.inputTriggers.registerSource(createAgentMentionSource(async () => {
      const catalog = await scope.remote.models.catalog()
      if (!catalog.ok) {
        throw /* plain-error: the input menu contains and reports a failed source. */ new Error(`${catalog.error.code}: ${catalog.error.message}`)
      }
      return catalog.value.groups
    })), 'llm-acp: @ agent source')
  })
}
