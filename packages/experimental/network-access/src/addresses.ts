/**
 * Addresses that lead other devices to a Web server listening on `127.0.0.1`:
 * a TCP forwarder on one private IPv4 address, and `tailscale serve`, which
 * offers HTTPS to the tailnet while it runs in the foreground and removes
 * itself when it ends. The Seeker ADE launchers also run this module, copied
 * out of the package by `scripts/pack-seeker.ts`, so it uses only Node.js
 * built-ins and erasable types.
 */
import { execFile, spawn } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { existsSync } from 'node:fs'
import { connect, createServer, isIPv4, type Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import type { NetworkFailureCode } from './types.ts'

/** The command-line program inside the macOS app, which is not on `PATH` by default. */
const MACOS_TAILSCALE = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
/** Line `tailscale serve` prints once the address works. */
const SERVE_READY = 'Available within your tailnet'

/** A problem the person can fix; launchers print its message without a stack. */
export class NetworkAccessError extends /* plain-error: the launchers run this module without DSH packages. */ Error {
  /** Failure Settings explains in the user's language; absent for wrong launcher arguments. */
  readonly code: NetworkFailureCode | undefined
  /** Message of the operating system or of Tailscale; empty without one. */
  readonly detail: string

  /**
   * @param message - explanation naming the launcher option.
   * @param code - value of {@link code}.
   * @param detail - value of {@link detail}.
   */
  constructor(message: string, code?: NetworkFailureCode, detail = '') {
    super(message)
    this.code = code
    this.detail = detail
  }
}

/** Facts and programs of this machine, replaceable in tests. */
export interface NetworkHost {
  /** IPv4 addresses of the external interfaces. */
  addresses(): string[]
  /** Source address of the default route, or undefined without one. */
  routedAddress(): Promise<string | undefined>
  /** The Tailscale program and its leading arguments. */
  tailscale: readonly [string, ...string[]]
}

/** One address leading to the Web server. */
export interface OpenAddress {
  /** Root URL for other devices. */
  readonly url: string
  /** Resolves with the reason when the address closes by itself; never settles otherwise. */
  readonly ended: Promise<string>
  /** Close the address and its connections. */
  close(): Promise<void>
}

/** Read the default route's source address; connecting a UDP socket sends nothing. */
function routedAddress(): Promise<string | undefined> {
  return new Promise((resolve) => {
    const socket = createSocket('udp4')
    const finish = (address?: string): void => {
      socket.close()
      resolve(address)
    }
    /* v8 ignore next -- only a machine without a default route reports this error. */
    socket.once('error', () => { finish() })
    // 192.0.2.1 is reserved for documentation (RFC 5737).
    /* v8 ignore next -- only a machine with a default route connects. */
    socket.connect(9, '192.0.2.1', () => { finish(socket.address().address) })
  })
}

/** This machine. */
export const thisHost: NetworkHost = {
  addresses: () => Object.values(networkInterfaces()).flat()
    .filter(entry => entry !== undefined).filter(entry => entry.family === 'IPv4' && !entry.internal).map(entry => entry.address),
  routedAddress,
  /* v8 ignore next -- the macOS app path exists on macOS only. */
  tailscale: [process.platform === 'darwin' && existsSync(MACOS_TAILSCALE) ? MACOS_TAILSCALE : 'tailscale'],
}

/** Whether an IPv4 address belongs to a private network (RFC 1918). */
function isPrivate(address: string): boolean {
  if (!isIPv4(address)) return false
  const [first = 0, second = 0] = address.split('.').map(Number)
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168)
}

/**
 * Choose the private address other devices use, or check a requested one.
 * @param host - machine facts.
 * @param requested - address to use, or an empty string to take the default route's.
 * @returns a private IPv4 address of this machine.
 * @throws NetworkAccessError when there is no single private address or the requested one is not private.
 */
export async function lanAddress(host: NetworkHost, requested: string): Promise<string> {
  const candidates = host.addresses().filter(isPrivate)
  const listed = candidates.length === 0 ? 'none found' : candidates.join(', ')
  if (requested !== '') {
    if (candidates.includes(requested)) return requested
    throw new NetworkAccessError(`--lan=${requested} is not a private IPv4 address of this machine (${listed})`, 'address', listed)
  }
  const routed = await host.routedAddress()
  if (routed !== undefined && candidates.includes(routed)) return routed
  const [only, ...others] = candidates
  if (only !== undefined && others.length === 0) return only
  throw new NetworkAccessError(
    `--lan could not choose an address of this machine (${listed}); name one with --lan=<address>`, 'address', listed)
}

/**
 * Forward one address to the Web server on `127.0.0.1` at the same port.
 * @param address - IPv4 address of this machine to listen on.
 * @param port - port of both listeners.
 * @returns the open address.
 * @throws NetworkAccessError when the address cannot be opened.
 */
