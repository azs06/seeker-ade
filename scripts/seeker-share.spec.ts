/** Sharing flags of the Seeker ADE launchers: flag translation, usage errors, and the published launcher end to end. */
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir, type NetworkInterfaceInfo } from 'node:os'
import { delimiter, join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { resolveShare } from './seeker-npm/share.mjs'

function ipv4(address: string, internal = false): NetworkInterfaceInfo {
  return { address, internal, family: 'IPv4', netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: `${address}/24` }
}

const loopback = [ipv4('127.0.0.1', true)]
const running = JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'box.tail1.ts.net.' } })

describe('resolveShare', () => {
  it('forwards arguments unchanged without a sharing flag', () => {
    expect(resolveShare(['--port', '3091', '--no-open'])).toEqual({ args: ['--port', '3091', '--no-open'] })
  })

  it('binds the one private address for --lan, ignoring loopback, public, and tailnet addresses', () => {
    const interfaces = { lo: loopback, wlan0: [ipv4('192.168.1.20')], eth1: [ipv4('203.0.113.4')], tailscale0: [ipv4('100.101.1.2')] }
    expect(resolveShare(['--no-open', '--lan'], { interfaces })).toEqual({ args: ['--host=192.168.1.20', '--no-open'] })
  })

  it('names every candidate instead of guessing between private addresses', () => {
    const interfaces = { wlan0: [ipv4('192.168.1.20')], docker0: [ipv4('172.17.0.1')] }
    expect(() => resolveShare(['--lan'], { interfaces })).toThrow('choose one with --host instead: 192.168.1.20 (wlan0), 172.17.0.1 (docker0)')
  })

  it('reports a machine without a private address', () => {
    expect(() => resolveShare(['--lan'], { interfaces: { lo: loopback } })).toThrow('no private IPv4 address')
  })

  it.each([
    { args: ['--tailscale'], port: 3080 },
    { args: ['--tailscale', '--port', '3091'], port: 3091 },
    { args: ['--port=3091', '--tailscale', '--port=3092'], port: 3092 },
  ])('advertises and trusts the tailnet name for $args', ({ args, port }) => {
    expect(resolveShare(args, { readStatus: () => running })).toEqual({
      args: ['--public-url=https://box.tail1.ts.net/', '--trusted-host=box.tail1.ts.net', ...args.filter(argument => argument !== '--tailscale')],
      tailscalePort: port,
    })
  })

  it.each([
    { status: '{"BackendState":"Stopped"}', message: 'tailscale up' },
    { status: '{"BackendState":"Running","Self":{"DNSName":""}}', message: 'MagicDNS' },
    { status: 'not json', message: 'check that Tailscale is running' },
  ])('reports the unusable Tailscale status $status', ({ status, message }) => {
    expect(() => resolveShare(['--tailscale'], { readStatus: () => status })).toThrow(message)
  })

  it.each([
    ['--lan', '--tailscale'],
    ['--lan', '--host', '10.0.0.7'],
    ['--tailscale', '--host=10.0.0.7'],
    ['--tailscale', '--public-url', 'https://app.example/'],
    ['--tailscale', '--tls-cert', 'cert.pem'],
  ])('rejects %s with %s', (...args) => {
    expect(() => resolveShare(args, { readStatus: () => running })).toThrow('cannot be combined with')
  })

  it.each(['0', 'abc'])('rejects --tailscale with --port %s', (port) => {
    expect(() => resolveShare(['--tailscale', '--port', port], { readStatus: () => running })).toThrow('fixed --port')
  })

  it('leaves --help to dsh web', () => {
    expect(resolveShare(['--tailscale', '--help'])).toEqual({ args: ['--help'] })
  })
})

/** The launcher beside a fake `dsh` that records its arguments, and optionally a fake `tailscale` that does the same. */
function launcher(tailscale: boolean): {
  run: (...args: string[]) => { status: number | null; stderr: string }
  read: (name: string) => string | undefined
} {
  const root = mkdtempSync(join(tmpdir(), 'seeker-share-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  for (const file of ['bin.mjs', 'share.mjs']) cpSync(join(import.meta.dirname, 'seeker-npm', file), join(root, file))
  const dsh = join(root, 'node_modules', '@deepseek-ai', 'dsh')
  const bin = join(root, 'bin')
  mkdirSync(dsh, { recursive: true })
  mkdirSync(bin)
  writeFileSync(join(dsh, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', type: 'module', bin: { dsh: 'dsh.mjs' } }))
  // Exits only once `tailscale serve` has recorded its start, so the assertion never races it.
  writeFileSync(join(dsh, 'dsh.mjs'), `
import { existsSync, writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(join(root, 'dsh.args'))}, process.argv.slice(2).join(' '))
if (${String(tailscale)}) while (!existsSync(${JSON.stringify(join(root, 'serve.args'))})) await new Promise(resolve => setTimeout(resolve, 10))
`)
  if (tailscale) {
    writeFileSync(join(bin, 'tailscale'), `#!${process.execPath}
const { writeFileSync } = require('node:fs')
if (process.argv[2] === 'status') process.stdout.write(${JSON.stringify(running)})
else {
  process.once('SIGTERM', () => { writeFileSync(${JSON.stringify(join(root, 'serve.stopped'))}, ''); process.exit(0) })
  setInterval(() => {}, 1000)
  writeFileSync(${JSON.stringify(join(root, 'serve.args'))}, process.argv.slice(2).join(' '))
}
`)
    chmodSync(join(bin, 'tailscale'), 0o755)
  }
  return {
    run: (...args) => {
      const PATH = tailscale ? `${bin}${delimiter}${process.env.PATH ?? ''}` : bin
      return spawnSync(process.execPath, [join(root, 'bin.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, PATH } })
    },
    read: name => existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : undefined,
  }
}

// The fake CLI is a shebang script, which Windows cannot spawn by name.
describe.skipIf(process.platform === 'win32')('seeker-ade launcher', () => {
  async function reservePort(): Promise<{ port: number; release: () => Promise<void> }> {
    const server = createServer()
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    return {
      port: (server.address() as AddressInfo).port,
      release: () => new Promise((resolve) => { server.close(() => { resolve() }) }),
    }
  }

  it('serves the port on the tailnet while dsh web runs, then stops', async () => {
    const { port, release } = await reservePort()
    await release()
    const { run, read } = launcher(true)
    const { status, stderr } = run('--tailscale', '--port', String(port))
    expect({ status, stderr }).toEqual({ status: 0, stderr: '' })
    expect(read('dsh.args')).toMatch(new RegExp(`--public-url=https://box\\.tail1\\.ts\\.net/ --trusted-host=box\\.tail1\\.ts\\.net --port ${String(port)}$`))
    expect(read('serve.args')).toBe(`serve ${String(port)}`)
    expect(read('serve.stopped')).toBe('')
  })

  it('never publishes a port another program holds', async () => {
    const { port, release } = await reservePort()
    onTestFinished(release)
    const { run, read } = launcher(true)
    const { status, stderr } = run('--tailscale', '--port', String(port))
    expect(status).toBe(1)
    expect(stderr).toContain(`port ${String(port)} is already in use`)
    expect(read('serve.args')).toBeUndefined()
    expect(read('dsh.args')).toBeUndefined()
  })

  it('stops with a usage error when the Tailscale CLI is missing', () => {
    const { run, read } = launcher(false)
    const { status, stderr } = run('--tailscale')
    expect(status).toBe(1)
    expect(stderr).toBe('error: --tailscale needs the `tailscale` command; install Tailscale and put its CLI on PATH\n')
    expect(read('dsh.args')).toBeUndefined()
  })
})
