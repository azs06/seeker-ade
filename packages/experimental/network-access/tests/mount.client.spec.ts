// @vitest-environment jsdom
/** The browser half mounts the Remote namespace, follows the view with retries, forwards changes, and leaves with the plugin. */
import { Context, Service } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { StaticRemoteAccess } from '@deepseek-ai/dsh-client-test-runtime'
import { RemoteError, type RemoteResult, type TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type { RemoteStreamOptions } from '@deepseek-ai/dsh-api-gateway/client'
import { inject, mountNetworkAccess } from '../src/client/mount.ts'
import type { NetworkAccessInjected } from '../src/client/NetworkAccessSettings.tsx'
import type { NetworkAccessView } from '../src/types.ts'

const contribution: TypertRemoteContribution = { package: '@deepseek-ai/dsh-network-access', descriptors: [] }
const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  vi.useRealTimers()
  vi.doUnmock('@deepseek-ai/dsh-network-access/remote')
})

/** Single-consumer stream the spec drives frame by frame. */
function scriptedStream() {
  const pending: Array<{ value: NetworkAccessView } | { error: Error } | { end: true }> = []
  let wake: (() => void) | undefined
  const accept = vi.fn()
  const stream = {
    dispose: vi.fn(() => Promise.resolve()),
    async *[Symbol.asyncIterator]() {
      for (;;) {
        const next = pending.shift()
        if (next === undefined) {
          await new Promise<void>((resolve) => { wake = resolve })
          continue
        }
        if ('error' in next) throw next.error
        if ('end' in next) return
        yield { generation: 1, value: next.value, signal: new AbortController().signal, accept }
      }
    },
  }
  return {
    stream, accept,
    push(value: NetworkAccessView) { pending.push({ value }); wake?.() },
    fail(error: Error) { pending.push({ error }); wake?.() },
    end() { pending.push({ end: true }); wake?.() },
  }
}

const VIEW: NetworkAccessView = { available: true, advertisedUrl: 'http://127.0.0.1:3080', routes: { lan: { state: 'off' }, tailscale: { state: 'off' } } }

async function fixture(allowed = true) {
  const ctx = new Context()
  contexts.push(ctx)
  const streams: Array<ReturnType<typeof scriptedStream>> = []
  const options: Array<RemoteStreamOptions<NetworkAccessView>> = []
  const unmount = vi.fn(() => Promise.resolve())
  class TestRemote extends Service {
    constructor() { super(ctx, 'remote') }
    $mount(value: TypertRemoteContribution) { expect(value).toBe(contribution); return Promise.resolve(unmount) }
    $stream(value: RemoteStreamOptions<NetworkAccessView>) {
      options.push(value)
      const script = scriptedStream()
      streams.push(script)
      return script.stream
    }
  }
  new TestRemote()
  const watch = vi.fn()
  const set = vi.fn((): Promise<RemoteResult<void>> => Promise.resolve({ ok: true, value: undefined }))
  ctx.provide('remote.networkAccess', { watch, set } as never)
  ctx.provide('locale', new LocaleRuntime(ctx))
  new StaticRemoteAccess(ctx, () => allowed)
  await ctx.plugin(SlotRegistry)
  ctx.slots.register({ name: 'root', children: { 'settings.remoteConnection.extensions': { kind: 'list', scope: 'root' } } } as never, () => null)
  const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
  const info = vi.spyOn(ctx.logger, 'info').mockImplementation(() => {})
  return { ctx, streams, options, unmount, watch, set, warn, info }
}

function face(ctx: Context): NetworkAccessInjected {
  const entry = ctx.slots.entries('settings.remoteConnection.extensions')[0]
  if (entry === undefined || typeof entry.inject !== 'function') throw new Error('the settings are not registered')
  const value = entry.inject()
  injectedFace(value)
  return value
}

function injectedFace(value: Record<string, unknown>): asserts value is Record<string, unknown> & NetworkAccessInjected {
  if (typeof value.setRoute !== 'function') throw new Error('unexpected settings face')
}

