// @vitest-environment jsdom
/** The settings switch addresses, explain each state, and keep the Remote connection panel on the advertised address. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { RemoteConnectionState } from '@deepseek-ai/dsh-client-remote-connection/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { NetworkAccessSettings } from '../src/client/NetworkAccessSettings.tsx'
import { de, en, es, fr, ja, pt, ru, zh } from '../src/client/locales.ts'
import type { NetworkAccessView, NetworkRouteView } from '../src/types.ts'

afterEach(cleanup)

const LOCAL = 'http://127.0.0.1:3080'
const OFF: NetworkRouteView = { state: 'off' }
const view = (lan: NetworkRouteView = OFF, tailscale: NetworkRouteView = OFF, extra: Partial<NetworkAccessView> = {}): NetworkAccessView =>
  ({ available: true, advertisedUrl: LOCAL, routes: { lan, tailscale }, ...extra })
const connection = (url: string | undefined, invited = false): RemoteConnectionState => ({
  deployment: url === undefined ? null : { url, availability: 'available', loginUrlAllowed: true, ticket: 'none', pollIntervalMs: 1000 },
  ticket: invited ? { url } as RemoteConnectionState['ticket'] : null,
  phase: 'ready', error: null, remainingSeconds: 0, retainDetails: false,
})

function show(initial: NetworkAccessView | null, panel = connection(LOCAL)) {
  const network = createSnapshotStore<NetworkAccessView | null>(initial)
  const remote = createSnapshotStore<RemoteConnectionState>(panel)
  const setRoute = vi.fn(() => Promise.resolve(true))
  const reload = vi.fn()
  const cancel = vi.fn()
  render(<NetworkAccessSettings useNetworkAccess={bindSnapshotSelector(network)} useRemoteConnection={bindSnapshotSelector(remote)}
    setRoute={setRoute} reload={reload} cancel={cancel} t={makeTranslate(en)} />)
  return { network, remote, setRoute, reload, cancel }
}

const toggle = (name: string) => screen.getByRole<HTMLButtonElement>('switch', { name })
const checked = (name: string) => toggle(name).getAttribute('aria-checked')

it('shows nothing until the Host reports its addresses', () => {
  show(null)
  expect(screen.queryByRole('region')).toBeNull()
})

it('switches an address, refusing input until the Host answers', async () => {
  const run = show(view(OFF, { state: 'open', url: 'https://box.example.ts.net/' }))
  expect([checked('Local network'), checked('Tailscale')]).toEqual(['false', 'true'])
  expect(screen.getByText('https://box.example.ts.net/')).not.toBeNull()
  const answer = Promise.withResolvers<boolean>()
  run.setRoute.mockReturnValueOnce(answer.promise)
  fireEvent.click(toggle('Local network'))
  expect(run.setRoute).toHaveBeenLastCalledWith('lan', true)
  expect(toggle('Local network').disabled).toBe(true)
  await act(async () => { answer.resolve(false) })
  expect(toggle('Local network').disabled).toBe(false)
  expect(screen.getByRole('alert').textContent).toBe('This setting could not be changed. Try again.')
  await act(async () => { fireEvent.click(toggle('Tailscale')) })
  expect(run.setRoute).toHaveBeenLastCalledWith('tailscale', false)
})

it('explains opening, with the page Tailscale asks for', () => {
  const run = show(view(OFF, { state: 'opening' }))
  expect(screen.getByRole('status').textContent).toBe('Opening…')
  expect(screen.queryByRole('link')).toBeNull()
  act(() => { run.network.set(view(OFF, { state: 'opening', enableUrl: 'https://login.example/f' })) })
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://login.example/f')
})

it('explains a failure and tries again', async () => {
  const run = show(view({ state: 'failed', code: 'listen', detail: 'in use' }))
  expect(checked('Local network')).toBe('true')
  expect(screen.getByRole('alert').textContent).toBe('The address could not be opened: in use')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })) })
  expect(run.setRoute).toHaveBeenCalledWith('lan', true)
})

it('locks what the startup options decide', () => {
  const run = show(view({ state: 'launched', url: 'http://192.168.1.5:3080/' }))
  expect([checked('Local network'), toggle('Local network').disabled, toggle('Tailscale').disabled]).toEqual(['true', true, false])
  expect(screen.getByText('Turned on for this run by the --lan option.')).not.toBeNull()
  act(() => { run.network.set(view(OFF, OFF, { available: false })) })
  expect([toggle('Local network').disabled, toggle('Tailscale').disabled]).toEqual([true, true])
  expect(screen.getByText(/started with its own address/)).not.toBeNull()
})

it('moves the Remote connection panel to the advertised address, cancelling its QR code first', () => {
  const run = show(view(), connection(undefined))
  const advertisedUrl = 'http://192.168.1.5:3080/'
  act(() => { run.network.set(view(OFF, OFF, { advertisedUrl })) })
  expect(run.reload).not.toHaveBeenCalled()
  act(() => { run.remote.set(connection(LOCAL, true)) })
  expect([run.cancel.mock.calls.length, run.reload.mock.calls.length]).toEqual([1, 0])
  act(() => { run.remote.set(connection(LOCAL)) })
  expect([run.cancel.mock.calls.length, run.reload.mock.calls.length]).toEqual([1, 1])
  act(() => { run.remote.set(connection(advertisedUrl)) })
  expect([run.cancel.mock.calls.length, run.reload.mock.calls.length]).toEqual([1, 1])
})

it('keeps the placeholders in every language', () => {
  const placeholders = (text: string) => text.match(/\{\w+\}/gu) ?? []
  for (const dictionary of [zh, ja, es, fr, de, ru, pt]) {
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(placeholders(dictionary[key]), key).toEqual(placeholders(en[key]))
    }
  }
})
