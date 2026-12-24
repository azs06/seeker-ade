/**
 * LLM adapter serving every configured ACP agent route: one remote session per
 * Harness Session and route, one remote turn at a time per Session.
 * @module @deepseek-ai/dsh-llm-acp/adapter
 */
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ContentBlock as AcpContentBlock, McpServer, RequestPermissionRequest, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LlmAdapter, LlmError, offloadedImageText, resolveRetryPolicy, textOnlyImageText } from '@deepseek-ai/dsh-llm'
import type {
  GenerateOptions, ImageBlock, LlmModelBadge, LlmModelInfo, LlmProviderInfo, LlmReasoningEffortInfo, LlmResolvedModelInfo,
  PreparedAdapterCall, ReasoningEffortId, RequestMessage, ResolvedRetryPolicy, StreamChunk, ToolCallId,
} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-working-directory'
import type { RemotePlan, RemoteToolCall } from './activity.ts'
import { AGENT_MODEL, AGENT_TOOL, field } from './card.ts'
import { AgentCatalog, modelSettings, type AgentOffer } from './catalog.ts'
import { AcpConnection, type AcpConnectionSpec } from './connection.ts'
import type { AgentRoute, Config } from './index.ts'
import { configuredModelName, effortChoices, explicitChoices, ULTRACODE_OFF, ULTRACODE_ON, withUltracode, type AgentChoice } from './options.ts'
import { describeRoster, type RosterAgent, type Teammate } from './roster.ts'
import { planPrompt, toAcpPrompt, transcriptOf } from './translate.ts'
import { AgentTeam } from './team.ts'
import { teamCall } from './team-call.ts'
import { TeamServer } from './team-server.ts'
import { assertIdle, RemoteTurn } from './turn.ts'
import { readEffort } from './ultracode.ts'

/**
 * A failed agent turn is never re-sent: the agent may already have acted on
 * the prompt, so a retry could repeat its side effects.
 */
const NO_RETRY: ResolvedRetryPolicy = resolveRetryPolicy({ mode: 'normal', maxRetries: 0 }, 'llm-acp')

/** Pick the agent's option of `kind`, or answer cancelled when it offers none. */
function selectOption(request: RequestPermissionRequest, kinds: readonly string[]): RequestPermissionResponse {
  const option = kinds.map(kind => request.options.find(candidate => candidate.kind === kind)).find(match => match !== undefined)
  return option === undefined
    ? { outcome: { outcome: 'cancelled' } }
    : { outcome: { outcome: 'selected', optionId: option.optionId } }
}

/** Convert one effort to the catalog's form. */
function brandEffort({ id, name, description }: AgentChoice): LlmReasoningEffortInfo {
  return { id: brandString<ReasoningEffortId>(id), name, ...description === undefined ? {} : { description } }
}

/** Marks the entry that keeps the agent's own model. */
const OWN_MODEL: LlmModelBadge = {
  text: { en: 'Default', zh: '默认', ja: 'デフォルト', es: 'Predeterminado', fr: 'Par défaut', de: 'Standard', ru: 'По умолчанию', pt: 'Padrão' },
  tone: 'neutral',
}
const ALLOW = ['allow_once', 'allow_always']
const REJECT = ['reject_once', 'reject_always']
/** Kinds of remote tool calls that a teammate without edit permission may not run. */
const FILE_CHANGES: ReadonlySet<RequestPermissionRequest['toolCall']['kind']> = new Set(['edit', 'delete', 'move'] as const)

/** Facts stored with each reply so a later process can restore the remote session. */
interface ReplayFacts {
  readonly remoteSession: string
  /** Harness Session that owns the remote session; a fork must not continue it. */
  readonly session: string
  readonly cwd: string
}

/** Read the replay facts of the route's latest reply. */
function replayFacts(messages: readonly RequestMessage[], provider: string): ReplayFacts | undefined {
  const reply = messages.findLast(message => message.role === 'assistant' && message.source.provider === provider
    && message.source.replayState !== undefined)
  const envelope = reply?.role === 'assistant' ? reply.source.replayState : undefined
  const facts = field(envelope, 'response')
  const [remoteSession, session, cwd] = [field(facts, 'remoteSession'), field(facts, 'session'), field(facts, 'cwd')]
  return typeof remoteSession === 'string' && typeof session === 'string' && typeof cwd === 'string'
    ? { remoteSession, session, cwd }
    : undefined
}

