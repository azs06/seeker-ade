/** The service runs over the real Web server and Connection, with a scripted Tailscale and local network address. */
import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import type { Principal, RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import NetworkAccess, { type Config } from '../src/index.ts'
import { internals } from '../src/internals.ts'
import type { NetworkAccessView } from '../src/types.ts'
import { machine } from './fake-tailscale.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    /** Non-owner calling the settings methods. */
    'network-test-guest': { readonly kind: 'network-test-guest' }
  }
}

const original = { ...internals }
const contexts: Context[] = []
let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'network-access-'))
  internals.host = machine(root)
  internals.forward = (address, port) => Promise.resolve({
    url: `http://${address}:${port}/`, ended: new Promise(() => {}), close: () => Promise.resolve(),
  })
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  Object.assign(internals, original)
  rmSync(root, { recursive: true, force: true })
})

/** One Host run. Requests with the header `x-login: <host>` carry a login that belongs to that host. */
async function boot(options: { config?: Partial<Config>; pool?: MemoryMediaPool; host?: string } = {}) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  ctx.effect(() => ctx.storage.backend.register('fixture', new MemoryStorageBackend(options.pool)))
  const facility = new DomainFacility(ctx, { backend: 'fixture' })
  ctx.effect(() => {
    const unmount = ctx.storage.mount('domain', facility)
    ctx.provide('storageDomain', facility)
    return unmount
  })
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(WebServer, { host: options.host ?? '127.0.0.1', port: 0 })
  await ctx.plugin(Connection, { trustedHosts: [] })
  const owner = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  ctx.connection.authentication.register({
    authenticate: ({ headers }) => {
      const read = (name: string) => headers instanceof Headers ? headers.get(name) : headers[name]
      return read('x-login') === read('host') ? owner : undefined
    },
  })
  for (const [path, auth] of [['/private', 'required'], ['/public', 'anonymous']] as const) {
    ctx.webServer.register({ kind: 'exact', path, auth, handler: (_request, response) => { response.end('ok') } })
  }
  const fiber = ctx.plugin(NetworkAccess, NetworkAccess.Config(options.config ?? {}))
  await fiber
  const { port } = new URL(ctx.webServer.getOrigin())
  const caller = (principal: Principal = { kind: 'owner' }): NetworkAccess => {
    const peer = ctx.connection.createPeer({ principal })
    const invocation: RemoteInvocation = {
      request: { namespace: 'networkAccess', method: 'set', args: {} }, service: 'networkAccess', peer, signal: peer.signal,
      uplink: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
    }
    return ctx.extend({ invocation }).networkAccess
  }
  const view = async (): Promise<NetworkAccessView> => {
    for await (const frame of caller().watch(new AbortController().signal)) return frame
    throw new Error('the stream ended')
  }
  const send = (path: string, headers: Record<string, string>): Promise<number | undefined> => new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, headers }, (response) => { response.resume(); resolve(response.statusCode) }).on('error', reject).end()
  })
  return { ctx, fiber, port, caller, view, send }
}

const settled = (run: Awaited<ReturnType<typeof boot>>, routes: object) =>
  vi.waitFor(async () => { expect((await run.view()).routes).toMatchObject(routes) }, 5_000)

it('admits only signed-in, same-origin requests for an address while it is open', async () => {
  const run = await boot()
  const host = `192.168.1.5:${run.port}`
  expect(await run.view()).toEqual({
    available: true, advertisedUrl: `http://127.0.0.1:${run.port}`, routes: { lan: { state: 'off' }, tailscale: { state: 'off' } },
  })
  expect(await run.send('/private', { host, 'x-login': host })).toBe(403)

  await run.caller().set('lan', true)
  await settled(run, { lan: { state: 'open', url: `http://${host}/` } })
  expect(run.ctx.webApp.getAdvertisedUrl()).toBe(`http://${host}/`)
  expect(await run.send('/private', { host, 'x-login': host })).toBe(200)
  expect(await run.send('/private', { host, origin: `http://${host}`, 'x-login': host })).toBe(200)
  expect(await run.send('/public', { host })).toBe(200)
  // A login belongs to the host it was made for.
  expect(await run.send('/private', { host, 'x-login': `127.0.0.1:${run.port}` })).toBe(401)
  expect(await run.send('/private', { host, origin: `http://127.0.0.1:${run.port}`, 'x-login': host })).toBe(403)
  expect(await run.send('/public', { host, 'sec-fetch-site': 'cross-site' })).toBe(403)
  expect(await run.send('/public', { host: `evil.example:${run.port}` })).toBe(403)
  expect(run.ctx.bail(run.ctx.webServer, 'webserver/authorize', {
    headers: new Headers({ host }), url: new URL(`http://${host}/public`), transport: 'http',
  }, 'anonymous')).toEqual({ kind: 'allow' })

  await run.caller().set('lan', false)
  await settled(run, { lan: { state: 'off' } })
  expect(await run.send('/private', { host, 'x-login': host })).toBe(403)
  expect(run.ctx.webApp.getAdvertisedUrl()).toBe(`http://127.0.0.1:${run.port}`)
})

