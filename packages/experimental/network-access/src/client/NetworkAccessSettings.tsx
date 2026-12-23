/** Switches that open the Web UI to other devices, below the Remote connection panel in Settings. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button, StateDot, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { RemoteConnectionExtensionProps } from '@deepseek-ai/dsh-client-remote-connection/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NetworkAccessView, NetworkRoute, NetworkRouteView } from '../types.ts'
import css from './NetworkAccessSettings.module.css'

/** What the plugin injects into the settings. */
export interface NetworkAccessInjected {
  readonly hooks: {
    /** The latest Host view, or null while no stream delivers one; bound as `useNetworkAccess`. */
    readonly networkAccess: ObservableSnapshot<NetworkAccessView | null>
  }
  /**
   * Open or close one address; the next view shows the outcome.
   * @param route - address to change.
   * @param enabled - whether other devices can use it.
   * @returns whether the Host accepted the change.
   */
  readonly setRoute: (route: NetworkRoute, enabled: boolean) => Promise<boolean>
}

/** Props of the settings entry. */
export type NetworkAccessSettingsProps = InjectFace<NetworkAccessInjected> & PropsLocale<'networkAccess'>
  & Pick<RemoteConnectionExtensionProps, 'useRemoteConnection' | 'reload' | 'cancel'>

type Translate = NetworkAccessSettingsProps['t']

function RouteStatus({ route, view, t, retry }: {
  readonly route: NetworkRoute
  readonly view: NetworkRouteView
  readonly t: Translate
  readonly retry: () => void
}): ReactNode {
  switch (view.state) {
    case 'off': return null
    case 'opening': return (
      <div className={css.status} role="status">
        <p className={css.opening}><StateDot state="ongoing" />{t('opening')}</p>
        {view.enableUrl !== undefined && (
          <p className={css.text}>
            {t('enableHttps')} <a href={view.enableUrl} target="_blank" rel="noreferrer">{view.enableUrl}</a>
          </p>
        )}
      </div>
    )
    case 'open': return <code className={css.url}>{view.url}</code>
    case 'launched': return (
      <div className={css.status}>
        <code className={css.url}>{view.url}</code>
        <p className={css.text}>{t('launched', { option: `--${route}` })}</p>
      </div>
    )
    case 'failed': return (
      <div className={css.failure}>
        <p className={css.error} role="alert">{t(`failure.${view.code}`, { detail: view.detail })}</p>
        <Button size="sm" variant="outline" onClick={retry}>{t('retry')}</Button>
      </div>
    )
  }
}

function RouteRow({ route, view, available, setRoute, t }: {
  readonly route: NetworkRoute
  readonly view: NetworkRouteView
  readonly available: boolean
  readonly setRoute: NetworkAccessInjected['setRoute']
  readonly t: Translate
}): ReactNode {
  const [saving, setSaving] = useState(false)
  const [refused, setRefused] = useState(false)
  const change = useCallback(async (enabled: boolean): Promise<void> => {
    setSaving(true)
    setRefused(!await setRoute(route, enabled))
    setSaving(false)
  }, [setRoute, route])
  const onChange = useCallback((enabled: boolean): void => { void change(enabled) }, [change])
  const retry = useCallback((): void => { void change(true) }, [change])
  const hint = `network-access-${route}-hint`
  return (
    <li className={css.row}>
      <div className={css.header}>
        <h4 className={css.name}>{t(`${route}.title`)}</h4>
        <Switch label={t(`${route}.title`)} describedBy={hint} checked={view.state !== 'off'}
          disabled={!available || saving || view.state === 'launched'} onChange={onChange} />
      </div>
      <p className={css.text} id={hint}>{t(`${route}.hint`)}</p>
      <RouteStatus route={route} view={view} t={t} retry={retry} />
      {refused && <p className={css.error} role="alert">{t('saveFailed')}</p>}
    </li>
  )
}

/**
 * Render one switch per address, and keep the Remote connection panel on the advertised address.
 * @param props - the Host view, the change callback, the shared Remote connection state, and the translator.
 * @returns the settings, or null while the Host view is unknown.
 */
export function NetworkAccessSettings(props: NetworkAccessSettingsProps): ReactNode {
  const { useNetworkAccess, useRemoteConnection, setRoute, reload, cancel, t } = props
  const view = useNetworkAccess(current => current)
  const shown = useRemoteConnection(state => state.deployment?.url)
  const invited = useRemoteConnection(state => state.ticket !== null)
  const advertised = view?.advertisedUrl
  useEffect(() => {
    if (advertised === undefined || shown === undefined || advertised === shown) return
    // A QR code names the address it was made for, so it is cancelled before the new address is read.
    if (invited) cancel()
    else reload()
  }, [advertised, shown, invited, cancel, reload])
  if (view === null) return null
  return (
    <section className={css.section} aria-label={t('title')}>
      <h3 className={css.title}>{t('title')}</h3>
      <p className={css.text}>{t(view.available ? 'description' : 'unavailable')}</p>
      <ul className={css.card}>
        <RouteRow route="lan" view={view.routes.lan} available={view.available} setRoute={setRoute} t={t} />
        <RouteRow route="tailscale" view={view.routes.tailscale} available={view.available} setRoute={setRoute} t={t} />
      </ul>
    </section>
  )
}
