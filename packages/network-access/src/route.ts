/** Lifetime of one address: opened, watched, and closed one attempt at a time. */
import { NetworkAccessError, type OpenAddress } from './addresses.ts'
import type { NetworkRouteView } from './types.ts'

/** Facts one attempt passes to the function that opens the address. */
export interface OpenOptions {
  /** Ends the attempt, including one waiting for the user. */
  readonly signal: AbortSignal
  /** Receives what the opening program asks the user to do. */
  readonly notice: (text: string) => void
}

const OFF: NetworkRouteView = { state: 'off' }

/** One address the user can open and close. Attempts run in order, so an address is closed before the next one opens. */
export class RouteControl {
  /** Current state; replaced, never mutated. */
  view: NetworkRouteView = OFF
  private lifetime: AbortController | undefined
  private work: Promise<void> = Promise.resolve()

  /**
   * @param open - opens the address, throwing NetworkAccessError when it cannot.
   * @param changed - called after every change of `view`.
   */
  constructor(private readonly open: (options: OpenOptions) => Promise<OpenAddress>, private readonly changed: () => void) {}

  /** Open the address; does nothing while it is opening or open. */
  start(): void {
    if (this.view.state === 'opening' || this.view.state === 'open') return
    const lifetime = new AbortController()
    this.lifetime = lifetime
    this.show({ state: 'opening' })
    this.work = this.work.then(() => this.run(lifetime.signal))
  }

  /**
   * Stop using the address.
   * @returns a promise that resolves once the address and its connections are closed.
   */
  stop(): Promise<void> {
    this.lifetime?.abort()
    this.lifetime = undefined
    this.show(OFF)
    return this.work
  }

  private show(view: NetworkRouteView): void {
    this.view = view
    this.changed()
  }

  /** Hold one address from opening until it is stopped or closes by itself. */
  private async run(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return
    const show = (view: NetworkRouteView): void => { if (!signal.aborted) this.show(view) }
    const stopped = new Promise<undefined>((resolve) => {
      signal.addEventListener('abort', () => { resolve(undefined) }, { once: true })
    })
    try {
      const address = await this.open({
        signal,
        notice: (text) => {
          const enableUrl = /https:\/\/\S+/u.exec(text)?.[0]
          if (enableUrl !== undefined) show({ state: 'opening', enableUrl })
        },
      })
      show({ state: 'open', url: address.url })
      const reason = await Promise.race([address.ended, stopped])
      await address.close()
      if (reason !== undefined) show({ state: 'failed', code: 'ended', detail: reason })
    } catch (error) {
      const known = error instanceof NetworkAccessError ? error : undefined
      show({ state: 'failed', code: known?.code ?? 'serve', detail: known?.detail ?? String(error) })
    }
  }
}