export async function forward(address: string, port: number): Promise<OpenAddress> {
  const sockets = new Set<Socket>()
  const server = createServer((incoming) => {
    const outgoing = connect(port, '127.0.0.1')
    for (const [socket, other] of [[incoming, outgoing], [outgoing, incoming]] as const) {
      sockets.add(socket)
      // Either side failing ends the pair; the browser reports or retries the request.
      socket.on('error', () => { other.destroy() })
      socket.on('close', () => {
        sockets.delete(socket)
        other.destroy()
      })
      socket.pipe(other)
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', (error) => {
      reject(new NetworkAccessError(`--lan could not listen on ${address}:${port}: ${error.message}`, 'listen', error.message))
    })
    server.listen(port, address, resolve)
  })
  return {
    url: new URL(`http://${address}:${port}/`).href,
    ended: new Promise(() => {}),
    close: () => new Promise((resolve) => {
      server.close(() => { resolve() })
      for (const socket of sockets) socket.destroy()
    }),
  }
}

/** Read this machine's tailnet name from a connected Tailscale. */
async function tailnetName([command, ...leading]: NetworkHost['tailscale'], signal: AbortSignal): Promise<string> {
  const output = await new Promise<string>((resolve, reject) => {
    execFile(command, [...leading, 'status', '--json', '--peers=false'], { signal }, (error, stdout, stderr) => {
      if (error === null) resolve(stdout)
      else if (error.code === 'ENOENT') {
        reject(new NetworkAccessError('--tailscale needs the tailscale command; install Tailscale and sign in first', 'missing'))
      } else {
        const reason = stderr.trim() || error.message
        reject(new NetworkAccessError(`--tailscale could not read the Tailscale status: ${reason}`, 'stopped', reason))
      }
    })
  })
  const status = JSON.parse(output) as { BackendState?: string; Self?: { DNSName?: string } }
  if (status.BackendState !== 'Running') {
    const state = status.BackendState ?? 'no state'
    throw new NetworkAccessError(`--tailscale needs a connected Tailscale, which reports ${state}; run "tailscale up"`, 'stopped', state)
  }
  const name = status.Self?.DNSName?.replace(/\.$/, '') ?? ''
  if (name === '') {
    throw new NetworkAccessError('--tailscale needs MagicDNS; turn it on in the DNS page of the Tailscale admin console', 'name')
  }
  return name
}

/**
 * Offer the Web server to the tailnet over HTTPS, resolving once the address works.
 * @param host - machine facts and the Tailscale program.
 * @param httpsPort - port on the tailnet name.
 * @param port - port of the Web server on `127.0.0.1`.
 * @param options.signal - closes the address, or ends an attempt that has not finished, including one waiting for the user.
 * @param options.notice - receives what Tailscale asks for meanwhile, such as the link that turns on HTTPS.
 * @returns the open address.
 * @throws NetworkAccessError when Tailscale is absent, not connected, or refuses.
 */
export async function serveTailnet(
  host: NetworkHost, httpsPort: number, port: number, options: { signal: AbortSignal; notice: (text: string) => void },
): Promise<OpenAddress> {
  const name = await tailnetName(host.tailscale, options.signal)
  const [command, ...leading] = host.tailscale
  const child = spawn(command, [...leading, 'serve', `--https=${httpsPort}`, `http://127.0.0.1:${port}`], {
    stdio: ['ignore', 'pipe', 'pipe'], signal: options.signal,
  })
  let ready = false
  let errors = ''
  const appendError = (text: string): void => {
    errors += text
    if (errors.length > 16_384) errors = errors.slice(-16_384)
  }
  child.stderr.setEncoding('utf8').on('data', appendError)
  const closed = new Promise<string>((resolve) => {
    child.once('error', (error) => { appendError(error.message) })
    child.once('close', () => { resolve(errors.trim() || 'no reason given') })
  })
  await new Promise<void>((resolve, reject) => {
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      if (ready) return
      if (text.includes(SERVE_READY)) {
        ready = true
        resolve()
      } else if (text.trim() !== '') {
        // Without HTTPS on the tailnet, Tailscale prints a link that turns it on and waits.
        options.notice(text.trim())
      }
    })
    void closed.then((reason) => {
      reject(new NetworkAccessError(`--tailscale could not start "tailscale serve" on port ${httpsPort}: ${reason}\n`
        + 'If another service uses that port, choose one with --tailscale=<port>, for example --tailscale=8443.', 'serve', reason))
    })
  })
  return {
    url: new URL(`https://${name}:${httpsPort}/`).href,
    ended: closed,
    close: async () => {
      child.kill()
      await closed
    },
  }
}
