/**
 * One remote agent turn spread over Harness steps. The agent works through its
 * whole turn inside one ACP prompt, while the Harness records a tool call as
 * the end of a step and its result as the start of the next. A `RemoteTurn`
 * keeps the prompt running across those steps and hands each step its share of
 * the agent's activity.
 * @module @deepseek-ai/dsh-llm-acp/turn
 */
import type { ContentBlock as AcpContentBlock, SessionUpdate, StopReason, ToolCallUpdate } from '@agentclientprotocol/sdk'
import { LlmError, type StreamChunk, type ToolCallId } from '@deepseek-ai/dsh-llm'
import { RemotePlan, RemoteToolCall } from './activity.ts'
import { AGENT_TOOL } from './card.ts'
import type { AcpConnection } from './connection.ts'
import { ChunkWriter, finishReasonOf, toolLine, UpdateDescriber, type UpdateContent } from './translate.ts'

/** Recording choices of one turn. */
export interface RemoteTurnOptions {
  /** Record tool activity as `agent_tool` calls; otherwise describe it in reasoning lines. */
  readonly cards: boolean
  /** Quiet time after a call's last update before it is recorded (ms). */
  readonly announceDelayMs: number
  /** Recording limit for a call's text and for its diffs. */
  readonly maxOutputChars: number
  /** Replay facts stored with each finished step. */
  readonly replay: unknown
  /** Called when the turn is cancelled, and each time the remote prompt and its follow-ups have ended. */
  readonly onEnd?: () => void
}

type Recorded = RemoteToolCall | RemotePlan
type Item = UpdateContent | { readonly kind: 'call'; readonly call: Recorded } | { readonly kind: 'new-prompt' }

/** A running or finished remote turn. */
export class RemoteTurn {
  private readonly queue: Item[] = []
  private queueHead = 0
  private readonly describer = new UpdateDescriber()
  private readonly tools = new Map<string, RemoteToolCall>()
  /** Calls not yet settled; iterated on text arrival instead of rescanning settled tools. */
  private readonly openTools = new Set<RemoteToolCall>()
  /** Calls whose details may still change, each with its quiet timer. */
  private readonly unannounced = new Map<RemoteToolCall, NodeJS.Timeout | undefined>()
  private readonly recorded = new Map<ToolCallId, Recorded>()
  private readonly followUps: AcpContentBlock[][] = []
  private followUpHead = 0
  private readonly cancellation = new AbortController()
  private lastPlan = ''
  private wake: (() => void) | undefined
  private stepping = false
  private closed = false
  private outcome: { readonly reason: StopReason } | { readonly error: unknown } | undefined
  private running: Promise<void>

  /**
   * Start the remote prompt.
   * @param connection - ready remote session with its settings applied.
   * @param prompt - nonempty ACP prompt blocks.
   * @param options - recording choices.
   */
  constructor(private readonly connection: AcpConnection, prompt: AcpContentBlock[], private readonly options: RemoteTurnOptions) {
    this.cancellation.signal.addEventListener('abort', () => { options.onEnd?.() }, { once: true })
    this.running = this.run(prompt)
  }

  /** Whether later Harness steps still belong to this turn. */
  get open(): boolean {
    return !this.closed && !this.cancellation.signal.aborted
  }

  /** Whether a Harness step is reading this turn now. */
  get busy(): boolean {
    return this.stepping
  }

  /**
   * Resolves once the remote prompt has ended; never rejects.
   * @returns completion of the current prompt and its follow-ups.
   */
  done(): Promise<void> {
    return this.running
  }

  /**
   * Cancel the remote prompt. Unfinished calls settle as stopped.
   * @param reason - abort reason passed to waiting readers.
   */
  cancel(reason?: unknown): void {
    this.cancellation.abort(reason)
  }

  /**
   * Add one reasoning line about work outside the remote session.
   * @param label - who did it.
   * @param activity - what was done.
   */
  note(label: string, activity: string): void {
    this.push(toolLine(label, activity))
  }

