import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { connect, isIPv4, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forward, lanAddress, serveTailnet, thisHost, type NetworkHost, type OpenAddress } from '../src/addresses.ts'
import { machine } from './fake-tailscale.ts'

let root: string
const open: OpenAddress[] = []
const servers: Server[] = []

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'network-access-')) })

afterEach(async () => {
  await Promise.all(open.splice(0).map(address => address.close()))
  await Promise.all(servers.splice(0).map(server => new Promise((resolve) => { server.close(resolve) })))
  rmSync(root, { recursive: true, force: true })
})

async function serve(host: NetworkHost, notice = (_text: string): void => {}, signal = new AbortController().signal, httpsPort = 443) {
  const address = await serveTailnet(host, httpsPort, 3080, { signal, notice })
  open.push(address)
  return address
}

describe('lanAddress', () => {
  it('reads this machine without contacting the network', async () => {
    expect(thisHost.addresses().every(isIPv4)).toBe(true)
    const routed = await thisHost.routedAddress()
    expect(routed === undefined || isIPv4(routed)).toBe(true)
  })

  it.each([
    ['', { addresses: ['172.17.0.1', '192.168.1.5'], routed: '192.168.1.5' }, '192.168.1.5'],
    ['', { addresses: ['203.0.113.4', '10.0.0.7'] }, '10.0.0.7'],
    ['172.17.0.1', { addresses: ['172.17.0.1', '192.168.1.5'], routed: '192.168.1.5' }, '172.17.0.1'],
  ])('uses %j on %j', async (requested, options, expected) => {
    expect(await lanAddress(machine(root, options), requested)).toBe(expected)
  })

  it.each([
    ['', { addresses: ['192.168.1.5', '172.17.0.1'] }, '192.168.1.5, 172.17.0.1'],
    ['', { addresses: ['203.0.113.4', '172.32.0.1', 'fd00::1'], routed: '203.0.113.4' }, 'none found'],
    ['203.0.113.4', { addresses: ['203.0.113.4'] }, 'none found'],
  ])('refuses %j on %j', async (requested, options, detail) => {
    await expect(lanAddress(machine(root, options), requested)).rejects.toMatchObject({ code: 'address', detail })
  })
})

// macOS has only 127.0.0.1; Linux and Windows answer on all of 127/8.
describe.skipIf(process.platform === 'darwin')('forward', () => {
  it('carries requests with their Host until closed, and reports an address in use', async () => {
    const server = createServer((request, response) => { response.end(request.headers.host) }).listen(0, '127.0.0.1')
    servers.push(server)
    await new Promise((resolve) => { server.once('listening', resolve) })
    const { port } = server.address() as AddressInfo
    const address = await forward('127.0.0.2', port)
    open.push(address)
    expect(address.url).toBe(`http://127.0.0.2:${port}/`)
    expect(await (await fetch(address.url)).text()).toBe(`127.0.0.2:${port}`)
    await expect(forward('127.0.0.2', port)).rejects.toMatchObject({ code: 'listen' })
    // An idle connection does not delay closing.
    const idle = connect(port, '127.0.0.2')
    const ended = new Promise((resolve) => { idle.once('close', resolve) })
    idle.on('error', () => {})
    await new Promise((resolve) => { idle.once('connect', resolve) })
    await address.close()
    await ended
    await expect(fetch(address.url)).rejects.toThrow()
  })

  it('ends a connection when the Web server is gone', async () => {
    const server = createServer().listen(0, '127.0.0.1')
    await new Promise((resolve) => { server.once('listening', resolve) })
    const { port } = server.address() as AddressInfo
    await new Promise((resolve) => { server.close(resolve) })
    open.push(await forward('127.0.0.2', port))
    await expect(fetch(`http://127.0.0.2:${port}/`)).rejects.toThrow()
  })
})

describe('serveTailnet', () => {
  it('offers the port on the tailnet name until closed', async () => {
    const address = await serve(machine(root), undefined, undefined, 8443)
    expect(address.url).toBe('https://box.example.ts.net:8443/')
    expect(readFileSync(join(root, 'calls'), 'utf8')).toBe('status --json --peers=false\nserve --https=8443 http://127.0.0.1:3080\n')
    await address.close()
    expect(await address.ended).toBe('no reason given')
  })

  it('passes on what Tailscale asks for before the address works, and nothing afterwards', async () => {
    const notice = vi.fn()
    const script = "console.log('visit https://login.example/f'); setTimeout(() => { console.log(' '); setTimeout(() => {"
      + "console.log('Available within your tailnet:'); setTimeout(() => { console.log('later'); process.exit() }, 50) }, 50) }, 50)"
    const address = await serve(machine(root, { serve: script }), notice)
    await address.ended
    expect(notice.mock.calls).toEqual([['visit https://login.example/f']])
  })

  it('reports why the address closed by itself', async () => {
    const script = "console.log('Available within your tailnet:'); setTimeout(() => { console.error('signed out'); process.exit(1) }, 50)"
    expect(await (await serve(machine(root, { serve: script }))).ended).toBe('signed out')
  })

  it.each([
    [{ BackendState: 'Stopped' }, { code: 'stopped', detail: 'Stopped' }],
    [{}, { code: 'stopped', detail: 'no state' }],
    [{ BackendState: 'Running' }, { code: 'name' }],
    ["console.error('not running'); process.exit(1)", { code: 'stopped', detail: 'not running' }],
    ['process.exit(1)', { code: 'stopped', detail: expect.stringContaining('Command failed') as string }],
  ])('refuses the status %j', async (status, failure) => {
    await expect(serve(machine(root, { status }))).rejects.toMatchObject(failure)
  })

  it('reports a missing program and a refused address', async () => {
    await expect(serve({ ...machine(root), tailscale: [join(root, 'absent')] })).rejects.toMatchObject({ code: 'missing' })
    await expect(serve(machine(root, { serve: "console.error('port in use'); process.exit(1)" })))
      .rejects.toMatchObject({ code: 'serve', detail: 'port in use' })
  })

  it('ends an attempt that waits for the user', async () => {
    const lifetime = new AbortController()
    const waiting = serve(machine(root, { serve: "console.log('visit https://login.example/f'); setInterval(() => {}, 1000)" }),
      () => { lifetime.abort() }, lifetime.signal)
    await expect(waiting).rejects.toMatchObject({ code: 'serve' })
  })
})
