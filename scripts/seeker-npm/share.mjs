/**
 * Sharing flags of the Seeker ADE launchers, translated into flags that every
 * `dsh web` release accepts.
 *
 * `--lan` binds this machine's private IPv4 address. `--tailscale` keeps the
 * loopback listener and publishes it with `tailscale serve`, which is private
 * to the tailnet, unlike Funnel. `dsh web` binds one address, so the two flags
 * exclude each other. Sign-in still guards both: the GUI can run code here.
 */
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { networkInterfaces } from 'node:os'

/** Port `dsh web` listens on without `--port`. */
const DEFAULT_PORT = 3080

/** Private IPv4 ranges from RFC 1918. */
const PRIVATE_IPV4 = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/

/** A sharing request that cannot be met; the message is the usage error to print. */
export class ShareError extends Error {
  name = 'ShareError'
}

/**
 * Find the machine's one private IPv4 address. Several candidates are an
 * error, because a wrong guess would expose the GUI on an unintended network.
 */
function lanHost(interfaces) {
  const candidates = Object.entries(interfaces).flatMap(([name, addresses = []]) => addresses
    .filter(({ address, family, internal }) => family === 'IPv4' && !internal && PRIVATE_IPV4.test(address))
    .map(({ address }) => ({ name, address })))
  if (candidates.length === 0) throw new ShareError('--lan found no private IPv4 address; connect to a network or name an address with --host')
  if (candidates.length > 1) {
    const list = candidates.map(({ name, address }) => `${address} (${name})`).join(', ')
    throw new ShareError(`--lan found several private addresses; choose one with --host instead: ${list}`)
  }
  return candidates[0].address
}

/** Read the machine's tailnet DNS name from `tailscale status --json`. */
function tailnetHost(readStatus) {
  let status
  try {
    status = JSON.parse(readStatus())
  } catch (error) {
    if (error.code === 'ENOENT') throw new ShareError('--tailscale needs the `tailscale` command; install Tailscale and put its CLI on PATH')
    throw new ShareError('--tailscale could not read `tailscale status`; check that Tailscale is running')
  }
  if (status.BackendState !== 'Running') throw new ShareError('--tailscale needs a connected tailnet; run `tailscale up`')
  const host = (status.Self?.DNSName ?? '').replace(/\.$/, '')
  if (host === '') throw new ShareError('--tailscale needs MagicDNS; enable it for the tailnet')
  return host
}

/** Read `--port`; the last occurrence wins, as in `dsh web`. */
function portOf(args) {
  let port = String(DEFAULT_PORT)
  args.forEach((argument, index) => {
    if (argument === '--port') port = args[index + 1] ?? ''
    else if (argument.startsWith('--port=')) port = argument.slice('--port='.length)
  })
  if (!/^\d+$/.test(port) || Number(port) === 0) throw new ShareError('--tailscale needs a fixed --port')
  return Number(port)
}

/** Reject flags that set the same listener or address as a sharing flag. */
function rejectConflicts(args, flag, conflicts) {
  const conflict = conflicts.find(name => args.some(argument => argument === name || argument.startsWith(`${name}=`)))
  if (conflict !== undefined) throw new ShareError(`${flag} cannot be combined with ${conflict}`)
}

function systemStatus() {
  return execFileSync('tailscale', ['status', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 })
}

/**
 * Replace `--lan` or `--tailscale` with the `dsh web` flags that implement it.
 * `tailscalePort` is the loopback port to pass to {@link serveOnTailnet}.
 */
export function resolveShare(args, { interfaces = networkInterfaces(), readStatus = systemStatus } = {}) {
  const lan = args.includes('--lan')
  const tailscale = args.includes('--tailscale')
  const rest = args.filter(argument => argument !== '--lan' && argument !== '--tailscale')
  if (!lan && !tailscale || rest.includes('--help') || rest.includes('-h')) return { args: rest }
  if (lan && tailscale) throw new ShareError('--lan cannot be combined with --tailscale')
  if (lan) {
    rejectConflicts(rest, '--lan', ['--host'])
    return { args: [`--host=${lanHost(interfaces)}`, ...rest] }
  }
  rejectConflicts(rest, '--tailscale', ['--host', '--public-url', '--tls-cert', '--tls-key'])
  const tailscalePort = portOf(rest)
  const host = tailnetHost(readStatus)
  return { args: [`--public-url=https://${host}/`, `--trusted-host=${host}`, ...rest], tailscalePort }
}

/** Fail when another program holds the port, so that program is never published by mistake. */
async function requireFreePort(port) {
  const probe = createServer()
  await new Promise((resolve, reject) => {
    probe.once('error', () => { reject(new ShareError(`port ${port} is already in use; stop that program or pass another --port`)) })
    probe.listen(port, '127.0.0.1', () => { probe.close(resolve) })
  })
}

/**
 * Publish a loopback port on the tailnet until the returned function is
 * called. The foreground `tailscale serve` removes its mapping when it stops
 * and leaves the machine's saved serve configuration alone.
 */
export async function serveOnTailnet(port) {
  await requireFreePort(port)
  // stderr keeps stdout to the URL lines `dsh web` prints; it also shows Tailscale's HTTPS-consent link.
  const child = spawn('tailscale', ['serve', String(port)], { stdio: ['ignore', process.stderr, process.stderr] })
  let stopping = false
  const report = (reason) => {
    if (!stopping) console.error(`seeker-ade: the Tailscale address is unavailable: ${reason}`)
    stopping = true
  }
  child.once('error', (error) => { report(error.message) })
  child.once('exit', (code) => { report(`tailscale serve exited with code ${code}`) })
  return () => {
    if (stopping) return
    stopping = true
    child.kill()
  }
}
