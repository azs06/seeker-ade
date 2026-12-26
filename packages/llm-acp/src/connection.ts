/**
 * One live ACP agent process holding one remote session: spawn, handshake,
 * serialized prompts with streamed updates, cancellation, and teardown.
 * @module @deepseek-ai/dsh-llm-acp/connection
 */
import { Readable as NodeReadable, Writable as NodeWritable } from 'node:stream'
import {
  client as createAcpClientApp,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  RequestError,
  type AvailableCommand,
  type ClientContext,
  type ContentBlock as AcpContentBlock,
  type InitializeResponse,
  type LoadSessionResponse,
  type McpServer,
  type NewSessionRequest,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionUpdate,
  type StopReason,
} from '@agentclientprotocol/sdk'
import { LlmError } from '@deepseek-ai/dsh-llm'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { relayDiagnostics } from './diagnostics.ts'
import { readOptions, type AgentOptions, type AgentSelect, type ConfiguredChoices } from './options.ts'
import { withPiToolServer, type PiToolServer } from './pi-tool-server.ts'

/** How much of a background agent's stderr a failure report may quote. */
const DIAGNOSTIC_TAIL_BYTES = 2_048

/** Resolved launch facts for one agent process. */
export interface AcpConnectionSpec {
  /** Executable of the ACP agent. */
  readonly command: string
  /** Arguments passed to {@link command}. */
  readonly args: readonly string[]
  /** Explicit environment layered over the subprocess seam's scrubbed parent environment. */
  readonly env: Readonly<Record<string, string>>
  /** Absolute directory for the process and its ACP session. */
  readonly cwd: string
  /** Window after stdin EOF for the agent to exit on its own. */
  readonly disposeEofGraceMs: number
  /** POSIX SIGTERM-to-SIGKILL grace for the termination escalation. */
  readonly disposeGraceMs: number
  /** How long an agent may take to acknowledge a cancelled prompt. */
  readonly cancelGraceMs: number
  /** Keep the agent's stderr out of the terminal and quote its end when the agent fails to start. */
  readonly background?: boolean
  /** Tool server offered to the agent when it accepts one over HTTP. */
  readonly toolServer?: McpServer
  /** How the tool server reaches the agent: `acp` offers it in `session/new`; `pi` writes a temporary pi agent directory. */
  readonly toolServerDelivery?: 'acp' | 'pi'
  /** Remote session to continue when the agent can restore it. */
  readonly resume?: string
  /** Spawn through the subprocess seam. */
  readonly spawn: (spec: SubprocessSpawnSpec) => SubprocessHandle
  /** Answer one permission request of the active prompt; the signal aborts with the prompt. */
  readonly answerPermission: (request: RequestPermissionRequest, signal: AbortSignal) => Promise<RequestPermissionResponse>
  /** Called when the agent's settings or slash commands change, during or between prompts. */
  readonly onChange?: (connection: AcpConnection) => void
}

/** The remote session an agent opened or restored. */
interface OpenedSession {
  readonly sessionId: string
  readonly resumed: boolean
  readonly images: boolean
  readonly options: AgentOptions
}

/** Settings a Session can choose. */
export type AgentSetting = keyof AgentOptions

/** Active prompt routing for session updates and permission requests. */
interface ActivePrompt {
  readonly onUpdate: (update: SessionUpdate) => void
  readonly signal: AbortSignal
}

/** Read a session response's settings and capabilities. */
function openedSession(
  sessionId: string, resumed: boolean, { agentCapabilities }: InitializeResponse, state: LoadSessionResponse,
): OpenedSession {
  return {
    sessionId,
    resumed,
    images: agentCapabilities?.promptCapabilities?.image === true,
    options: readOptions(state.configOptions, state.modes),
  }
}

/**
 * Restore `spec.resume`, or open a new session when the agent cannot restore
 * it, for example because the agent deleted its record.
 */