/** Live remote sessions keyed by provider and harness Session id. */
type ConnectionKey = `${string}\u0000${string}`

/** One remote session of a harness Session. */
interface Remote {
  readonly cwd: string
  readonly connection: Promise<AcpConnection>
  /** Whether the remote session holds the conversation up to its last reply. */
  remembers: boolean
}

/** Max age of persisted ACP catalog entries before background discovery refreshes them. */
const CATALOG_CACHE_TTL_MS = 24 * 60 * 60 * 1000
const CATALOG_CACHE_VERSION = 1

interface CachedOfferEntry {
  readonly signature: string
  readonly updatedAt: number
  readonly options: AgentOffer['options']
  readonly models: readonly [string, AgentOffer['models'] extends ReadonlyMap<string, infer V> ? V : never][]
  readonly configured: AgentOffer['configured']
  readonly images: boolean
  readonly commands: AgentOffer['commands']
}

interface CatalogCacheFile {
  readonly version: number
  readonly entries: Record<string, CachedOfferEntry>
}

function routeSignature(route: AgentRoute): string {
  return JSON.stringify([route.command, route.args])
}

function readCatalogCachePath(ctx: Context): string | undefined {
  const profile = ctx.get('profileContext' as never) as { readonly home?: unknown } | undefined
  return typeof profile?.home === 'string' && profile.home !== '' ? join(profile.home, 'cache', 'llm-acp-catalog.json') : undefined
}

/** Adapter serving every configured agent route. */
export class AcpAgentAdapter extends LlmAdapter {
  private readonly routes: ReadonlyMap<string, AgentRoute>
  private readonly remotes = new Map<ConnectionKey, Remote>()
  /** The latest remote turn of each harness Session. */
  private readonly turns = new Map<string, { readonly provider: string; readonly turn: RemoteTurn }>()
  /** Agent mode each harness Session chose, by route. */
  private readonly modes = new Map<ConnectionKey, string>()
  /** Teammates of each harness Session, kept while its agent lives. */
  private readonly teams = new Map<ConnectionKey, AgentTeam>()
  private readonly teamServer = new TeamServer()
  private readonly offerListeners = new Set<(provider: string) => void>()
  private readonly pendingDisposals = new Set<Promise<void>>()
  private readonly catalogCachePath: string | undefined
  private catalogPersistQueue: Promise<void> = Promise.resolve()
  private readonly catalog: AgentCatalog
  /** Called when a route's models or efforts change. */
  onCatalogChange: (() => void) | undefined

  /**
   * @param ctx - plugin context; Session services are looked up per request.
   * @param config - validated settings.
   */
  constructor(private readonly ctx: Context, private readonly config: Config) {
    super()
    this.routes = new Map(config.agents.map(route => [route.provider, route]))
    this.catalogCachePath = config.discoverModels ? readCatalogCachePath(ctx) : undefined
    this.catalog = new AgentCatalog({
      enabled: config.discoverModels,
      timeoutMs: config.discoveryTimeoutMs,
      commandsMs: config.discoveryCommandsMs,
      open: (provider, signal, onChange) => AcpConnection.open({
        ...this.launch(this.route(provider)),
        // A neutral directory: the listing belongs to no project.
        cwd: tmpdir(),
        /* v8 ignore next -- a listing sends no prompt, and requests outside a prompt never reach this answer */
        answerPermission: () => Promise.resolve({ outcome: { outcome: 'cancelled' } }),
        onChange,
      }, signal),
      onFailure: (provider, error) => {
        this.ctx.logger.info('llm-acp: %s did not list its models, so only its default model is offered: %o', this.route(provider).name, error)
      },
      onChange: (provider) => {
        this.persistCatalog()
        this.onCatalogChange?.()
        for (const listener of this.offerListeners) listener(provider)
      },
      onCommandsChange: (provider) => {
        this.persistCatalog()
        for (const listener of this.offerListeners) listener(provider)
      },
    })
    this.hydrateCatalog()
  }