  /**
   * Queue person input that arrived mid-turn; it is sent once the current prompt ends.
   * @param prompt - nonempty ACP prompt blocks.
   */
  followUp(prompt: AcpContentBlock[]): void {
    this.followUps.push(prompt)
    if (this.outcome !== undefined && 'reason' in this.outcome) {
      this.outcome = undefined
      this.running = this.run([])
    }
  }

  /**
   * Find a recorded call.
   * @param callId - Harness id emitted by {@link step}.
   * @returns the call, or `undefined` when this turn did not record it.
   */
  call(callId: ToolCallId): Recorded | undefined {
    return this.recorded.get(callId)
  }

  /**
   * Merge the subject of a permission request and record the call at once, so
   * the question can attach to it.
   * @param subject - tool call named by the request.
   * @returns the Harness call id, or `undefined` when the agent never announced the call or it is not recorded.
   */
  permissionSubject(subject: ToolCallUpdate): ToolCallId | undefined {
    const call = this.tools.get(subject.toolCallId)
    if (call === undefined) return undefined
    call.merge(subject)
    if (call.delegates) return undefined
    this.announce(call)
    return call.callId
  }

  /**
   * Stream one Harness step: activity up to and including the next group of
   * tool calls, or the end of the agent's turn.
   * @param signal - cancels the whole remote turn.
   * @returns content chunks and one finish chunk.
   */
  async * step(signal: AbortSignal): AsyncIterable<StreamChunk> {
    this.stepping = true
    const onAbort = (): void => { this.cancel(signal.reason) }
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
    const replay = { replayState: { response: this.options.replay } }
    const writer = new ChunkWriter()
    let calls = 0
    try {
      for (;;) {
        const item = this.queue[this.queueHead]
        if (calls > 0 && (item === undefined ? this.unannounced.size === 0 : item.kind !== 'call')) {
          yield { type: 'finish', reason: { kind: 'tool-calls' }, ...replay }
          return
        }
        if (item !== undefined) {
          this.queueHead++
          if (this.queueHead === this.queue.length) {
            this.queue.length = 0
            this.queueHead = 0
          } else if (this.queueHead > 64 && this.queueHead * 2 >= this.queue.length) {
            this.queue.splice(0, this.queueHead)
            this.queueHead = 0
          }
          if (item.kind === 'call') {
            calls++
            yield* writer.toolCall(item.call.callId, AGENT_TOOL, JSON.stringify(item.call.describe()))
          } else if (item.kind === 'new-prompt') {
            // The answers to two prompts are separate blocks.
            yield* writer.close()
          } else {
            yield* writer.push(item.kind, item.text)
          }
          continue
        }
        if (this.outcome !== undefined) {
          this.closed = true
          if ('error' in this.outcome) throw this.outcome.error
          yield* writer.close()
          yield { type: 'finish', reason: finishReasonOf(this.outcome.reason), ...replay }
          return
        }
        await new Promise<void>((resolve) => { this.wake = resolve })
        this.wake = undefined
      }
    } finally {
      signal.removeEventListener('abort', onAbort)
      this.stepping = false
    }
  }

  /** Send the prompt, then every follow-up, and settle whatever the agent left open. */
  private async run(first: AcpContentBlock[]): Promise<void> {
    let failure: 'stopped' | undefined
    try {
      let reason: StopReason = 'end_turn'
      if (first.length > 0) reason = await this.prompt(first)
      while (this.followUpHead < this.followUps.length) {
        const next = this.followUps[this.followUpHead]
        this.followUpHead++
        if (this.followUpHead === this.followUps.length) {
          this.followUps.length = 0
          this.followUpHead = 0
        }
        if (next === undefined) continue
        this.push({ kind: 'new-prompt' })
        reason = await this.prompt(next)
      }
      this.outcome = { reason }
      if (reason === 'cancelled') failure = 'stopped'
    } catch (error: unknown) {
      this.outcome = { error }
      failure = 'stopped'
    }
    this.flush()
    for (const call of this.tools.values()) this.finish(call, failure)
    this.tools.clear()
    this.openTools.clear()
    this.options.onEnd?.()
    this.wake?.()
  }

