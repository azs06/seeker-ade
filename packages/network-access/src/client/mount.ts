/** Remote contribution mounting, the view stream, and the settings entry. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type { RemoteStream } from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-remote-connection/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-network-access/remote'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type { NetworkAccessView } from '../types.ts'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
import { NetworkAccessSettings, type NetworkAccessInjected } from './NetworkAccessSettings.tsx'

/** Services the browser half reads. */
export const inject = ['remote', 'remoteAccess', 'slots', 'locale']

/** First delay before reopening a stream that ended; each further failure doubles it. */
const RETRY_BASE_MS = 1_000
/** Longest delay between reopening attempts. */
const RETRY_MAX_MS = 30_000

/**
 * Follow the Host view and register the settings while the Peer may watch it.
 * A stream that ends hides them and is reopened after a backoff.
 * @param ctx - Context injecting the mounted `networkAccess` Remote namespace.
 * @returns disposer stopping the stream and withdrawing the settings.
 */
function follow(ctx: Context): () => void {
  const view = createSnapshotStore<NetworkAccessView | null>(null)
  let stream: RemoteStream<NetworkAccessView> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  let stopped = false
  const open = async (): Promise<void> => {
    const current = ctx.remote.$stream<NetworkAccessView>({
      name: 'Network access',
      open: signal => ctx.remote.networkAccess.watch(signal),
      ended: () => /* plain-error: only logged before the stream reopens. */ new Error('network access view stream ended'),
    })
    stream = current
    try {
      for await (const frame of current) {
        failures = 0
        view.set(frame.value)
        frame.accept()
      }
    } catch (error) {
      if (!stopped) ctx.logger.info('network-access: view stream stopped; reopening it', error)
    }
    await current.dispose()
    if (stopped) return
    view.set(null)
    timer = setTimeout(() => { void open() }, Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** failures++))
  }
  void open()
  const injected: NetworkAccessInjected = {
    hooks: { networkAccess: view },
    setRoute: async (route, enabled) => {
      const result = await ctx.remote.networkAccess.set(route, enabled)
      if (!result.ok) ctx.logger.warn('network-access: the change was refused', result.error)
      return result.ok
    },
  }
  const settings = ctx.slots.inject('settings.remoteConnection.extensions', () => ctx.slots.register({
    name: 'settings.remoteConnection.extensions', id: 'network-access', order: -10, locale: NS, inject: () => injected,
  }, NetworkAccessSettings))
  return () => {
    stopped = true
    clearTimeout(timer)
    settings()
    void stream?.dispose()
  }
}

/**
 * Register the dictionaries and follow the view while Remote access allows it.
 * @param ctx - Context injecting the mounted `networkAccess` Remote namespace.
 */
function registerUi(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'network-access: dictionaries')
  ctx.remoteAccess.whenAccess('networkAccess/watch', () => follow(ctx))
}

/**
 * Mount the generated Remote contribution, then the settings that call it.
 * @param ctx - browser plugin context.
 * @param contribution - generated `networkAccess` Remote definitions.
 * @returns disposer withdrawing the UI before the Remote namespace.
 */
export async function mountNetworkAccess(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>> {
  const unmountRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['remote.networkAccess', ...inject.slice(1)], registerUi)
  return async () => {
    await ui.dispose()
    await unmountRemote()
  }
}