async function openSession(agent: ClientContext, spec: AcpConnectionSpec): Promise<OpenedSession> {
  const info = await agent.request(methods.agent.initialize, {
    protocolVersion: PROTOCOL_VERSION,
    // The agent serves its own filesystem and terminal.
    clientCapabilities: {},
  })
  const accepts = info.agentCapabilities?.mcpCapabilities?.http === true
  const offers = accepts && spec.toolServer !== undefined && spec.toolServerDelivery !== 'pi'
  const place: NewSessionRequest = { cwd: spec.cwd, mcpServers: offers ? [spec.toolServer] : [] }
  if (spec.resume !== undefined) {
    const capabilities = info.agentCapabilities
    const resumes = capabilities?.sessionCapabilities?.resume !== undefined && capabilities.sessionCapabilities.resume !== null
    const request = { ...place, sessionId: spec.resume }
    let restored: Promise<LoadSessionResponse> | undefined
    if (resumes) restored = agent.request(methods.agent.session.resume, request)
    else if (capabilities?.loadSession === true) restored = agent.request(methods.agent.session.load, request)
    // Refused restores fall through to a new session; a closed stream fails that request too.
    const state = await restored?.catch(() => undefined)
    if (state !== undefined) return openedSession(spec.resume, true, info, state)
  }
  const session = await agent.request(methods.agent.session.new, place)
  if (typeof session.sessionId !== 'string') throw new LlmError('ACP agent returned no session id', 'MALFORMED_RESPONSE')
  return openedSession(session.sessionId, false, info, session)
}

/** A connected agent with one ready remote session. */
export class AcpConnection {
  private active: ActivePrompt | undefined
  private disposal: Promise<void> | undefined
  private broken = false
  /** Settings this client changed, with the agent's own value to restore. */
  private readonly initial = new Map<AgentSetting, string>()
  private currentOptions: AgentOptions
  /** The agent's own choices; absent for a restored session, which keeps earlier choices of the person. */
  readonly configured: ConfiguredChoices | undefined
  private currentCommands: readonly AvailableCommand[] = []
  /** Id of the remote session, valid only for this agent and directory. */
  readonly sessionId: string
  /** Whether the agent restored the requested earlier session. */
  readonly resumed: boolean
  /** Whether prompts may carry images. */
  readonly images: boolean

  private constructor(
    private readonly child: SubprocessHandle,
    private readonly agent: ClientContext,
    session: OpenedSession,
    private readonly exited: Promise<never>,
    private readonly spec: AcpConnectionSpec,
    private readonly cleanup: () => void,
  ) {
    this.sessionId = session.sessionId
    this.resumed = session.resumed
    this.images = session.images
    this.currentOptions = session.options
    const { model, effort } = session.options
    const chosen = { ...model === undefined ? {} : { model: model.current }, ...effort === undefined ? {} : { effort: effort.current } }
    this.configured = session.resumed ? undefined : chosen
  }

  /** Models, efforts, and modes the agent offers now. */
  get options(): AgentOptions {
    return this.currentOptions
  }

  /** Slash commands the agent offers now. */
  get commands(): readonly AvailableCommand[] {
    return this.currentCommands
  }

