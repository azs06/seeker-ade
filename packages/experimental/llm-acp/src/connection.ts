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
  type ContentBlock as AcpContentBlock,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionUpdate,
  type StopReason,
} from '@agentclientprotocol/sdk'
import { LlmError } from '@deepseek-ai/dsh-llm'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'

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
  /** Spawn through the subprocess seam. */
  readonly spawn: (spec: SubprocessSpawnSpec) => SubprocessHandle
  /** Answer one permission request of the active prompt; the signal aborts with the prompt. */
  readonly answerPermission: (request: RequestPermissionRequest, signal: AbortSignal) => Promise<RequestPermissionResponse>
}

/** Active prompt routing for session updates and permission requests. */
interface ActivePrompt {
  readonly onUpdate: (update: SessionUpdate) => void
  readonly signal: AbortSignal
}

/** A connected agent with one ready remote session. */
export class AcpConnection {
  private active: ActivePrompt | undefined
  private disposal: Promise<void> | undefined
  private broken = false

  private constructor(
    private readonly child: SubprocessHandle,
    private readonly agent: ReturnType<ReturnType<typeof createAcpClientApp>['connect']>['agent'],
    private readonly sessionId: string,
    private readonly exited: Promise<never>,
    private readonly eofGraceMs: number,
  ) {}

  /**
   * Spawn the agent, initialize ACP, and open one session in `spec.cwd`.
   * A failure tears the process down before rejecting.
   * @param spec - launch facts and the permission answerer.
   * @param signal - aborts startup and tears the process down.
   * @returns the connection once its remote session exists.
   */
  static async open(spec: AcpConnectionSpec, signal: AbortSignal): Promise<AcpConnection> {
    signal.throwIfAborted()
    const child = spec.spawn({
      argv: [spec.command, ...spec.args],
      cwd: spec.cwd,
      stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' },
      graceMs: spec.disposeGraceMs,
      env: { ...spec.env },
    })
    /* v8 ignore next 3 -- piped dispositions expose both streams by the subprocess seam contract. */
    if (child.stdin === undefined || child.stdout === undefined) {
      throw /* plain-error: the subprocess service returns every requested pipe, so a missing one is a defect. */ new Error('llm-acp: subprocess implementation dropped a piped protocol stream')
    }
    // A spawn or provider failure rejects `done` itself; any exit is a failure too.
    const exited: Promise<never> = child.done.then(
      outcome => Promise.reject(new LlmError(`ACP agent exited (code ${String(outcome.exitCode)}, signal ${String(outcome.signal)})`, 'STREAM_CLOSED')),
    )
    exited.catch(() => { /* observed by every protocol race */ })

    // The handlers read `holder.connection`, assigned before any prompt can run.
    const holder: { connection?: AcpConnection } = {}
    const app = createAcpClientApp({ name: 'deepseek-harness-llm-acp' })
      .onNotification(methods.client.session.update, ({ params }) => {
        holder.connection?.active?.onUpdate(params.update)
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
      const sessionId = await Promise.race([
        (async (): Promise<string> => {
          await agent.request(methods.agent.initialize, {
            protocolVersion: PROTOCOL_VERSION,
            // The agent serves its own filesystem and terminal.
            clientCapabilities: {},
          })
          const session = await agent.request(methods.agent.session.new, { cwd: spec.cwd, mcpServers: [] })
          if (typeof session.sessionId !== 'string') throw new LlmError('ACP agent returned no session id', 'MALFORMED_RESPONSE')
          return session.sessionId
        })(),
        exited,
        aborted.promise,
      ])
      const connection = new AcpConnection(child, agent, sessionId, exited, spec.disposeEofGraceMs)
      holder.connection = connection
      return connection
    } catch (error: unknown) {
      await stopChild(child, spec.disposeEofGraceMs)
        /* v8 ignore start -- the subprocess provider lost its managed range; the startup failure stays authoritative */
        .catch(() => { /* reported by the startup failure below */ })
      /* v8 ignore stop */
      throw error
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }

  /**
   * Send one prompt and stream its updates until the agent ends the turn.
   * Aborting sends `session/cancel` and rejects with the abort reason once the
   * agent acknowledges or exits. An agent may also end a turn as `cancelled`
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
    if (this.active !== undefined) throw new LlmError('llm-acp: a prompt is already running on this session', 'INVALID_REQUEST')
    signal.throwIfAborted()
    this.active = { onUpdate, signal }
    const onAbort = (): void => {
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
      ])
      if (signal.aborted) throw signal.reason
      return response.stopReason
    } catch (error: unknown) {
      if (signal.aborted) throw signal.reason
      this.broken = true
      throw error
    } finally {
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
    return (this.disposal ??= stopChild(this.child, this.eofGraceMs))
  }
}

/** EOF first, then the subprocess seam's termination escalation. */
async function stopChild(child: SubprocessHandle, eofGraceMs: number): Promise<void> {
  child.stdin?.end()
  if (await child.waitForExit(AbortSignal.timeout(eofGraceMs))) return
  child.terminate()
  await child.waitForExit()
}
