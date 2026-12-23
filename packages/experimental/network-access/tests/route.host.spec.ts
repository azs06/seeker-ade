import { describe, expect, it, vi } from 'vitest'
import { NetworkAccessError, type OpenAddress } from '../src/addresses.ts'
import { RouteControl, type OpenOptions } from '../src/route.ts'
import type { NetworkRouteView } from '../src/types.ts'

/** A route whose attempts the test finishes. */
function fixture() {
  const attempts: Array<PromiseWithResolvers<OpenAddress> & OpenOptions> = []
  const views: NetworkRouteView[] = []
  const route: RouteControl = new RouteControl((options) => {
    const attempt = { ...Promise.withResolvers<OpenAddress>(), ...options }
    attempts.push(attempt)
    return attempt.promise
  }, () => { views.push(route.view) })
  const attempt = async (index: number) => {
    await vi.waitFor(() => { expect(attempts.length).toBeGreaterThan(index) })
    return attempts[index]!
  }
  const address = () => {
    const ended = Promise.withResolvers<string>()
    return { url: 'http://192.168.1.5:3080/', ended: ended.promise, end: ended.resolve, close: vi.fn(async () => {}) }
  }
  return { route, views, attempts, attempt, address }
}

describe('RouteControl', () => {
  it('shows the address while open, and closes it before the next attempt', async () => {
    const run = fixture()
    run.route.start()
    run.route.start()
    const first = run.address()
    ;(await run.attempt(0)).resolve(first)
    await vi.waitFor(() => { expect(run.route.view).toEqual({ state: 'open', url: first.url }) })
    run.route.start()
    const closing = Promise.withResolvers<undefined>()
    first.close.mockImplementationOnce(async () => { await closing.promise })
    const stopped = run.route.stop()
    expect(run.route.view).toEqual({ state: 'off' })
    run.route.start()
    expect(run.attempts).toHaveLength(1)
    closing.resolve(undefined)
    await stopped
    await run.attempt(1)
    expect(run.views.map(view => view.state)).toEqual(['opening', 'open', 'off', 'opening'])
  })

  it('shows the page Tailscale asks for, and ignores other notices', async () => {
    const run = fixture()
    run.route.start()
    const attempt = await run.attempt(0)
    attempt.notice('Waiting')
    expect(run.route.view).toEqual({ state: 'opening' })
    attempt.notice('To enable HTTPS, visit:\n\n  https://login.example/f?node=1\n')
    expect(run.route.view).toEqual({ state: 'opening', enableUrl: 'https://login.example/f?node=1' })
  })

  it('reports failures and an address that closed by itself, and tries again', async () => {
    const run = fixture()
    run.route.start()
    ;(await run.attempt(0)).reject(new NetworkAccessError('message', 'listen', 'in use'))
    await vi.waitFor(() => { expect(run.route.view).toEqual({ state: 'failed', code: 'listen', detail: 'in use' }) })
    run.route.start()
    ;(await run.attempt(1)).reject(new Error('unexpected'))
    await vi.waitFor(() => { expect(run.route.view).toEqual({ state: 'failed', code: 'serve', detail: 'Error: unexpected' }) })
    run.route.start()
    const address = run.address()
    ;(await run.attempt(2)).resolve(address)
    address.end('signed out')
    await vi.waitFor(() => { expect(run.route.view).toEqual({ state: 'failed', code: 'ended', detail: 'signed out' }) })
    expect(address.close).toHaveBeenCalledOnce()
  })

  it('stays off when stopped before or while opening', async () => {
    const run = fixture()
    run.route.start()
    await run.route.stop()
    expect(run.attempts).toHaveLength(0)
    run.route.start()
    const attempt = await run.attempt(0)
    const stopped = run.route.stop()
    expect(attempt.signal.aborted).toBe(true)
    attempt.notice('visit https://login.example/f')
    const late = run.address()
    attempt.resolve(late)
    await stopped
    expect(late.close).toHaveBeenCalledOnce()
    expect(run.route.view).toEqual({ state: 'off' })
  })
})
