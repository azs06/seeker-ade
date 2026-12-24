/** Conversation card for an external agent's tool calls, the label of its own model, and the `@` menu entries for agents and models. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import { AGENT_TOOL } from '../card.ts'
import { AgentToolCard } from './AgentToolCard.tsx'
import { ModelLabel, type ModelLabelInjected } from './ModelLabel.tsx'
import { createAgentMentionSource } from './mentions.ts'

/** Required services: the UI slot registry. */
export const inject = ['slots']

/**
 * Render `agent_tool` calls with the conversation's own labels, so an agent's
 * work reads like the Harness's native tools, name its model in the composer, and list agents and models under `@`.
 * @param ctx - Client root context.
 */
export function apply(ctx: Context): void {
  ctx.slots.inject('tool.call.toolview', () =>
    ctx.slots.register({ name: 'tool.call.toolview', key: AGENT_TOOL, locale: 'conversation' }, AgentToolCard))
  ctx.inject(['locale'], (scope) => {
    scope.slots.inject('conversation.input.model.label', () => scope.slots.register({
      name: 'conversation.input.model.label',
      inject: (): ModelLabelInjected => ({ resolveText: text => scope.locale.resolveText(text) }),
    }, ModelLabel))
  })
  ctx.inject(['inputTriggers', 'remote', 'remote.models'], (scope) => {
    type CatalogResult = Awaited<ReturnType<typeof scope.remote.models.catalog>>
    type Groups = Extract<CatalogResult, { readonly ok: true }>['value']['groups']
    let cached: Promise<Groups> | undefined
    const canInvalidate = typeof scope.on === 'function'
    if (canInvalidate) {
      const invalidate = (): void => { cached = undefined }
      scope.on('llm/adapters-updated' as never, invalidate)
      scope.on('llm/models-updated' as never, invalidate)
      scope.on('connection/reset' as never, invalidate)
    }
    const loadGroups = (): Promise<Groups> => {
      if (canInvalidate && cached !== undefined) return cached
      const request = scope.remote.models.catalog().then((catalog) => {
        if (!catalog.ok) {
          throw /* plain-error: the input menu contains and reports a failed source. */ new Error(`${catalog.error.code}: ${catalog.error.message}`)
        }
        return catalog.value.groups
      })
      if (canInvalidate) {
        cached = request
        void request.catch(() => {
          if (cached === request) cached = undefined
        })
      }
      return request
    }
    scope.effect(() => scope.inputTriggers.registerSource(createAgentMentionSource(loadGroups)), 'llm-acp: @ agent source')
  })
}