  private prompt(blocks: AcpContentBlock[]): Promise<StopReason> {
    return this.connection.prompt(blocks, (update) => { this.accept(update) }, this.cancellation.signal)
  }

  private push(item: Item): void {
    this.queue.push(item)
    this.wake?.()
  }

  private accept(update: SessionUpdate): void {
    if (this.options.cards) {
      switch (update.sessionUpdate) {
        case 'tool_call':
        case 'tool_call_update': {
          this.acceptTool(update)
          return
        }
        case 'plan': {
          const entries = update.entries.map(({ content, status }) => ({ content, status }))
          const snapshot = JSON.stringify(entries)
          if (entries.length === 0 || snapshot === this.lastPlan) return
          this.lastPlan = snapshot
          this.flush()
          this.record(new RemotePlan(entries))
          return
        }
        default:
          // Message, thought, and state updates share the description below.
      }
    }
    const content = this.describer.describe(update)
    if (content === undefined) return
    this.flush()
    // The model writes its reply only after it has every earlier result.
    if (content.kind === 'text' && this.openTools.size > 0) {
      for (const call of this.openTools) {
        if (call.isSettled) {
          this.openTools.delete(call)
        } else if (!call.delegates) {
          call.settle()
          this.openTools.delete(call)
        }
      }
    }
    this.push(content)
  }

  private acceptTool(update: Extract<SessionUpdate, { sessionUpdate: 'tool_call' | 'tool_call_update' }>): void {
    let call = this.tools.get(update.toolCallId)
    if (call === undefined) {
      call = new RemoteToolCall(update.toolCallId, this.options.maxOutputChars)
      this.tools.set(update.toolCallId, call)
      this.openTools.add(call)
      this.unannounced.set(call, undefined)
    }
    const wasSettled = call.isSettled
    call.merge(update)
    if (call.isSettled) this.openTools.delete(call)
    if (this.unannounced.has(call)) {
      if (call.isSettled || update.status === 'in_progress') this.announce(call)
      else this.awaitQuiet(call)
    }
    if (call.delegates && call.isSettled && !wasSettled) this.record(call)
  }

  /** Restart the quiet timer: agents stream a call's title and input in several updates. */
  private awaitQuiet(call: RemoteToolCall): void {
    clearTimeout(this.unannounced.get(call))
    this.unannounced.set(call, setTimeout(() => { this.announce(call) }, this.options.announceDelayMs))
  }

  /**
   * Show a call whose details are known. A delegating call is recorded when it
   * finishes, because recording it now would hold back its subagent's activity.
   */
  private announce(call: RemoteToolCall): void {
    if (!this.unannounced.has(call)) return
    clearTimeout(this.unannounced.get(call))
    this.unannounced.delete(call)
    if (!call.delegates) this.record(call)
    else if (!call.isSettled) this.push(toolLine('think', call.describe().title))
    this.wake?.()
  }

  private flush(): void {
    for (const call of [...this.unannounced.keys()]) this.announce(call)
  }

  private finish(call: RemoteToolCall, failure: 'stopped' | undefined): void {
    if (call.isSettled) return
    call.settle(failure)
    if (call.delegates) this.record(call)
  }

  private record(call: Recorded): void {
    if (this.recorded.has(call.callId)) return
    this.recorded.set(call.callId, call)
    this.push({ kind: 'call', call })
  }
}

/**
 * Reject a request that would interleave with a step already reading the turn.
 * @param turn - the Session's current turn, when one exists.
 * @throws {LlmError} `INVALID_REQUEST` when another request is reading the turn.
 */
export function assertIdle(turn: RemoteTurn | undefined): void {
  if (turn?.busy === true) throw new LlmError('llm-acp: a prompt is already running on this session', 'INVALID_REQUEST')
}
