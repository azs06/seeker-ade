import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createServer as createTcpServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenAddress } from '../../packages/experimental/network-access/src/addresses.ts'
import { NetworkAccessError, openNetworkAccess, type LauncherHost, type NetworkAccess } from './network.ts'

let root: string
let lines: string[]
const open: NetworkAccess[] = []
const servers: Server[] = []

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'seeker-network-'))
  lines = []
})

afterEach(async () => {
  await Promise.all(open.splice(0).map(access => access.close()))
  await Promise.all(servers.splice(0).map(server => new Promise((resolve) => { server.close(resolve) })))
  rmSync(root, { recursive: true, force: true })
})

/** A port no program uses on 127.0.0.1. */
function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createTcpServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => { resolve(port) })
    })
  })
}

/** An open local network address with an observable close. */
function lanAddress(address: string, port: number, close = vi.fn(() => Promise.resolve())): OpenAddress {
  return { url: `http://${address}:${port}/`, ended: new Promise(() => {}), close }
}

/** A machine whose `tailscale` is a script that records its arguments. */
function machine(options: { addresses?: string[]; routed?: string; status?: object; serve?: string } = {}): LauncherHost {
  const script = join(root, 'tailscale.mjs')
  writeFileSync(script, `
import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(join(root, 'calls'))}, args.join(' ') + '\\n')
if (args[0] === 'status') console.log(${JSON.stringify(JSON.stringify(options.status ?? { BackendState: 'Running', Self: { DNSName: 'box.example.ts.net.' } }))})
else { ${options.serve ?? "console.log('Available within your tailnet:'); setInterval(() => {}, 1000)"} }
`)
  return {
    addresses: () => options.addresses ?? ['192.168.1.5'],
    routedAddress: () => Promise.resolve(options.routed),
    tailscale: [process.execPath, script],
    forward: (address, port) => Promise.resolve(lanAddress(address, port)),
    print: (line) => { lines.push(line) },
  }
}

async function openAccess(argv: string[], host: LauncherHost): Promise<NetworkAccess> {
  const access = await openNetworkAccess(argv, host)
  open.push(access)
  return access
}

