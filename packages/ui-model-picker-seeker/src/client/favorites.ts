/** Favorite models, kept in this browser and shared by every Session. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

/** localStorage key of the favorites: an array of model keys. */
export const FAVORITES_KEY = 'dsh.model-picker-seeker.favorites.v1'

/** Favorite model keys and their one change. */
export interface Favorites extends HostObservable<readonly string[]> {
  /** Add the key, or remove it when present. */
  readonly toggle: (key: string) => void
}

/** Read stored favorites; browser storage may hold anything. */
function readKeys(stored: unknown): readonly string[] {
  return Array.isArray(stored) ? stored.filter(key => typeof key === 'string') : []
}

/**
 * Open the favorites stored in this browser.
 * @returns the favorites.
 */
export function createFavorites(): Favorites {
  const store = createSnapshotStore<unknown>([], { persist: { name: FAVORITES_KEY } })
  let seen: { readonly stored: unknown; readonly keys: readonly string[] } | undefined
  const getSnapshot = (): readonly string[] => {
    const stored = store.getSnapshot()
    if (seen === undefined || seen.stored !== stored) seen = { stored, keys: readKeys(stored) }
    return seen.keys
  }
  return {
    getSnapshot,
    subscribe: listener => store.subscribe(listener),
    toggle: (key) => {
      const keys = getSnapshot()
      store.set(keys.includes(key) ? keys.filter(item => item !== key) : [...keys, key])
    },
  }
}
