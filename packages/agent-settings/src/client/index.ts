/** The provider editor is available only to the owner of the connected Host. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import { Mode, type ModeAccess } from './Mode.tsx'
import remote from '@deepseek-ai/dsh-agent-settings/remote'
import de from '../../locale/de.json'
import en from '../../locale/en.json'
import es from '../../locale/es.json'
import fr from '../../locale/fr.json'
import ja from '../../locale/ja.json'
import pt from '../../locale/pt.json'
import ru from '../../locale/ru.json'
import zh from '../../locale/zh.json'
import { Providers, type Injected } from './Providers.tsx'

export const inject = ['remote', 'remoteAccess', 'slots', 'locale']
const NS = 'adeProviders'
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    adeProviders: keyof typeof en.panel
  }
}

/** Register provider controls alongside the shared settings sections. */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(remote)
  const ui = ctx.inject(['remote.adeProviders', 'remoteAccess', 'slots', 'locale'], (scope) => {
    scope.effect(() => scope.locale.register(NS, {
      en: en.panel, zh: zh.panel, ja: ja.panel, de: de.panel, es: es.panel, fr: fr.panel, pt: pt.panel, ru: ru.panel,
    }), 'agent-settings: dictionaries')
    scope.inject(['modelDirectories', 'sessions', 'remote.agentPresets'], (local) => {
      local.slots.inject('conversation.hero.agentPreset', () => local.slots.register({
        name: 'conversation.hero.agentPreset', locale: NS,
        inject: (id): ModeAccess => {
          if (!id || local.sessions.subagentAddress(id)) return {
            hooks: { route: { getSnapshot: () => null, subscribe: () => () => {} } },
            sync: () => Promise.resolve(true),
          }
          const directory = local.modelDirectories.directoryFor(id)
          return {
            hooks: { route: directory.store },
            sync: async (preset) => {
              const session = local.sessions.list.getSnapshot().byId[id]
              if (!session?.blank) return true
              return (await local.remote.agentPresets.select(id, preset)).ok
            },
          }
        },
      }, Mode))
    })
    const api: Injected = {
      read: async () => {
        const result = await scope.remote.adeProviders.read()
        return result.ok ? result.value : undefined
      },
      discover: async () => {
        const result = await scope.remote.adeProviders.discover()
        return result.ok ? result.value : undefined
      },
      save: async (choices, revision) => {
        const result = await scope.remote.adeProviders.save(choices, revision)
        if (result.ok) return result.value
        switch (result.error.code) {
          case 'ade/busy': return 'busy'
          case 'ade/stale': return 'stale'
          case 'ade/invalid': return 'invalid'
          default: return 'failed'
        }
      },
    }
    scope.remoteAccess.whenAccess('adeProviders/read', () => scope.slots.inject('settings.section', () => scope.slots.register({
      name: 'settings.section', id: 'ade-providers', order: 5, locale: NS,
      label: () => scope.locale.bind(NS)('title'), inject: () => api,
    }, Providers)))
  })
  return async () => { await ui.dispose(); await unmount() }
}
