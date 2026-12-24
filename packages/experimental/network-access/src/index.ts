/**
 * Opens the Web server to other devices while it runs: one private address of
 * the local network, and the tailnet through `tailscale serve`. The Web server
 * keeps listening on `127.0.0.1`. The service admits requests for the
 * addresses it opened, supplies the URL that Remote connection advertises, and
 * remembers which addresses to open at the next start.
 * @module @deepseek-ai/dsh-network-access
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { WebAdmission, WebAuthPolicy, WebAuthRequest } from '@deepseek-ai/dsh-host-webserver'
import { defineDomain, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-typert-registry'
import type {} from '@deepseek-ai/dsh-web-app'
import { z } from 'zod'
import { lanAddress, serveTailnet } from './addresses.ts'
import { internals } from './internals.ts'
import { RouteControl } from './route.ts'
import type { NetworkAccessView, NetworkRoute, NetworkRouteView } from './types.ts'

export type { NetworkAccessView, NetworkFailureCode, NetworkRoute, NetworkRouteView } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Addresses this Host opens to other devices. */
    networkAccess: NetworkAccess
  }
}

/** Addresses given at startup and choices for the ones opened here. */
export interface Config {
  /** Root URL the Web server was started with; when set without `launched`, no address can be opened. */
  publicUrl?: string
  /** Root URLs a launcher opened for this run, which Settings shows as on and cannot change. */
  launched: Partial<Record<NetworkRoute, string>>
  /** Private IPv4 address for the local network; empty uses the default route's. */
  lanAddress: string
  /** HTTPS port on the tailnet name. */
  tailscalePort: number
}

const ROUTES = ['lan', 'tailscale'] as const

/** Which addresses open at startup. */
const networkAccessDomain = defineDomain({
  name: 'network_access',
  version: 1,
  global: { schema: z.object({ lan: z.boolean(), tailscale: z.boolean() }).strict(), initial: { lan: false, tailscale: false } },
  tables: {},
})

/** Host service behind the `networkAccess` Remote namespace. */
export default class NetworkAccess extends TypertRemoteService {
  static inject = ['connection', 'connection.authentication', 'storageDomain', 'typert', 'webServer']
  static Config: Schema<Partial<Config>, Config> = Schema.object({
    publicUrl: Schema.string().description('Root URL the Web server was started with; when set without `launched`, no address can be opened.'),
    launched: Schema.object({ lan: Schema.string(), tailscale: Schema.string() }).default({})
      .description('Root URLs a launcher opened for this run, which Settings shows as on and cannot change.'),
    lanAddress: Schema.string().default('')
      .description('Private IPv4 address for the local network; empty uses the default route\'s.'),
    tailscalePort: Schema.natural().min(1).max(65_535).default(443).description('HTTPS port on the tailnet name.'),
  })

  private readonly available: boolean
  private readonly routes: Record<NetworkRoute, RouteControl>
  /** Settles at the next change of {@link view}. */
  private changed = Promise.withResolvers<undefined>()
  private readonly domain: Promise<Domain<typeof networkAccessDomain>>
  private view: NetworkAccessView
  private stopping = false

