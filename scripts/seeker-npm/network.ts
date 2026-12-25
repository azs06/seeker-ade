/**
 * Network access for the Seeker ADE launchers: `--lan` and `--tailscale`.
 *
 * The Web server stays on `127.0.0.1`. Both options open an address that leads
 * to it ([addresses](../../packages/experimental/network-access/src/addresses.ts))
 * and add the `dsh web` arguments that trust and advertise it; sign-in stays
 * with the Web server. Settings shows them as on through the environment
 * variable `SEEKER_NETWORK_ACCESS`. `pack-seeker.ts` writes this module as
 * `network.mjs`, so it uses only erasable types.
 */
import { createServer } from 'node:net'
import {
  forward, lanAddress, NetworkAccessError, serveTailnet, thisHost, type NetworkHost, type OpenAddress,
} from '../../packages/experimental/network-access/src/addresses.ts'

export { NetworkAccessError }

/** Port of `dsh web` when the arguments name none. */
const DEFAULT_PORT = 3080
/** Arguments of `dsh web` that choose an address themselves. */
const ADDRESS_FLAGS = ['--host', '--public-url', '--tls-cert', '--tls-key']
/** Arguments that make `dsh web` print its usage and exit without listening. */
const HELP_FLAGS = ['--help', '-h']

/** Machine facts and effects of the launcher, replaceable in tests. */
export interface LauncherHost extends NetworkHost {
  /** Forward an address to the same port on 127.0.0.1. */
  forward(address: string, port: number): Promise<OpenAddress>
  /** Print one line for the person. */
  print(line: string): void
}

/** Open addresses and what makes the Web server accept them. */
export interface NetworkAccess {
  /** Arguments for `dsh web`, without the network flags. */
  args: string[]
  /** Environment for `dsh web`: the open URLs by option, as JSON. */
  env: { SEEKER_NETWORK_ACCESS: string }
  /** Close the open addresses. */
  close(): Promise<void>
}

const launcherHost: LauncherHost = { ...thisHost, forward, print: (line) => { console.log(line) } }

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
 * Open the addresses that `--lan[=<address>]` and `--tailscale[=<port>]` ask for.
 * With `--help` or `-h` it opens none, because `dsh web` only prints its usage.
 * @param argv - launcher arguments for `dsh web`, which may contain the network flags.
 * @param host - machine facts and programs; tests replace them.
 * @returns the arguments and environment that trust, advertise, and report the open addresses, and a function that closes them.
 * @throws NetworkAccessError when an address cannot be opened; nothing stays open then.
 */
export async function openNetworkAccess(argv: readonly string[], host: LauncherHost = launcherHost): Promise<NetworkAccess> {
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
  if ((lan === undefined && tailscalePort === undefined) || rest.some(argument => HELP_FLAGS.includes(argument))) {
    // An explicit empty value replaces one inherited from another Seeker ADE.
    return { args: rest, env: { SEEKER_NETWORK_ACCESS: '{}' }, close: () => Promise.resolve() }
  }
  const conflict = ADDRESS_FLAGS.find(flag => rest.some(argument => argument === flag || argument.startsWith(`${flag}=`)))
  if (conflict !== undefined) throw new NetworkAccessError(`${conflict} cannot be combined with --lan or --tailscale, which choose the address`)

  const port = serverPort(rest)
  await requireFreePort(port)
  const open: { lan?: OpenAddress; tailscale?: OpenAddress } = {}
  let closing = false
  const close = async (): Promise<void> => {
    closing = true
    await Promise.all(Object.values(open).map(address => address.close()))
  }
  try {
    if (lan !== undefined) {
      open.lan = await host.forward(await lanAddress(host, lan), port)
      host.print(`Local network: ${open.lan.url}`)
      host.print('  This address uses HTTP, so others on the network could read the sign-in and your work. Use a network you trust.')
    }
    if (tailscalePort !== undefined) {
      open.tailscale = await serveTailnet(host, tailscalePort, port, {
        signal: new AbortController().signal, notice: (text) => { host.print(text) },
      })
      void open.tailscale.ended.then((reason) => {
        if (!closing) host.print(`Tailscale access ended: ${reason}. Restart Seeker ADE to open it again.`)
      })
      host.print(`Tailscale: ${open.tailscale.url}`)
      if (open.lan !== undefined) {
        host.print('  The QR code uses the local network address. On a Tailscale device, open the Tailscale address and request to pair.')
      }
    }
  } catch (error) {
    await close()
    throw error
  }
  host.print('  A signed-in device can run commands as you. Add and remove devices under Settings > Remote connection.')
  const urls = Object.entries(open).map(([route, address]) => [route, address.url] as const)
  // An HTTPS public URL marks every pairing cookie Secure, which browsers drop on the HTTP local address, so the local one comes first.
  const [first] = urls
  return {
    args: [...urls.flatMap(([, url]) => ['--trusted-host', new URL(url).host]), '--public-url', first?.[1] ?? '', ...rest],
    env: { SEEKER_NETWORK_ACCESS: JSON.stringify(Object.fromEntries(urls)) },
    close,
  }
}