describe('openNetworkAccess', () => {
  it('leaves other arguments unchanged without a network flag', async () => {
    const access = await openAccess(['--no-open', '--host', '10.0.0.7'], machine())
    expect(access.args).toEqual(['--no-open', '--host', '10.0.0.7'])
    expect(access.env).toEqual({ SEEKER_NETWORK_ACCESS: '{}' })
    expect(lines).toEqual([])
  })

  it('runs tailscale serve for the server port and advertises the tailnet name over HTTPS', async () => {
    const port = await freePort()
    const access = await openAccess(['--tailscale', '--port', String(port)], machine())
    expect(access.args).toEqual(['--trusted-host', 'box.example.ts.net', '--public-url', 'https://box.example.ts.net/', '--port', String(port)])
    expect(readFileSync(join(root, 'calls'), 'utf8')).toBe(`status --json --peers=false\nserve --https=443 http://127.0.0.1:${port}\n`)
  })

  it('keeps a chosen tailnet port in the address', async () => {
    const access = await openAccess(['--tailscale=8443', `--port=${await freePort()}`], machine())
    expect(access.args.slice(0, 4)).toEqual(['--trusted-host', 'box.example.ts.net:8443', '--public-url', 'https://box.example.ts.net:8443/'])
  })

  it('shows what Tailscale asks for while HTTPS is off for the tailnet', async () => {
    const serve = "console.log('To enable HTTPS, visit: https://login.example/f'); setTimeout(() => console.log('Available within your tailnet:'), 200); setInterval(() => {}, 1000)"
    await openAccess(['--tailscale', `--port=${await freePort()}`], machine({ serve }))
    expect(lines[0]).toBe('To enable HTTPS, visit: https://login.example/f')
  })

  it('reports when tailscale serve ends by itself, and not when it is closed', async () => {
    const serve = "console.log('Available within your tailnet:'); setTimeout(() => { console.error('signed out'); process.exit(1) }, 200)"
    await openAccess(['--tailscale', `--port=${await freePort()}`], machine({ serve }))
    await vi.waitFor(() => { expect(lines.at(-1)).toContain('Tailscale access ended: signed out') }, 5000)
  })

  it.each([
    [{ BackendState: 'Stopped' }, 'reports Stopped'],
    [{ BackendState: 'Running', Self: { DNSName: '' } }, 'needs MagicDNS'],
  ])('refuses an unusable Tailscale state %j', async (status, message) => {
    await expect(openNetworkAccess(['--tailscale', `--port=${await freePort()}`], machine({ status }))).rejects.toThrow(message)
  })

  it('reports a missing Tailscale and a refused serve', async () => {
    const port = `--port=${await freePort()}`
    await expect(openNetworkAccess(['--tailscale', port], { ...machine(), tailscale: [join(root, 'absent')] })).rejects.toThrow('install Tailscale')
    const serve = "console.error('Access denied: serve config denied'); process.exit(1)"
    await expect(openNetworkAccess(['--tailscale', port], machine({ serve }))).rejects.toThrow('Access denied: serve config denied')
  })

  it.each([
    [['--lan'], { addresses: ['192.168.1.5', '172.17.0.1'] }, 'could not choose an address of this machine (192.168.1.5, 172.17.0.1)'],
    [['--lan'], { addresses: ['203.0.113.4', '100.64.0.9'], routed: '203.0.113.4' }, 'none found'],
    [['--lan=203.0.113.4'], { addresses: ['203.0.113.4'] }, 'is not a private IPv4 address'],
    [['--lan=0.0.0.0'], {}, 'is not a private IPv4 address'],
  ])('refuses %j without one private address', async (argv, options, message) => {
    await expect(openNetworkAccess([...argv, `--port=${await freePort()}`], machine(options))).rejects.toThrow(message)
  })

  it.each([
    [['--lan', '--host', '10.0.0.7'], '--host cannot be combined'],
    [['--tailscale', '--public-url=https://app.example/'], '--public-url cannot be combined'],
    [['--lan', '--port', '0'], '--port needs a port'],
    [['--tailscale=high'], '--tailscale needs a port'],
  ])('refuses the arguments %j', async (argv, message) => {
    const failure = openNetworkAccess(argv, machine())
    await expect(failure).rejects.toBeInstanceOf(NetworkAccessError)
    await expect(failure).rejects.toThrow(message)
  })

  it('opens nothing while another program serves the port', async () => {
    const server = createServer().listen(0, '127.0.0.1')
    servers.push(server)
    await new Promise((resolve) => { server.once('listening', resolve) })
    const { port } = server.address() as AddressInfo
    await expect(openNetworkAccess(['--tailscale', `--port=${port}`], machine())).rejects.toThrow(`port ${port} is not available`)
    expect(lines).toEqual([])
  })

  it.each(['--help', '-h'])('opens nothing for %s, even while another program serves the port', async (help) => {
    const server = createServer().listen(0, '127.0.0.1')
    servers.push(server)
    await new Promise((resolve) => { server.once('listening', resolve) })
    const port = `--port=${(server.address() as AddressInfo).port}`
    const forward = vi.fn((address: string, at: number) => Promise.resolve(lanAddress(address, at)))
    const access = await openAccess(['--lan', '--tailscale', port, help], { ...machine(), forward })
    expect(access.args).toEqual([port, help])
    expect(access.env).toEqual({ SEEKER_NETWORK_ACCESS: '{}' })
    expect(forward).not.toHaveBeenCalled()
    expect(existsSync(join(root, 'calls'))).toBe(false)
    expect(lines).toEqual([])
  })

  it('forwards the default route\'s address, and advertises the local address when both are open', async () => {
    const port = await freePort()
    const closed = vi.fn(() => Promise.resolve())
    const forwarded = vi.fn((address: string, at: number) => Promise.resolve(lanAddress(address, at, closed)))
    const host = { ...machine({ addresses: ['172.17.0.1', '192.168.1.5'], routed: '192.168.1.5' }), forward: forwarded }
    const lan = await openNetworkAccess(['--lan', `--port=${port}`], host)
    expect(forwarded).toHaveBeenCalledWith('192.168.1.5', port)
    expect(lan.args.slice(0, 4)).toEqual(['--trusted-host', `192.168.1.5:${port}`, '--public-url', `http://192.168.1.5:${port}/`])
    expect(lines.join('\n')).toContain('This address uses HTTP')
    await lan.close()
    expect(closed).toHaveBeenCalledOnce()
    const both = await openAccess(['--lan=172.17.0.1', '--tailscale', `--port=${port}`], host)
    expect(both.args.slice(0, 6)).toEqual([
      '--trusted-host', `172.17.0.1:${port}`, '--trusted-host', 'box.example.ts.net', '--public-url', `http://172.17.0.1:${port}/`,
    ])
    expect(JSON.parse(both.env.SEEKER_NETWORK_ACCESS)).toEqual({ lan: `http://172.17.0.1:${port}/`, tailscale: 'https://box.example.ts.net/' })
  })

  it('closes the local network address when Tailscale fails', async () => {
    const closed = vi.fn(() => Promise.resolve())
    const host = {
      ...machine({ status: { BackendState: 'NeedsLogin' } }),
      forward: (address: string, port: number) => Promise.resolve(lanAddress(address, port, closed)),
    }
    await expect(openNetworkAccess(['--lan', '--tailscale', `--port=${await freePort()}`], host)).rejects.toThrow('NeedsLogin')
    expect(closed).toHaveBeenCalledOnce()
  })
})