  private hydrateCatalog(): void {
    if (this.catalogCachePath === undefined) return
    let parsed: CatalogCacheFile | undefined
    try {
      parsed = JSON.parse(readFileSync(this.catalogCachePath, 'utf8')) as CatalogCacheFile
    } catch (_missingOrCorruptCache) {
      // Missing or invalid cache falls back to normal discovery.
      return
    }
    if (parsed?.version !== CATALOG_CACHE_VERSION || typeof parsed.entries !== 'object' || parsed.entries === null) return
    const now = Date.now()
    for (const [provider, route] of this.routes) {
      const entry = parsed.entries[provider]
      if (entry === undefined || entry.signature !== routeSignature(route)) continue
      if (typeof entry.updatedAt !== 'number' || now - entry.updatedAt > CATALOG_CACHE_TTL_MS) continue
      if (!Array.isArray(entry.models) || !Array.isArray(entry.commands)) continue
      this.catalog.seed(provider, {
        options: entry.options,
        models: new Map(entry.models),
        configured: entry.configured,
        images: entry.images,
        commands: entry.commands,
      })
    }
  }

  private persistCatalog(): void {
    const cachePath = this.catalogCachePath
    if (cachePath === undefined) return
    const entries: Record<string, CachedOfferEntry> = {}
    const now = Date.now()
    for (const [provider, route] of this.routes) {
      const offer = this.catalog.get(provider)
      if (offer === undefined) continue
      entries[provider] = {
        signature: routeSignature(route),
        updatedAt: now,
        options: offer.options,
        models: [...offer.models],
        configured: offer.configured,
        images: offer.images,
        commands: offer.commands,
      }
    }
    const payload = JSON.stringify({ version: CATALOG_CACHE_VERSION, entries })
    const writeCache = async (): Promise<void> => {
      await mkdir(dirname(cachePath), { recursive: true })
      await writeFile(cachePath, payload, 'utf8')
    }
    this.catalogPersistQueue = this.catalogPersistQueue.then(async () => {
      try {
        await writeCache()
      } catch (_cacheWriteFailed) {
        // Cache persistence is best-effort and never blocks model discovery.
      }
    })
  }