  /**
   * Spawn the agent, initialize ACP, and restore or open one session in `spec.cwd`.
   * A failure tears the process down before rejecting.
   * @param spec - launch facts and the permission answerer.
   * @param signal - aborts startup and tears the process down.
   * @returns the connection once its remote session exists.
   */
  static async open(spec: AcpConnectionSpec, signal: AbortSignal): Promise<AcpConnection> {
    signal.throwIfAborted()
    let toolEnv: PiToolServer | undefined
    const cleanup = (): void => { toolEnv?.dispose() }
    if (spec.toolServer !== undefined && spec.toolServerDelivery === 'pi') {
      toolEnv = withPiToolServer(spec.toolServer, spec.env)
    }
    let child: SubprocessHandle
    try {
      child = spec.spawn({
        argv: [spec.command, ...spec.args],
        cwd: spec.cwd,
        stdio: { stdin: 'pipe', stdout: 'pipe', stderr: spec.background === true ? { maxBytes: DIAGNOSTIC_TAIL_BYTES } : 'pipe' },
        graceMs: spec.disposeGraceMs,
        env: { ...(toolEnv?.env ?? spec.env) },
      })
    } catch (error: unknown) {
      cleanup()
      throw error
    }
    /* v8 ignore next 3 -- piped dispositions expose both streams by the subprocess seam contract. */
    if (child.stdin === undefined || child.stdout === undefined) {
      cleanup()
      throw /* plain-error: the subprocess service returns every requested pipe, so a missing one is a defect. */ new Error('llm-acp: subprocess implementation dropped a piped protocol stream')
    }
    if (child.stderr !== undefined) relayDiagnostics(child.stderr, child.done)
    // A spawn or provider failure rejects `done` itself; any exit is a failure too.
    const exited: Promise<never> = child.done.then(
      outcome => Promise.reject(new LlmError(`ACP agent exited (code ${String(outcome.exitCode)}, signal ${String(outcome.signal)})`, 'STREAM_CLOSED')),
    )
    exited.catch(() => { /* observed by every protocol race */ })

    // The handlers read `holder.connection`, assigned before any prompt can run.
    // Retain only the latest state updates during `openSession` so `session/load`
    // history replay does not buffer past messages and diffs in memory.
    const holder: { connection?: AcpConnection; early: Map<string, SessionUpdate> } = { early: new Map() }
    const app = createAcpClientApp({ name: 'deepseek-harness-llm-acp' })
      .onNotification(methods.client.session.update, ({ params }) => {
        if (holder.connection === undefined) {
          const kind = params.update.sessionUpdate
          if (kind === 'available_commands_update' || kind === 'config_option_update' || kind === 'current_mode_update') {
            holder.early.set(kind, params.update)
          }
        } else {
          holder.connection.receive(params.update)
        }
        return Promise.resolve()
      })
      .onRequest(methods.client.session.requestPermission, ({ params }) => {
        const active = holder.connection?.active
        // A request outside an active prompt has no one to answer for it.
        if (active === undefined) return Promise.resolve({ outcome: { outcome: 'cancelled' } })
        return spec.answerPermission(params, active.signal)
      })
    const { agent } = app.connect(ndJsonStream(
      NodeWritable.toWeb(child.stdin) as WritableStream<Uint8Array>,
      NodeReadable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    ))

    const aborted = Promise.withResolvers<never>()
    const onAbort = (): void => { aborted.reject(signal.reason) }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      const session = await Promise.race([openSession(agent, spec), exited, aborted.promise])
      const connection = new AcpConnection(child, agent, session, exited, spec, cleanup)
      // Only settings and commands matter here: a restored session replays its old messages first.
      for (const update of holder.early.values()) connection.receive(update)
      holder.early.clear()
      holder.connection = connection
      return connection
    } catch (error: unknown) {
      await stopChild(child, spec.disposeEofGraceMs)
        /* v8 ignore start -- the subprocess provider lost its managed range; the startup failure stays authoritative */
        .catch(() => { /* reported by the startup failure below */ })
      /* v8 ignore stop */
      cleanup()
      const diagnostics = child.collected.stderr?.readFrom(0).text.trim() ?? ''
      // An agent that answered with an error has already named the cause.
      if (diagnostics === '' || error instanceof RequestError) throw error
      throw new LlmError(`${error instanceof Error ? error.message : String(error)}: ${diagnostics}`, 'STREAM_CLOSED', { cause: error })
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }

  /** Track session state, then hand the update to the active prompt. */
  private receive(update: SessionUpdate): void {
    switch (update.sessionUpdate) {
      case 'available_commands_update':
        this.currentCommands = update.availableCommands
        this.spec.onChange?.(this)
        return
      case 'config_option_update':
        this.currentOptions = readOptions(update.configOptions)
        this.spec.onChange?.(this)
        return
      case 'current_mode_update':
        this.noteCurrent('mode', update.currentModeId)
        return
      default:
        this.active?.onUpdate(update)
    }
  }

  private noteCurrent(setting: AgentSetting, current: string): void {
    const select = this.currentOptions[setting]
    if (select !== undefined) this.currentOptions = { ...this.currentOptions, [setting]: { ...select, current } }
  }

