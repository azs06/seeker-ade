/** Remote values describing the addresses this Host opens to other devices. */
import type {} from '@deepseek-ai/dsh-typert-protocol'

/** A way other devices reach the Web server. */
export type NetworkRoute = 'lan' | 'tailscale'

/**
 * Why an address is not open: no single private address to use, a refused
 * listener, no Tailscale program, Tailscale not connected, no tailnet name, a
 * refused `tailscale serve`, or an address that closed by itself.
 */
export type NetworkFailureCode = 'address' | 'listen' | 'missing' | 'stopped' | 'name' | 'serve' | 'ended'

/** One route as Settings shows it. */
export type NetworkRouteView =
  | { readonly state: 'off' }
  /** `enableUrl` is the page Tailscale asks the user to open before it can continue. */
  | { readonly state: 'opening'; readonly enableUrl?: string }
  | { readonly state: 'open'; readonly url: string }
  /** Opened by a launcher option for this run, so it cannot be changed here. */
  | { readonly state: 'launched'; readonly url: string }
  /** `detail` is the message of the operating system or of Tailscale. */
  | { readonly state: 'failed'; readonly code: NetworkFailureCode; readonly detail: string }

/** Current addresses of the Host. */
export interface NetworkAccessView {
  /** False when the Web server was started with its own address, which this plugin does not extend. */
  readonly available: boolean
  /** Root URL that QR codes and login links use now. */
  readonly advertisedUrl: string
  readonly routes: Readonly<Record<NetworkRoute, NetworkRouteView>>
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Only the owner may open the Host to other devices. */
    'network-access/owner-required': Record<string, never>
    /** The startup options of this Host decide the address. */
    'network-access/fixed': Record<string, never>
  }
}
