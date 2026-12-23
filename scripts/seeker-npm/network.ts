/**
 * Network access for the Seeker ADE launchers: `--lan` and `--tailscale`.
 *
 * The Web server stays on `127.0.0.1`. `--lan` forwards one private IPv4
 * address of this machine to it, and `--tailscale` runs `tailscale serve` in
 * the foreground, which offers HTTPS to the tailnet and removes itself when it
 * ends. Both add the `dsh web` arguments that trust and advertise the address;
 * sign-in stays with the Web server. `pack-seeker.ts` writes this module as
 * `network.mjs`, so it uses only Node.js built-ins and erasable types.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { existsSync } from 'node:fs'
import { connect, createServer, isIPv4, type Server, type Socket } from 'node:net'
import { networkInterfaces } from 'node:os'

/** Port of `dsh web` when the arguments name none. */
const DEFAULT_PORT = 3080
/** Arguments of `dsh web` that choose an address themselves. */
const ADDRESS_FLAGS = ['--host', '--public-url', '--tls-cert', '--tls-key']
/** The command-line program inside the macOS app, which is not on `PATH` by default. */
const MACOS_TAILSCALE = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
/** Line `tailscale serve` prints once the address works. */
const SERVE_READY = 'Available within your tailnet'

/** A problem the person can fix; launchers print its message without a stack. */
export class NetworkAccessError extends Error {}

/** Facts and programs of this machine, replaceable in tests. */
export interface NetworkHost {
  /** IPv4 addresses of the external interfaces. */
  addresses(): string[]
  /** Source address of the default route, or undefined without one. */
  routedAddress(): Promise<string | undefined>
  /** The Tailscale program and its leading arguments. */
  tailscale: readonly [string, ...string[]]
  /** Forward an address to the same port on 127.0.0.1, until the returned function runs. */
  forward(address: string, port: number): Promise<() => void>
  /** Print one line for the person. */
  print(line: string): void
}

/** Open addresses and the arguments that make the Web server accept them. */
export interface NetworkAccess {
  /** Arguments for `dsh web`, without the network flags. */
  args: string[]
  /** Close the forwarder and end `tailscale serve`. */
  close(): void
}

/** Read the default route's source address; connecting a UDP socket sends nothing. */
function routedAddress(): Promise<string | undefined> {
  return new Promise((resolve) => {
    const socket = createSocket('udp4')
    const finish = (address?: string): void => {
      socket.close()
      resolve(address)
    }
    socket.once('error', () => { finish() })
    // 192.0.2.1 is reserved for documentation (RFC 5737).
    socket.connect(9, '192.0.2.1', () => { finish(socket.address().address) })
  })
}

/** This machine. */
const thisHost: NetworkHost = {
  addresses: () => Object.values(networkInterfaces()).flatMap(entries => entries ?? [])
    .filter(entry => entry.family === 'IPv4' && !entry.internal).map(entry => entry.address),
  routedAddress,
  tailscale: [process.platform === 'darwin' && existsSync(MACOS_TAILSCALE) ? MACOS_TAILSCALE : 'tailscale'],
  forward,
  print: (line) => { console.log(line) },
}

/** Whether an IPv4 address belongs to a private network (RFC 1918). */
function isPrivate(address: string): boolean {
  if (!isIPv4(address)) return false
  const [first = 0, second = 0] = address.split('.').map(Number)
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168)
}

/** Read a port number, or fail naming the flag. */
function parsePort(value: string | undefined, flag: string): number {
  const port = value !== undefined && /^\d+$/.test(value) ? Number(value) : 0
  if (port < 1 || port > 65_535) throw new NetworkAccessError(`${flag} needs a port from 1 to 65535 when used with network access`)
  return port
}

/** The port the Web server will listen on, read from its own arguments. */
function serverPort(args: readonly string[]): number {
  const at = args.findLastIndex(argument => argument === '--port' || argument.startsWith('--port='))
  const argument = args[at]
  if (argument === undefined) return DEFAULT_PORT
  return parsePort(argument === '--port' ? args[at + 1] : argument.slice('--port='.length), '--port')
}

/** Choose the address for `--lan`, or check the one it names. */
async function lanAddress(host: NetworkHost, requested: string): Promise<string> {
  const candidates = host.addresses().filter(isPrivate)
  const listed = candidates.length === 0 ? 'none found' : candidates.join(', ')
  if (requested !== '') {
    if (candidates.includes(requested)) return requested
    throw new NetworkAccessError(`--lan=${requested} is not a private IPv4 address of this machine (${listed})`)
  }
  const routed = await host.routedAddress()
  if (routed !== undefined && candidates.includes(routed)) return routed
  const [only, ...others] = candidates
  if (only !== undefined && others.length === 0) return only
  throw new NetworkAccessError(`--lan could not choose an address of this machine (${listed}); name one with --lan=<address>`)
}

/** Fail when another program already serves the port, which the open addresses would then expose. */
async function requireFreePort(port: number): Promise<void> {
  const probe = createServer()
  await new Promise<void>((resolve, reject) => {
    probe.once('error', (error) => {
      reject(new NetworkAccessError(`port ${port} is not available on 127.0.0.1 (${error.message}); choose another with --port`))
    })
    probe.listen(port, '127.0.0.1', () => { probe.close(() => { resolve() }) })
  })
}

/**
 * Forward one address to the Web server on `127.0.0.1` at the same port.
 * @param address - IPv4 address of this machine to listen on.
 * @param port - port of both listeners.
 * @returns a function that stops listening and ends open connections.
 * @throws NetworkAccessError when the address cannot be opened.
 */