  /**
   * Choose one setting for later prompts.
   * @param setting - the setting to change.
   * @param value - a value the agent offers, or `undefined` to return to the agent's own value.
   * @returns `false` when the agent does not offer the value.
   */
  async select(setting: AgentSetting, value: string | undefined): Promise<boolean> {
    const target = value ?? this.initial.get(setting)
    if (target === undefined) return true
    const select = this.currentOptions[setting]
    if (select?.choices.some(choice => choice.id === target) !== true) return value === undefined
    if (value === undefined) this.initial.delete(setting)
    else if (!this.initial.has(setting)) this.initial.set(setting, select.current)
    if (select.current !== target) await Promise.race([this.send(setting, select, target), this.exited])
    return true
  }

  private async send(setting: AgentSetting, select: AgentSelect, value: string): Promise<void> {
    if (select.configId === undefined) {
      await this.agent.request(methods.agent.session.setMode, { sessionId: this.sessionId, modeId: value })
      this.noteCurrent(setting, value)
      return
    }
    const { configOptions } = await this.agent.request(methods.agent.session.setConfigOption, {
      sessionId: this.sessionId, configId: select.configId, value,
    })
    this.currentOptions = readOptions(configOptions)
    this.spec.onChange?.(this)
  }

  /**
   * Send one prompt and stream its updates until the agent ends the turn.
   * Aborting sends `session/cancel` and rejects with the abort reason once the
   * agent acknowledges, exits, or exceeds the cancellation grace, which marks
   * the connection failed. An agent may also end a turn as `cancelled`
   * on its own, for example after a declined permission request; that
   * resolves normally.
   * @param prompt - ACP prompt blocks.
   * @param onUpdate - receives each session update of this turn in order.
   * @param signal - cancels the turn.
   * @returns the agent's stop reason for a turn the caller did not abort.
   */
  async prompt(
    prompt: AcpContentBlock[],
    onUpdate: (update: SessionUpdate) => void,
    signal: AbortSignal,
  ): Promise<StopReason> {
    /* v8 ignore next -- RemoteTurn sends its prompts one after another and the adapter keeps one turn per Session */
    if (this.active !== undefined) throw new LlmError('llm-acp: a prompt is already running on this session', 'INVALID_REQUEST')
    signal.throwIfAborted()
    this.active = { onUpdate, signal }
    const unacknowledged = Promise.withResolvers<never>()
    let grace: NodeJS.Timeout | undefined
    const onAbort = (): void => {
      grace = setTimeout(() => {
        this.broken = true
        unacknowledged.reject(signal.reason)
      }, this.spec.cancelGraceMs)
      void this.agent.notify(methods.agent.session.cancel, { sessionId: this.sessionId })
        /* v8 ignore start -- the agent exited between the abort and the notification; the exit race settles the prompt */
        .catch(() => { /* the exit race below reports the closed agent */ })
      /* v8 ignore stop */
    }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      const response = await Promise.race([
        this.agent.request(methods.agent.session.prompt, { sessionId: this.sessionId, prompt }),
        this.exited,
        unacknowledged.promise,
      ])
      if (signal.aborted) throw signal.reason
      return response.stopReason
    } catch (error: unknown) {
      if (signal.aborted) throw signal.reason
      this.broken = true
      throw error
    } finally {
      clearTimeout(grace)
      signal.removeEventListener('abort', onAbort)
      this.active = undefined
    }
  }

  /** Whether the connection failed and must be replaced. */
  get failed(): boolean {
    return this.broken || this.disposal !== undefined
  }

  /**
   * Close stdin, wait for the agent to exit, then escalate to termination.
   * Idempotent.
   * @returns resolves once the process tree has exited.
   */
  dispose(): Promise<void> {
    return (this.disposal ??= stopChild(this.child, this.spec.disposeEofGraceMs).finally(() => { this.cleanup() }))
  }
}

/** EOF first, then the subprocess seam's termination escalation. */
async function stopChild(child: SubprocessHandle, eofGraceMs: number): Promise<void> {
  child.stdin?.end()
  if (await child.waitForExit(AbortSignal.timeout(eofGraceMs))) return
  child.terminate()
  await child.waitForExit()
}
