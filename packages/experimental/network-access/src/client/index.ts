/** Browser half: the network access settings and their `networkAccess` Remote calls. */
import type { Context } from '@deepseek-ai/cordis'
import remote from '@deepseek-ai/dsh-network-access/remote'
import { mountNetworkAccess } from './mount.ts'
import type { NetworkAccessKey } from './locales.ts'

export { inject } from './mount.ts'
export type { NetworkAccessInjected, NetworkAccessSettingsProps } from './NetworkAccessSettings.tsx'
export type { NetworkAccessKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Network access settings copy. */
    networkAccess: NetworkAccessKey
  }
}

/**
 * Mount the settings and their Remote methods.
 * @param ctx - browser plugin context.
 * @returns disposer joining UI and Remote withdrawal.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  return await mountNetworkAccess(ctx, remote)
}