it('opens saved addresses at the next start, and advertises the local network first', async () => {
  const pool = new MemoryMediaPool()
  const first = await boot({ pool })
  await first.caller().set('tailscale', true)
  await settled(first, { tailscale: { state: 'open', url: 'https://box.example.ts.net/' } })
  expect((await first.view()).advertisedUrl).toBe('https://box.example.ts.net/')
  await first.caller().set('lan', true)
  await settled(first, { lan: { state: 'open' } })
  await first.ctx.fiber.dispose()

  const second = await boot({ pool })
  await settled(second, { lan: { state: 'open' }, tailscale: { state: 'open' } })
  expect((await second.view()).advertisedUrl).toBe(`http://192.168.1.5:${second.port}/`)
  await second.caller().set('tailscale', false)
  await second.ctx.fiber.dispose()
  const third = await boot({ pool })
  await settled(third, { lan: { state: 'open' }, tailscale: { state: 'off' } })
})

it('shows what a launcher opened, and keeps it', async () => {
  const pool = new MemoryMediaPool()
  const url = 'http://192.168.1.9:3080/'
  await (await boot({ pool })).caller().set('lan', true)
  const run = await boot({ pool, config: { publicUrl: url, launched: { lan: url } } })
  expect(await run.view()).toEqual({
    available: true, advertisedUrl: url, routes: { lan: { state: 'launched', url }, tailscale: { state: 'off' } },
  })
  await expect(run.caller().set('lan', false)).rejects.toMatchObject({ code: 'network-access/fixed' })
  await run.caller().set('tailscale', true)
  await settled(run, { tailscale: { state: 'open' } })
  expect((await run.view()).advertisedUrl).toBe(url)
})

it('opens nothing for a server started with its own URL', async () => {
  const run = await boot({ config: { publicUrl: 'https://app.example/' } })
  expect(await run.view()).toMatchObject({ available: false, advertisedUrl: 'https://app.example/' })
  await expect(run.caller().set('lan', true)).rejects.toMatchObject({ code: 'network-access/fixed' })
})

// macOS has only 127.0.0.1; Linux and Windows answer on all of 127/8.
it.skipIf(process.platform === 'darwin')('opens nothing for a server on another address', async () => {
  const run = await boot({ host: '127.0.0.2' })
  expect(await run.view()).toMatchObject({ available: false, advertisedUrl: `http://127.0.0.2:${run.port}` })
})

it('answers only the owner', async () => {
  const run = await boot()
  const guest = run.caller({ kind: 'network-test-guest' })
  await expect(guest.set('lan', true)).rejects.toMatchObject({ code: 'network-access/owner-required' })
  await expect(run.ctx.networkAccess.set('lan', true)).rejects.toMatchObject({ code: 'network-access/owner-required' })
  const frames = guest.watch(new AbortController().signal)[Symbol.asyncIterator]()
  await expect(frames.next()).rejects.toMatchObject({ code: 'network-access/owner-required' })
})

it('streams each change until the caller leaves or the service stops', async () => {
  const run = await boot()
  const caller = new AbortController()
  const [left, kept] = [caller.signal, new AbortController().signal]
    .map(signal => run.caller().watch(signal)[Symbol.asyncIterator]())
  expect((await left!.next()).value).toMatchObject({ routes: { lan: { state: 'off' } } })
  await kept!.next()
  const leaving = left!.next()
  caller.abort()
  expect((await leaving).done).toBe(true)
  const changed = kept!.next()
  await run.caller().set('lan', true)
  expect((await changed).value).toMatchObject({ routes: { lan: { state: expect.stringMatching(/opening|open/) as string } } })
  await settled(run, { lan: { state: 'open' } })
  await kept!.next()
  const ending = kept!.next()
  await run.fiber.dispose()
  expect((await ending).done).toBe(true)
})
