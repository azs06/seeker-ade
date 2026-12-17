/** Seeker ADE occupants for the sidebar brand slots and the blank-home brand mark. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { brandName, DolphinMark } from './Brand.tsx'
import { brandDocument } from './document-brand.ts'
import { en, NS } from './locales.ts'

/** Product name that the published `@deepseek-ai/dsh-web-frontend` build writes into the tab title; matched and replaced, never shown. */
const REPLACED_PRODUCT_NAME = 'DeepSeek Harness'

/** Required services: the UI slot registry and the locale dictionaries. */
export const inject = ['slots', 'locale']

/**
 * Fill the sidebar mark and name and the blank-home mark with the Seeker ADE
 * brand, and show the Seeker ADE name and dolphin favicon in the browser tab.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, 'en', en), 'ui-brand-seeker: dictionaries')
  const t = ctx.locale.bind(NS)
  const SeekerName = brandName(() => t('brand.name'))
  ctx.effect(() => brandDocument(document, REPLACED_PRODUCT_NAME, () => t('brand.name')), 'ui-brand-seeker: browser tab')
  ctx.slots.inject('sidebar.brand.mark', () =>
    ctx.slots.inject('sidebar.brand.name', function* () {
      yield ctx.slots.register({ name: 'sidebar.brand.mark' }, DolphinMark)
      yield ctx.slots.register({ name: 'sidebar.brand.name' }, SeekerName)
    }))
  ctx.slots.inject('conversation.hero.brand.mark', () =>
    ctx.slots.register({ name: 'conversation.hero.brand.mark' }, DolphinMark))
}
