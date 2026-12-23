/** Seeker ADE's composer model picker, over the shared model selection service. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { createFavorites } from './favorites.ts'
import { de, en, es, fr, ja, NS, pt, ru, zh, type PickerKey } from './locales.ts'
import { ModelPicker, type ModelPickerInjected } from './ModelPicker.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Copy of the Seeker ADE model picker. */
    [NS]: PickerKey
  }
}

/** Below the shared selector's default rank, so this entry renders and the shared one returns when it unloads. */
const PICKER_PRIORITY = -1

/** Required services: slots, dictionaries, and the owner of the `useMobile` prop. */
export const inject = ['slots', 'locale', 'uiResponsive']

/**
 * Show the picker in the composer's model seat in place of the shared selector.
 * The shared plugin keeps the catalog, the saved selection, and `/model`.
 * @param ctx - Client root context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh, ja, es, fr, de, ru, pt }), 'ui-model-picker-seeker: dictionaries')
  const favorites = createFavorites()
  const shared = ctx.locale.bind('model')
  ctx.inject(['modelDirectories', 'sessions'], (scope) => {
    scope.slots.inject('conversation.input.model', () => scope.slots.register({
      name: 'conversation.input.model',
      priority: PICKER_PRIORITY,
      locale: NS,
      inject: (sessionId): ModelPickerInjected => {
        const directory = scope.modelDirectories.directoryFor(sessionId)
        const address = scope.sessions.subagentAddress(sessionId)
        return {
          available: address === undefined || address.mode === 'continuable',
          directory: directory.store,
          favorites,
          shared,
          load: () => { directory.load().catch(() => { /* surfaced on the store */ }) },
          select: selection => directory.select(selection),
          resolveText: text => scope.locale.resolveText(text),
        }
      },
    }, ModelPicker))
  })
}