export async function forward(address: string, port: number): Promise<() => void> {
  const sockets = new Set<Socket>()
  const server: Server = createServer((incoming) => {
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
      reject(new NetworkAccessError(`--lan could not listen on ${address}:${port}: ${error.message}`))
    })
    server.listen(port, address, resolve)
  })
  return () => {
    server.close()
    for (const socket of sockets) socket.destroy()
  }
}

/** Read this machine's tailnet name from a connected Tailscale. */
async function tailnetName([command, ...leading]: NetworkHost['tailscale']): Promise<string> {
  const output = await new Promise<string>((resolve, reject) => {
    execFile(command, [...leading, 'status', '--json', '--peers=false'], (error, stdout, stderr) => {
      if (error === null) resolve(stdout)
      else if (error.code === 'ENOENT') reject(new NetworkAccessError('--tailscale needs the tailscale command; install Tailscale and sign in first'))
      else reject(new NetworkAccessError(`--tailscale could not read the Tailscale status: ${stderr.trim() || error.message}`))
    })
  })
  const status = JSON.parse(output) as { BackendState?: string; Self?: { DNSName?: string } }
  if (status.BackendState !== 'Running') {
    throw new NetworkAccessError(`--tailscale needs a connected Tailscale, which reports ${status.BackendState ?? 'no state'}; run "tailscale up"`)
  }
  const name = status.Self?.DNSName?.replace(/\.$/, '') ?? ''
  if (name === '') throw new NetworkAccessError('--tailscale needs MagicDNS; turn it on in the DNS page of the Tailscale admin console')
  return name
}

/** Run `tailscale serve` until closed, resolving once the tailnet address works. */
async function serve(host: NetworkHost, httpsPort: number, port: number): Promise<() => void> {
  const [command, ...leading] = host.tailscale
  const child: ChildProcess = spawn(command, [...leading, 'serve', `--https=${httpsPort}`, `http://127.0.0.1:${port}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let ready = false
  let closing = false
  let errors = ''
  child.stderr?.setEncoding('utf8').on('data', (text: string) => { errors += text })
  await new Promise<void>((resolve, reject) => {
    child.stdout?.setEncoding('utf8').on('data', (text: string) => {
      if (ready) return
      if (text.includes(SERVE_READY)) {
        ready = true
        resolve()
      } else if (text.trim() !== '') {
        // Without HTTPS on the tailnet, Tailscale prints a link that turns it on and waits.
        host.print(text.trim())
      }
    })
    child.once('error', reject)
    child.once('close', () => {
      const reason = errors.trim() || 'no reason given'
      if (!ready) {
        reject(new NetworkAccessError(`--tailscale could not start "tailscale serve" on port ${httpsPort}: ${reason}\n`
          + 'If another service uses that port, choose one with --tailscale=<port>, for example --tailscale=8443.'))
      } else if (!closing) {
        host.print(`Tailscale access ended: ${reason}. Restart Seeker ADE to open it again.`)
      }
    })
  })
  return () => {
    closing = true
    child.kill()
  }
}

/**
 * Open the addresses that `--lan[=<address>]` and `--tailscale[=<port>]` ask for.
 * @param argv - launcher arguments for `dsh web`, which may contain the network flags.
 * @param host - machine facts and programs; tests replace them.
 * @returns the remaining arguments with the ones that trust and advertise the open addresses, and a function that closes them.
 * @throws NetworkAccessError when an address cannot be opened; nothing stays open then.
 */
export async function openNetworkAccess(argv: readonly string[], host: NetworkHost = thisHost): Promise<NetworkAccess> {
  let lan: string | undefined
  let tailscalePort: number | undefined
  const rest: string[] = []
  for (const argument of argv) {
    if (argument === '--lan') lan = ''
    else if (argument.startsWith('--lan=')) lan = argument.slice('--lan='.length)
    else if (argument === '--tailscale') tailscalePort = 443
    else if (argument.startsWith('--tailscale=')) tailscalePort = parsePort(argument.slice('--tailscale='.length), '--tailscale')
    else rest.push(argument)
  }
  if (lan === undefined && tailscalePort === undefined) return { args: rest, close: () => {} }
  const conflict = ADDRESS_FLAGS.find(flag => rest.some(argument => argument === flag || argument.startsWith(`${flag}=`)))
  if (conflict !== undefined) throw new NetworkAccessError(`${conflict} cannot be combined with --lan or --tailscale, which choose the address`)

  const port = serverPort(rest)
  await requireFreePort(port)
  const closers: (() => void)[] = []
  const close = (): void => { for (const closer of closers.splice(0)) closer() }
  const trusted: string[] = []
  let publicUrl = ''
  try {
    if (lan !== undefined) {
      const address = await lanAddress(host, lan)
      closers.push(await host.forward(address, port))
      trusted.push(`${address}:${port}`)
      publicUrl = `http://${address}:${port}/`
      host.print(`Local network: ${publicUrl}`)
      host.print('  This address uses HTTP, so others on the network could read the sign-in and your work. Use a network you trust.')
    }
    if (tailscalePort !== undefined) {
      const name = await tailnetName(host.tailscale)
      const authority = tailscalePort === 443 ? name : `${name}:${tailscalePort}`
      closers.push(await serve(host, tailscalePort, port))
      trusted.push(authority)
      const url = `https://${authority}/`
      host.print(`Tailscale: ${url}`)
      if (publicUrl === '') publicUrl = url
      // An HTTPS public URL marks every pairing cookie Secure, which browsers drop on the HTTP local address.
      else host.print('  The QR code uses the local network address. On a Tailscale device, open the Tailscale address and request to pair.')
    }
  } catch (error) {
    close()
    throw error
  }
  host.print('  A signed-in device can run commands as you. Add and remove devices under Settings > Remote connection.')
  return { args: [...trusted.flatMap(authority => ['--trusted-host', authority]), '--public-url', publicUrl, ...rest], close }
}
