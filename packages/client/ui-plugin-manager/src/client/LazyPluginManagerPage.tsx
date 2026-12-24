/** Defer the Plugin Manager page chunk until the Plugins panel is mounted. */
import { lazy, Suspense, type ComponentProps, type ReactNode } from 'react'

const LoadedPluginManagerPage = lazy(async () => ({ default: (await import('./PluginManagerPage.tsx')).PluginManagerPage }))

/** Suspend while the package-local PluginManagerPage chunk arrives. */
export function LazyPluginManagerPage(
  props: ComponentProps<typeof import('./PluginManagerPage.tsx').PluginManagerPage>,
): ReactNode {
  return <Suspense fallback={null}><LoadedPluginManagerPage {...props} /></Suspense>
}