  private trackDisposal(task: Promise<void>): void {
    this.pendingDisposals.add(task)
    void task.finally(() => { this.pendingDisposals.delete(task) })
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: this.route(provider).name }
  }

  override providerRetryPolicy(_provider: string): ResolvedRetryPolicy {
    return NO_RETRY
  }

  /**
   * List the agent's default entry and the models known so far. The first call
   * starts the background listing, which announces its result through the catalog change.
   */
  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    void this.catalog.discover(provider)
    const models = explicitChoices(this.catalog.get(provider)?.options.model).map(choice => ({
      ...this.modelInfo(provider),
      id: choice.id,
      name: choice.name,
      ...choice.description === undefined ? {} : { description: choice.description },
    }))
    const own = this.modelInfo(provider)
    // The badge tells the entry apart from the listed model of the same name.
    return Promise.resolve([this.ownModelName(provider) === undefined ? own : { ...own, badge: OWN_MODEL }, ...models])
  }

  override async resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
    const known = explicitChoices(this.catalog.get(provider)?.options.model)
    if (model !== AGENT_MODEL && !known.some(choice => choice.id === model)) await this.settleCatalog(provider, signal)
    const offer = this.catalog.get(provider)
    const choice = explicitChoices(offer?.options.model).find(item => item.id === model)
    if (model !== AGENT_MODEL && choice === undefined && (offer !== undefined || !this.config.discoverModels)) {
      throw new LlmError(`${this.route(provider).name} does not offer model "${model}"`, 'INVALID_REQUEST')
    }
    const efforts = effortChoices(modelSettings(offer, model)).map(brandEffort)
    // Another model may start with another effort, which the agent reports only once that model is in use.
    const own = model === AGENT_MODEL ? efforts.find(effort => effort.id === offer?.configured.effort) : undefined
    const reasoning = { efforts, ...own === undefined ? {} : { defaultEffort: own.id } }
    const info = this.modelInfo(provider)
    return {
      ...info,
      id: model,
      name: choice?.name ?? (model === AGENT_MODEL ? info.name : model),
      context: { contextWindow: this.route(provider).contextWindow },
      ...efforts.length === 0 ? {} : { reasoning },
    }
  }

  /**
   * Wait for the agent's efforts, so a stored effort is checked against the real list.
   * Any effort the agent offers for some model passes here, with or without Ultracode: the
   * agent reports what this model accepts only once it is in use, and the turn then leaves out the rest.
   */
  override async prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<PreparedAdapterCall> {
    await this.settleCatalog(provider, signal)
    const call = await super.prepareCall(provider, model, signal)
    const known = [...this.catalog.get(provider)?.models.values() ?? []].flatMap(settings => explicitChoices(settings.effort))
    if (known.length === 0) return call
    const efforts = withUltracode([...new Map(known.map(effort => [effort.id, effort])).values()]).map(brandEffort)
    return { ...call, model: { ...call.model, reasoning: { ...call.model.reasoning, efforts } } }
  }

  override async * stream(options: GenerateOptions<string>): AsyncIterable<StreamChunk> {
    const route = this.route(options.provider)
    const signal = options.signal ?? new AbortController().signal
    if (options.purpose !== undefined || options.sessionId === undefined) {
      throw new LlmError(`${route.name} answers only Session conversation turns`, 'INVALID_REQUEST')
    }
    const agent = this.ctx.get('agents')?.get(options.sessionId)
    if (agent === undefined) throw new LlmError(`${route.name} needs a live agent for this Session`, 'INVALID_REQUEST')

    const turn = await this.turnFor(route, agent, options, signal)
    try {
      yield* turn.step(signal)
    } catch (error: unknown) {
      await this.dropFailed(route.provider, agent.id)
      throw error
    }
  }

  /** Continue the Session's open remote turn, or start one for the pending input. */
  private async turnFor(route: AgentRoute, agent: Agent, options: GenerateOptions<string>, signal: AbortSignal): Promise<RemoteTurn> {
    const active = this.turns.get(agent.id)
    assertIdle(active?.turn)
    if (active !== undefined && active.turn.open && active.provider === route.provider) {
      const connection = await this.remotes.get(this.keyOf(route.provider, agent.id))?.connection
      const { input } = planPrompt(options.messages, { provider: route.provider, remembers: true })
      const prompt = await toAcpPrompt(input, this.imageReader(connection?.images === true, signal))
      if (prompt.length > 0) active.turn.followUp(prompt)
      return active.turn
    }
    if (active !== undefined) {
      active.turn.cancel()
      await active.turn.done()
      await this.dropFailed(active.provider, agent.id)
    }

    const remote = await this.remoteFor(route, agent, options.messages, signal)
    const connection = await remote.connection
    const { missed, input } = planPrompt(options.messages, { provider: route.provider, remembers: remote.remembers })
    const prompt = await toAcpPrompt(input, this.imageReader(connection.images, signal))
    if (prompt.length === 0) throw new LlmError(`${route.name} received no user input to answer`, 'INVALID_REQUEST')
    const transcript = transcriptOf(missed)
    if (transcript !== undefined) prompt.unshift({ type: 'text', text: transcript })
    await this.applyChoices(route, agent.id, connection, options)
    signal.throwIfAborted()
    remote.remembers = true
    const replay: ReplayFacts = { remoteSession: connection.sessionId, session: agent.id, cwd: remote.cwd }
    const turn = new RemoteTurn(connection, prompt, {
      cards: options.tools?.some(tool => tool.name === AGENT_TOOL) === true,
      announceDelayMs: this.config.toolAnnounceDelayMs,
      maxOutputChars: this.config.maxToolOutputChars,
      replay,
      onEnd: () => { this.teams.get(this.keyOf(route.provider, agent.id))?.stop() },
    })
    this.turns.set(agent.id, { provider: route.provider, turn })
    return turn
  }

  /** Apply the Session's model, then the effort, Ultracode, and mode that model accepts. */
  private async applyChoices(
    route: AgentRoute, sessionId: string, connection: AcpConnection, options: GenerateOptions<string>,
  ): Promise<void> {
    const own = options.model === AGENT_MODEL
    const configured = this.catalog.get(route.provider)?.configured
    const { effort, ultracode } = readEffort(options.reasoningEffort)
    // A restored session still has the person's earlier choices, so the agent's own ones are named explicitly.
    const restore = connection.resumed ? configured : undefined
    if (!await connection.select('model', own ? restore?.model : options.model) && !own) {
      throw new LlmError(`${route.name} does not offer model "${options.model}"`, 'INVALID_REQUEST')
    }
    // The agent's own effort may differ in this directory, so a new session keeps it.
    const keeps = own && !connection.resumed && effort === configured?.effort
    if (!await connection.select('effort', keeps ? undefined : effort ?? restore?.effort)) {
      this.ctx.logger.warn('llm-acp: %s keeps its own effort because model %s does not accept %s', route.name, options.model, effort)
    }
    // Ultracode uses more tokens, so it runs only by the person's choice here, whatever the agent's own settings say.
    if (!await connection.select('ultracode', ultracode ? ULTRACODE_ON : ULTRACODE_OFF) && ultracode) {
      this.ctx.logger.warn('llm-acp: %s runs model %s without Ultracode, which the model does not offer', route.name, options.model)
    }
    const mode = this.modes.get(this.keyOf(route.provider, sessionId))
    if (mode !== undefined && !await connection.select('mode', mode)) {
      throw new LlmError(`${route.name} does not offer mode "${mode}"`, 'INVALID_REQUEST')
    }
  }

  /** Reuse the Session's remote session, replacing it after the working directory changed. */
  private async remoteFor(route: AgentRoute, agent: Agent, messages: readonly RequestMessage[], signal: AbortSignal): Promise<Remote> {
    const workingDirectory = this.ctx.get('workingDirectory')
    if (workingDirectory === undefined) {
      throw new LlmError(`${route.name} needs dsh-working-directory to choose its directory`, 'INVALID_CONFIG')
    }
    const cwd = workingDirectory.get(agent.session)
    const key = this.keyOf(route.provider, agent.id)
    const existing = this.remotes.get(key)
    if (existing !== undefined) {
      if (existing.cwd === cwd) return existing
      this.remotes.delete(key)
      // Detach disposal of the previous cwd's process so the new cwd opens without waiting on EOF grace.
      this.trackDisposal(this.release([existing]))
    }
    const stored = replayFacts(messages, route.provider)
    const resume = stored?.session === agent.id && stored.cwd === cwd ? stored.remoteSession : undefined
    // A teammate works in the directory it started in, so a moved Session starts new ones.
    this.trackDisposal(this.closeTeam(key))
    const toolServer = await this.teamTools(route, agent, cwd)
    signal.throwIfAborted()
    const connection = AcpConnection.open({
      ...this.launch(route),
      cwd,
      ...toolServer === undefined ? {} : { toolServer },
      ...resume === undefined ? {} : { resume },
      answerPermission: (request, promptSignal) => this.answerPermission(route, agent, request, promptSignal),
      onChange: (changed) => { this.catalog.learn(route.provider, changed) },
    }, signal)
    const remote: Remote = { cwd, connection, remembers: false }
    this.remotes.set(key, remote)
    try {
      const opened = await connection
      remote.remembers = opened.resumed
      this.catalog.learn(route.provider, opened)
    } catch (error: unknown) {
      if (this.remotes.get(key) === remote) this.remotes.delete(key)
      throw error
    }
    return remote
  }

  /** Offer the Session's agent the team tools. */
  private async teamTools(route: AgentRoute, agent: Agent, cwd: string): Promise<McpServer | undefined> {
    if (!this.config.teamwork) return undefined
    const snapshotOf = ({ provider, name }: AgentRoute): RosterAgent => {
      const offer = this.catalog.get(provider)
      const models = offer?.options.model
      const current = offer?.configured.model ?? models?.current
      return { provider, name, ...models === undefined || current === undefined ? {} : { models: { ...models, current } } }
    }
    const known = async (item: AgentRoute, signal: AbortSignal): Promise<RosterAgent> => {
      // An unfinished listing leaves the agent reachable by its own name.
      await Promise.allSettled([this.settleCatalog(item.provider, signal)])
      return snapshotOf(item)
    }
    const snapshotRoster = (): RosterAgent[] => [...this.routes.values()].map(snapshotOf)
    const roster = (signal: AbortSignal): Promise<RosterAgent[]> =>
      Promise.all([...this.routes.values()].map(item => known(item, signal)))
    const team = new AgentTeam({
      caller: route.name,
      waitMs: this.config.teamWaitMs,
      maxAnswerChars: this.config.maxToolOutputChars,
      roster,
      snapshotRoster,
      open: (teammate, mayEdit, signal) => this.openTeammate(teammate, mayEdit, agent, cwd, signal),
      note: (label, activity) => { this.turns.get(agent.id)?.turn.note(label, activity) },
    })
    const key = this.keyOf(route.provider, agent.id)
    this.teams.set(key, team)
    return this.teamServer.address(key, {
      list: async (search, signal) =>
        describeRoster(await roster(AbortSignal.any([signal, AbortSignal.timeout(this.config.teamWaitMs)])), search),
      ask: (names, task, mayEdit, signal) => {
        const turn = this.turns.get(agent.id)
        if (turn?.provider !== route.provider || !turn.turn.open) {
          throw new LlmError('Agents can be asked only while the Session is answering the person.', 'INVALID_REQUEST')
        }
        return team.ask(names, task, mayEdit, signal)
      },
      wait: signal => team.wait(signal),
    })
  }

  /** Start a teammate. It gets no team tools, so it cannot ask further agents. */
  private openTeammate(
    teammate: Teammate, mayEdit: () => boolean, agent: Agent, cwd: string, signal: AbortSignal,
  ): Promise<AcpConnection> {
    const route = this.route(teammate.provider)
    return AcpConnection.open({
      ...this.launch(route),
      cwd,
      answerPermission: (request, promptSignal) => {
        if (FILE_CHANGES.has(request.toolCall.kind) && !mayEdit()) return Promise.resolve(selectOption(request, REJECT))
        return this.decide(route, agent, request, promptSignal, { name: teammate.label })
      },
    }, signal)
  }

  private async closeTeam(key: ConnectionKey): Promise<void> {
    this.teamServer.remove(key)
    const team = this.teams.get(key)
    if (team === undefined) return
    this.teams.delete(key)
    await this.releaseAll(team.release())
  }

  private launch(route: AgentRoute): Omit<AcpConnectionSpec, 'cwd' | 'answerPermission'> {
    return {
      command: route.command,
      args: route.args,
      env: route.env,
      disposeEofGraceMs: this.config.disposeEofGraceMs,
      disposeGraceMs: this.config.disposeGraceMs,
      cancelGraceMs: this.config.cancelGraceMs,
      spawn: spec => this.ctx.subprocess.spawn(spec),
    }
  }

  private imageReader(images: boolean, signal: AbortSignal): (block: ImageBlock) => Promise<AcpContentBlock> {
    return async (block) => {
      const { attachment } = block
      if (block.offloaded === true) return { type: 'text', text: offloadedImageText(attachment) }
      const attachments = this.ctx.get('attachments')
      if (!images || attachments === undefined) return { type: 'text', text: textOnlyImageText(attachment) }
      const target = this.imageRequestTarget('', '', attachment)
      const image = await attachments.readImageRequest(attachment, target, signal)
      return { type: 'image', data: Buffer.from(image.data).toString('base64'), mimeType: image.mediaType }
    }
  }

  /**
   * Report whether a provider is one of this adapter's agents.
   * @param provider - provider id, or `undefined` for a Session without a model.
   * @returns whether the provider is configured here.
   */
  serves(provider: string | undefined): provider is string {
    return provider !== undefined && this.routes.has(provider)
  }

  /**
   * Read what an agent is known to offer.
   * @param provider - configured route.
   * @returns the offer, or `undefined` before the agent was first reached.
   */
  offer(provider: string): AgentOffer | undefined {
    return this.catalog.get(provider)
  }

  /**
   * Follow changes to agents' offers.
   * @param listener - receives the changed route.
   * @returns the disposer.
   */
  onOfferChange(listener: (provider: string) => void): () => void {
    this.offerListeners.add(listener)
    return () => { this.offerListeners.delete(listener) }
  }

  /**
   * Find the live agent call behind one Harness tool call.
   * @param sessionId - harness Session executing the call.
   * @param callId - call id this adapter emitted.
   * @returns the call and the cancellation of its turn, or `undefined` when no live turn recorded it.
   */
  liveCall(sessionId: string, callId: ToolCallId): {
    readonly call: RemoteToolCall | RemotePlan
    readonly cancel: (reason: unknown) => void
  } | undefined {
    const turn = this.turns.get(sessionId)?.turn
    const call = turn?.call(callId)
    return turn === undefined || call === undefined ? undefined : { call, cancel: (reason) => { turn.cancel(reason) } }
  }

  /**
   * Read the mode later prompts of one Session use.
   * @param provider - configured route.
   * @param sessionId - harness Session.
   * @returns the chosen mode, or the agent's own when the Session chose none.
   */
  modeOf(provider: string, sessionId: string): string | undefined {
    return this.modes.get(this.keyOf(provider, sessionId)) ?? this.catalog.get(provider)?.options.mode?.current
  }

  /**
   * Choose the agent mode for one Session. A live remote session switches at
   * once; otherwise the next prompt applies it. The choice lasts until the
   * Session's agent is disposed.
   * @param provider - configured route.
   * @param sessionId - harness Session.
   * @param mode - mode id the agent offers.
   */
  async setMode(provider: string, sessionId: string, mode: string): Promise<void> {
    const key = this.keyOf(provider, sessionId)
    const connection = await this.remotes.get(key)?.connection
    if (connection !== undefined && !await connection.select('mode', mode)) {
      throw new LlmError(`${this.route(provider).name} does not offer mode "${mode}"`, 'INVALID_REQUEST')
    }
    this.modes.set(key, mode)
  }

  /**
   * Cancel a remote turn its harness turn has left behind.
   * @param sessionId - harness Session that became idle.
   */
  endTurn(sessionId: string): void {
    const active = this.turns.get(sessionId)?.turn
    if (active?.open === true) active.cancel()
  }

  /**
   * Close the remote sessions of one harness Session.
   * @param sessionId - the harness Session.
   * @returns resolves once every closed agent process has exited; failures are logged.
   */
  async close(sessionId: string): Promise<void> {
    this.endTurn(sessionId)
    this.turns.delete(sessionId)
    const closing: Remote[] = []
    const teams: Promise<void>[] = []
    for (const provider of this.routes.keys()) {
      const key = this.keyOf(provider, sessionId)
      this.modes.delete(key)
      teams.push(this.closeTeam(key))
      const remote = this.remotes.get(key)
      if (remote === undefined) continue
      this.remotes.delete(key)
      closing.push(remote)
    }
    await Promise.all([this.release(closing), ...teams])
  }

  /**
   * Close every remote session and background listing.
   * @returns resolves once every agent process has exited; failures are logged.
   */
  async dispose(): Promise<void> {
    this.onCatalogChange = undefined
    for (const sessionId of this.turns.keys()) this.endTurn(sessionId)
    const closing = [...this.remotes.values()]
    this.remotes.clear()
    const teams = [...this.teams.keys()].map(key => this.closeTeam(key))
    await Promise.all([
      this.release(closing),
      ...teams,
      ...this.pendingDisposals,
      this.catalog.dispose(),
      this.teamServer.dispose(),
      this.catalogPersistQueue,
    ])
  }

  private keyOf(provider: string, sessionId: string): ConnectionKey {
    return `${provider}\u0000${sessionId}`
  }

  private route(provider: string): AgentRoute {
    const route = this.routes.get(provider)
    /* v8 ignore if -- the LLM runtime routes only the providers this adapter registered */
    if (route === undefined) {
      throw /* plain-error: the LLM runtime routes only registered providers, so reaching this is a defect. */ new Error(`llm-acp: provider "${provider}" is not registered`)
    }
    return route
  }

  /** Name of the model the agent's own settings choose, when the agent reports it. */
  private ownModelName(provider: string): string | undefined {
    const offer = this.catalog.get(provider)
    return configuredModelName(offer?.options.model, offer?.configured.model)
  }

  private modelInfo(provider: string): LlmModelInfo {
    const info: LlmModelInfo = { provider, id: AGENT_MODEL, name: this.ownModelName(provider) ?? this.route(provider).name }
    const offer = this.catalog.get(provider)
    if (offer === undefined) return info
    return { ...info, inputModalities: offer.images ? ['text', 'image'] : ['text'] }
  }

  /** Wait for a running listing without starting one the caller cannot cancel out of. */
  private async settleCatalog(provider: string, signal?: AbortSignal): Promise<void> {
    if (this.catalog.get(provider) !== undefined) return
    const discovery = this.catalog.discover(provider)
    if (signal === undefined) return discovery
    signal.throwIfAborted()
    const aborted = Promise.withResolvers<never>()
    const onAbort = (): void => { aborted.reject(signal.reason) }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      await Promise.race([discovery, aborted.promise])
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }

  /** Stop a remote session whose connection failed, so the next turn opens a new one. */
  private async dropFailed(provider: string, sessionId: string): Promise<void> {
    const key = this.keyOf(provider, sessionId)
    const remote = this.remotes.get(key)
    if (remote === undefined || !(await remote.connection).failed) return
    this.remotes.delete(key)
    void this.release([remote])
  }

  /** Stop agent processes; a connection that failed to open has nothing to stop. */
  private async release(remotes: readonly Remote[]): Promise<void> {
    await this.releaseAll(remotes.map(remote => remote.connection))
  }

  private async releaseAll(connections: readonly Promise<AcpConnection>[]): Promise<void> {
    const results = await Promise.allSettled(connections.map(async connection => (await connection).dispose()))
    for (const result of results) {
      /* v8 ignore if -- the subprocess provider lost its managed range, or the connection failed to open while closing */
      if (result.status === 'rejected') this.ctx.logger.warn('llm-acp: agent teardown failed: %o', result.reason)
    }
  }

  private answerPermission(
    route: AgentRoute, agent: Agent, request: RequestPermissionRequest, signal: AbortSignal,
  ): Promise<RequestPermissionResponse> {
    const callId = this.turns.get(agent.id)?.turn.permissionSubject(request.toolCall)
    const team = teamCall(request.toolCall.title, request.toolCall.rawInput)
    // Listing and waiting send nothing; asking an agent shares the task with its provider, so the person decides.
    if (team?.asks === false && route.permission === 'ask') return Promise.resolve(selectOption(request, ALLOW))
    return this.decide(route, agent, request, signal, {
      name: route.name,
      ...callId === undefined ? {} : { callId },
      ...team === undefined ? {} : { reason: team.title },
    })
  }

  /** Answer by the route's policy, asking the person when it says so. */
  private async decide(
    route: AgentRoute,
    agent: Agent,
    request: RequestPermissionRequest,
    signal: AbortSignal,
    subject: { readonly name: string; readonly callId?: ToolCallId; readonly reason?: string },
  ): Promise<RequestPermissionResponse> {
    switch (route.permission) {
      case 'allow':
        return selectOption(request, ALLOW)
      case 'reject':
        return selectOption(request, REJECT)
      case 'ask': {
        const approval = this.ctx.get('approval')
        if (approval === undefined) return selectOption(request, REJECT)
        if (this.hasFullAccess(agent)) return selectOption(request, ALLOW)
        const outcome = await approval.request({
          agent,
          toolName: `${subject.name}: ${request.toolCall.kind ?? 'other'}`,
          ...subject.callId === undefined ? {} : { callId: subject.callId },
          reason: subject.reason ?? request.toolCall.title ?? request.toolCall.toolCallId,
          signal,
        })
        return outcome === 'allowed-once'
          ? selectOption(request, ALLOW)
          : selectOption(request, REJECT)
      }
      /* v8 ignore next 2 -- the config schema admits only the policies above */
      default:
        return route.permission satisfies never
    }
  }

  /** Whether the person chose to run this Session unsandboxed and without questions. */
  private hasFullAccess(agent: Agent): boolean {
    return this.ctx.get('approval')?.overrideOf(agent.session) === 'never'
      && this.ctx.get('sandboxPolicy')?.resolve({ session: agent.session }).mode === 'danger-full-access'
  }
}
