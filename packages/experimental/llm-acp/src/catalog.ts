/**
 * What each configured agent offers — models, efforts, image input, and slash
 * commands — learned from one background session and refreshed from live ones.
 * @module @deepseek-ai/dsh-llm-acp/catalog
 */
import type { AvailableCommand } from '@agentclientprotocol/sdk'
import type { AcpConnection } from './connection.ts'
import { AGENT_MODEL } from './card.ts'
import { explicitChoices, type AgentOptions, type ConfiguredChoices, type ModelSettings } from './options.ts'

/** Known offer of one agent. */
export interface AgentOffer {
  readonly options: AgentOptions
  /** Efforts and Ultracode of each model that a session has used, in the order of first use. */
  readonly models: ReadonlyMap<string, ModelSettings>
  /** The agent's own model and effort in its latest new session. */
  readonly configured: ConfiguredChoices
  readonly images: boolean
  readonly commands: readonly AvailableCommand[]
}

/** Background listing choices and dependencies. */
export interface AgentCatalogOptions {
  /** Whether {@link AgentCatalog.discover} may start agents. */
  readonly enabled: boolean
  readonly timeoutMs: number
  readonly commandsMs: number
  /** Open a short-lived remote session on one provider; the catalog disposes it. */
  readonly open: (provider: string, signal: AbortSignal, onChange: () => void) => Promise<AcpConnection>
  /** Report a listing that failed; the route keeps its default entry. */
  readonly onFailure: (provider: string, error: unknown) => void
  /** Called after an agent's models, efforts, or image support changed (or commands when `onCommandsChange` is omitted). */
  readonly onChange: (provider: string) => void
  /** Called when an agent's slash commands changed without affecting selectable models. */
  readonly onCommandsChange?: (provider: string) => void
}

/** The fields selectors show; choices a person made in one session are left out. */
function selectable({ options, models, configured, images }: AgentOffer): string {
  const settings = [...models].map(([model, { effort, ultracode }]) => [model, explicitChoices(effort), ultracode !== undefined])
  return JSON.stringify([explicitChoices(options.model), settings, configured, images])
}

/**
 * Read what one model of an agent accepts. An agent reports this only for the
 * model in use, so a model without a session yet is given the first known efforts.
 * @param offer - the agent's offer, when it is known.
 * @param model - id of the listed model.
 * @returns the model's settings.
 */
export function modelSettings(offer: AgentOffer | undefined, model: string): ModelSettings {
  if (offer === undefined) return {}
  const { models, configured } = offer
  const used = model === AGENT_MODEL ? configured.model : model
  return models.get(used ?? AGENT_MODEL) ?? [...models.values()].find(settings => settings.effort !== undefined) ?? {}
}

/** Offers keyed by provider. */
export class AgentCatalog {
  private readonly offers = new Map<string, AgentOffer>()
  /** Providers whose offer comes from an earlier process and is not confirmed yet. */
  private readonly seeded = new Set<string>()
  private readonly discoveries = new Map<string, { readonly known: Promise<void>; readonly finished: Promise<void> }>()
  private readonly lifetime = new AbortController()

  /** @param options - listing choices and dependencies. */
  constructor(private readonly options: AgentCatalogOptions) {}

  /**
   * Read the latest known offer.
   * @param provider - configured route.
   * @returns the offer, or `undefined` before any session of this agent opened.
   */
  get(provider: string): AgentOffer | undefined {
    return this.offers.get(provider)
  }

  /**
   * Show an offer from an earlier process until a session of this process
   * confirms or replaces it; a failed listing removes it.
   * @param provider - configured route without a known offer.
   * @param offer - stored offer.
   */
  seed(provider: string, offer: AgentOffer): void {
    this.offers.set(provider, offer)
    this.seeded.add(provider)
  }

  /**
   * Remember what one open session offers.
   * @param provider - the session's route.
   * @param connection - open remote session.
   */
  learn(provider: string, connection: AcpConnection): void {
    const previous = this.offers.get(provider)
    const commands = connection.commands.length > 0 ? connection.commands : previous?.commands ?? []
    const configured = connection.configured ?? previous?.configured ?? {}
    const { options } = connection
    const { effort, ultracode } = options
    const settings = { ...effort === undefined ? {} : { effort }, ...ultracode === undefined ? {} : { ultracode } }
    const models = new Map(previous?.models).set(options.model?.current ?? AGENT_MODEL, settings)
    const offer: AgentOffer = { options, models, configured, images: connection.images, commands }
    this.offers.set(provider, offer)
    this.seeded.delete(provider)
    const modelsChanged = previous === undefined || selectable(previous) !== selectable(offer)
    const commandsChanged = previous === undefined || JSON.stringify(previous.commands) !== JSON.stringify(commands)
    if (modelsChanged) this.options.onChange(provider)
    if (commandsChanged) {
      if (this.options.onCommandsChange !== undefined) this.options.onCommandsChange(provider)
      else if (!modelsChanged) this.options.onChange(provider)
    }
  }

  /**
   * List one agent's offer in the background, once per process unless a
   * session already supplied it. A seeded offer is listed again.
   * @param provider - configured route.
   * @returns resolves once the models are known or the listing failed; never rejects.
   */
  discover(provider: string): Promise<void> {
    const learned = this.offers.has(provider) && !this.seeded.has(provider)
    if (!this.options.enabled || learned || this.lifetime.signal.aborted) return Promise.resolve()
    const running = this.discoveries.get(provider)
    if (running !== undefined) return running.known
    const known = Promise.withResolvers<void>()
    const finished = this.list(provider, known.resolve).catch((error: unknown) => {
      if (this.lifetime.signal.aborted) return
      this.options.onFailure(provider, error)
      if (!this.seeded.delete(provider)) return
      this.offers.delete(provider)
      this.options.onChange(provider)
    }).finally(known.resolve)
    this.discoveries.set(provider, { known: known.promise, finished })
    return known.promise
  }

  private async list(provider: string, known: () => void): Promise<void> {
    const changed = Promise.withResolvers<void>()
    const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(this.options.timeoutMs)])
    const connection = await this.options.open(provider, signal, () => { changed.resolve() })
    let timer: NodeJS.Timeout | undefined
    try {
      this.learn(provider, connection)
      known()
      if (connection.commands.length > 0) return
      await Promise.race([changed.promise, new Promise<void>((resolve) => {
        timer = setTimeout(resolve, this.options.commandsMs)
        this.lifetime.signal.addEventListener('abort', () => { resolve() }, { once: true })
      })])
      this.learn(provider, connection)
    } finally {
      clearTimeout(timer)
      await connection.dispose()
    }
  }

  /**
   * Stop background listings.
   * @returns resolves once their agent processes have exited.
   */
  async dispose(): Promise<void> {
    this.lifetime.abort()
    await Promise.all([...this.discoveries.values()].map(discovery => discovery.finished))
  }
}