describe('plugin body', () => {
  it('mounts the namespace, publishes frames, forwards changes, and withdraws everything on disposal', async () => {
    const run = await fixture()
    const dispose = await mountNetworkAccess(run.ctx, contribution)
    await vi.waitFor(() => { expect(run.streams).toHaveLength(1) })
    expect(run.ctx.slots.entries('settings.remoteConnection.extensions').map(entry => [entry.options.id, entry.locale])).toEqual([['network-access', 'networkAccess']])
    expect(run.ctx.locale.bind('networkAccess')('title')).toBe('Network access')
    const injected = face(run.ctx)
    expect(injected.hooks.networkAccess.getSnapshot()).toBeNull()
    const signal = new AbortController().signal
    run.options[0]!.open(signal)
    expect(run.watch).toHaveBeenCalledWith(signal)
    expect(run.options[0]!.ended(true).message).toBe('network access view stream ended')
    run.streams[0]!.push(VIEW)
    await vi.waitFor(() => { expect(injected.hooks.networkAccess.getSnapshot()).toBe(VIEW) })
    expect(run.streams[0]!.accept).toHaveBeenCalledOnce()

    expect(await injected.setRoute('lan', true)).toBe(true)
    expect(run.set).toHaveBeenCalledWith('lan', true)
    const refused = new RemoteError('gateway/internal', 'refused', {})
    run.set.mockResolvedValueOnce({ ok: false, error: refused })
    expect(await injected.setRoute('lan', false)).toBe(false)
    expect(run.warn).toHaveBeenCalledWith('network-access: the change was refused', refused)

    await dispose()
    expect(run.ctx.slots.entries('settings.remoteConnection.extensions')).toEqual([])
    expect(run.streams[0]!.stream.dispose).toHaveBeenCalled()
    expect(run.unmount).toHaveBeenCalledOnce()
  })

  it('hides the settings on a terminal stream failure and reopens the stream with backoff', async () => {
    const run = await fixture()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const dispose = await mountNetworkAccess(run.ctx, contribution)
    await vi.waitFor(() => { expect(run.streams).toHaveLength(1) })
    const injected = face(run.ctx)
    run.streams[0]!.push(VIEW)
    await vi.waitFor(() => { expect(injected.hooks.networkAccess.getSnapshot()).toBe(VIEW) })
    run.streams[0]!.fail(new Error('service unavailable'))
    await vi.waitFor(() => { expect(injected.hooks.networkAccess.getSnapshot()).toBeNull() })
    expect(run.info).toHaveBeenCalledWith('network-access: view stream stopped; reopening it', new Error('service unavailable'))
    expect(run.streams).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(run.streams).toHaveLength(2)
    // A stream that ends without a failure is reopened too, after a doubled delay.
    run.streams[1]!.end()
    await vi.waitFor(() => { expect(run.streams[1]!.stream.dispose).toHaveBeenCalled() })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(run.streams).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(run.streams).toHaveLength(3)
    run.streams[2]!.push(VIEW)
    await vi.waitFor(() => { expect(injected.hooks.networkAccess.getSnapshot()).toBe(VIEW) })
    run.streams[2]!.fail(new Error('again'))
    await vi.waitFor(() => { expect(injected.hooks.networkAccess.getSnapshot()).toBeNull() })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(run.streams).toHaveLength(4)
    await dispose()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(run.streams).toHaveLength(4)
  })

  it('stops quietly when the plugin leaves while a stream fails', async () => {
    const run = await fixture()
    const dispose = await mountNetworkAccess(run.ctx, contribution)
    await vi.waitFor(() => { expect(run.streams).toHaveLength(1) })
    await dispose()
    run.streams[0]!.fail(new Error('closed'))
    await vi.waitFor(() => { expect(run.streams[0]!.stream.dispose).toHaveBeenCalledTimes(2) })
    expect(run.info).not.toHaveBeenCalled()
    expect(run.streams).toHaveLength(1)
  })

  it('shows nothing and opens no stream for a Peer that may not watch', async () => {
    const run = await fixture(false)
    await mountNetworkAccess(run.ctx, contribution)
    expect(run.ctx.slots.entries('settings.remoteConnection.extensions')).toEqual([])
    expect(run.streams).toEqual([])
  })

  it('loads the browser entry through its generated Remote contribution', async () => {
    const run = await fixture()
    vi.doMock('@deepseek-ai/dsh-network-access/remote', () => ({ default: contribution }))
    const browser = await import('../src/client/index.ts')
    expect(browser.inject).toEqual(inject)
    const fiber = run.ctx.plugin({ inject: [...browser.inject], apply: browser.apply })
    await fiber
    expect(run.ctx.slots.entries('settings.remoteConnection.extensions')).toHaveLength(1)
    await fiber.dispose()
    expect(run.ctx.slots.entries('settings.remoteConnection.extensions')).toEqual([])
    expect(run.unmount).toHaveBeenCalledOnce()
  })
})