  /**
   * @param ctx - Host services owning the Web server, credentials, and storage.
   * @param config - validated configuration.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'networkAccess')
    const local = new URL(ctx.webServer.getOrigin())
    // Both ways to open an address connect to 127.0.0.1 over HTTP.
    this.available = local.protocol === 'http:' && local.hostname === '127.0.0.1'
      && (config.publicUrl === undefined || ROUTES.some(route => config.launched[route] !== undefined))
    /* v8 ignore next -- URLs omit port 80, which tests cannot bind. */
    const port = Number(local.port || 80)
    const changed = (): void => { this.publish() }
    this.routes = {
      lan: new RouteControl(async () => internals.forward(await lanAddress(internals.host, config.lanAddress), port), changed),
      tailscale: new RouteControl(options => serveTailnet(internals.host, config.tailscalePort, port, options), changed),
    }
    this.view = this.current()
    this.domain = ctx.storageDomain.open(networkAccessDomain)
    // Prepended because Connection refuses hosts outside its startup configuration, and the first decision applies.
    ctx.on('webserver/authorize', (request, policy) => this.authorize(request, policy), { prepend: true })
    ctx.provide('webApp', { getAdvertisedUrl: () => this.view.advertisedUrl })
  }

  protected async [Service.init](): Promise<void> {
    this.ctx.effect(() => async () => {
      this.stopping = true
      // Open streams end, so a browser reopens them on the next instance.
      this.publish()
      await Promise.all(ROUTES.map(route => this.routes[route].stop()))
      await (await this.domain).close()
    }, 'network-access: open addresses')
    const saved = (await this.domain).global.get()
    if (!this.available || this.stopping) return
    // Startup does not wait: an address may stay unavailable until the user acts on it.
    for (const route of ROUTES) {
      if (saved[route] && this.config.launched[route] === undefined) this.routes[route].start()
    }
  }

  /**
   * Stream the open addresses: one view on open, then one after each
   * coalesced change, until the carrier closes the stream or the service stops.
   * @param signal - cancellation owned by the Remote stream carrier.
   * @returns whole-view frames.
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<NetworkAccessView> {
    this.requireOwner()
    const aborted = new Promise((resolve) => { signal.addEventListener('abort', resolve, { once: true }) })
    while (!signal.aborted && !this.stopping) {
      // Read before the view leaves, so a change meanwhile starts another round.
      const changed = this.changed.promise
      yield this.view
      await Promise.race([changed, aborted])
    }
  }

  /**
   * Open or close one address now and at every later start. Opening continues
   * after the call returns; {@link watch} reports its outcome. Opening a failed
   * address tries again.
   * @param route - address to change.
   * @param enabled - whether other devices can use it.
   */
  @Remote
  async set(route: NetworkRoute, enabled: boolean): Promise<void> {
    this.requireOwner()
    if (!this.available || this.config.launched[route] !== undefined) {
      throw new RemoteError('network-access/fixed', 'The startup options of this server decide this address.', {})
    }
    const { global } = await this.domain
    await global.set({ ...global.get(), [route]: enabled })
    if (enabled) this.routes[route].start()
    // The response leaves before the connection that may carry it closes.
    else setImmediate(() => { void this.routes[route].stop() })
  }

  private requireOwner(): void {
    if (this.ctx.invocation?.peer.principal.kind !== 'owner') {
      throw new RemoteError('network-access/owner-required', 'Only an authenticated owner can change network access.', {})
    }
  }

  private publish(): void {
    this.view = this.current()
    this.changed.resolve(undefined)
    this.changed = Promise.withResolvers()
  }

  private current(): NetworkAccessView {
    const { launched, publicUrl } = this.config
    const route = (name: NetworkRoute): NetworkRouteView => {
      const url = launched[name]
      return url === undefined ? this.routes[name].view : { state: 'launched', url }
    }
    const routes = { lan: route('lan'), tailscale: route('tailscale') }
    const url = (view: NetworkRouteView): string | undefined => 'url' in view ? view.url : undefined
    return {
      available: this.available,
      // An HTTPS address marks pairing cookies Secure, which browsers drop on the HTTP local address, so the local one comes first.
      advertisedUrl: url(routes.lan) ?? url(routes.tailscale) ?? publicUrl ?? this.ctx.webServer.getOrigin(),
      routes,
    }
  }

  /**
   * Admit a request for an address opened here. Connection checks the request
   * source as if it had arrived on the loopback address the forwarder uses;
   * credentials are verified against the request as sent, because login cookies
   * belong to its host.
   */
  private authorize(request: WebAuthRequest, policy: WebAuthPolicy): WebAdmission | undefined {
    const openViews = ROUTES.map(route => this.routes[route].view).filter(view => view.state === 'open')
    if (openViews.length === 0) return undefined
    const headers = request.headers instanceof Headers ? Object.fromEntries(request.headers) : request.headers
    const requestHost = String(headers.host).toLowerCase()
    const served = openViews.find(view => new URL(view.url).host === requestHost)
    if (served === undefined) return undefined
    const { origin, ...rest } = headers
    if (origin !== undefined && origin !== new URL(served.url).origin) return { kind: 'deny', status: 403 }
    const local = new URL(this.ctx.webServer.getOrigin())
    const source = this.ctx.bail(this.ctx.webServer, 'webserver/authorize', {
      ...request, headers: { ...rest, host: local.host },
    }, 'anonymous')
    if (source?.kind !== 'allow' || policy === 'anonymous') return source
    const admission = this.ctx.connection.authentication.authenticate({ ...request, url: request.url.href })
    return 'rejection' in admission ? { kind: 'deny', status: admission.rejection } : { kind: 'allow', peer: admission.peer }
  }
}
