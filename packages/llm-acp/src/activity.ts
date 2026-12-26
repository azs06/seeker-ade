/**
 * Tool calls and plans one external agent reports during a turn, collected
 * from ACP updates into the facts an `agent_tool` record needs.
 * @module @deepseek-ai/dsh-llm-acp/activity
 */
import type { ToolCall, ToolCallContent, ToolCallUpdate } from '@agentclientprotocol/sdk'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { teamCall } from './team-call.ts'
import { field, type AgentDiff, type AgentPlanEntry, type AgentToolCall, type AgentToolOutcome } from './card.ts'

/** Settled facts of one agent tool call. */
export interface AgentToolSettlement {
  readonly outcome: AgentToolOutcome
  /** Output text the agent reported, without its display fence. */
  readonly text: string
  /** Set when the agent reported failure or its turn stopped before the call finished. */
  readonly failure?: 'failed' | 'stopped'
}

/** First value that is a string. */
function firstString(...values: readonly unknown[]): string | undefined {
  return values.find(value => typeof value === 'string')
}

/** Shell text of a raw `command` or `CommandLine` input: a string, or an argv list whose `sh -c` script is unwrapped. */
function commandText(rawInput: unknown): string | undefined {
  const command = field(rawInput, 'command') ?? field(rawInput, 'CommandLine')
  if (typeof command === 'string') return command
  if (!Array.isArray(command) || !command.every(part => typeof part === 'string')) return undefined
  const script = command.length === 3 && /^-l?c$/u.test(String(command[1])) ? command[2] : undefined
  return script ?? command.join(' ')
}

/** Title of an Antigravity orchestration tool call reported with kind `other` instead of `think`. */
function delegationTitle(title: string, rawInput: unknown): string | undefined {
  switch (title) {
    case 'Run invoke_subagent': {
      const role = firstString(field(rawInput, 'Role'), field(rawInput, 'TypeName'))
      return role !== undefined && role !== '' ? role : title
    }
    case 'Run run_workflow': {
      const description = firstString(field(rawInput, 'Description'))
      return description !== undefined && description !== '' ? description : title
    }
    case 'Run swarm': {
      const action = firstString(field(rawInput, 'action'))
      const subject = firstString(field(rawInput, 'name'), field(rawInput, 'title'))
      if (action !== undefined && action !== '') {
        return subject !== undefined && subject !== '' ? `swarm ${action}: ${subject}` : `swarm ${action}`
      }
      return title
    }
    default: return undefined
  }
}

/** Remove one Markdown code fence that wraps the complete text without backtracking on large outputs. */
function unfence(text: string): string {
  if (!text.startsWith('```')) return text
  let fenceLen = 3
  while (fenceLen < text.length && text.charCodeAt(fenceLen) === 96) fenceLen++
  const firstNewline = text.indexOf('\n', fenceLen)
  if (firstNewline === -1) return text
  if (text.indexOf('`', fenceLen) !== -1 && text.indexOf('`', fenceLen) < firstNewline) return text
  const trimmed = text.trimEnd()
  const fence = text.slice(0, fenceLen)
  if (trimmed.length < firstNewline + 1 + fenceLen || !trimmed.endsWith(fence)) return text
  const bodyEnd = trimmed.length - fenceLen
  const contentEnd = bodyEnd > firstNewline + 1 && trimmed.charCodeAt(bodyEnd - 1) === 10 ? bodyEnd - 1 : bodyEnd
  return trimmed.slice(firstNewline + 1, contentEnd)
}

/** Text of the agent's display content, falling back to the raw result fields agents commonly use. */
function outputText(content: readonly ToolCallContent[], rawOutput: unknown): string {
  const shown = content.flatMap(item => item.type === 'content' && item.content.type === 'text' ? [item.content.text] : []).join('\n')
  if (shown !== '') return unfence(shown)
  return firstString(rawOutput, field(rawOutput, 'formatted_output'), field(rawOutput, 'aggregated_output'), field(rawOutput, 'output')) ?? ''
}

function exitCodeOf(rawOutput: unknown): number | undefined {
  const metadata = field(rawOutput, 'metadata')
  return [field(rawOutput, 'exit_code'), field(rawOutput, 'exitCode'), field(metadata, 'exit'), field(metadata, 'exit_code')]
    .find(value => typeof value === 'number')
}

/** One tool call the agent reported, updated until it settles. */
export class RemoteToolCall {
  /** Harness call id; agent ids may repeat across remote sessions. */
  readonly callId = ToolCallId(randomUUID())
  private kind: string = 'other'
  private title: string
  private rawInput: unknown
  private rawOutput: unknown
  private content: readonly ToolCallContent[] = []
  private paths: readonly string[] = []
  private readonly settlement = Promise.withResolvers<AgentToolSettlement>()
  private done = false
  private cachedTeam: ReturnType<typeof teamCall> | undefined
  private teamDirty = true

  /**
   * @param toolCallId - the agent's id for the call, used as its title until one arrives.
   * @param maxOutputChars - recording limit applied to the text and to the combined diffs.
   */
  constructor(toolCallId: string, private readonly maxOutputChars: number) {
    this.title = toolCallId
  }

  /** Resolves once the call finishes or its turn ends. */
  get settled(): Promise<AgentToolSettlement> {
    return this.settlement.promise
  }

  /** Whether the call has settled. */
  get isSettled(): boolean {
    return this.done
  }

  private resolveTeam(): ReturnType<typeof teamCall> {
    if (this.teamDirty) {
      this.cachedTeam = teamCall(this.title, this.rawInput)
      this.teamDirty = false
    }
    return this.cachedTeam
  }

  /** Whether the call delegates to a subagent, whose own activity streams while it runs. */
  get delegates(): boolean {
    return this.kind === 'think' || this.resolveTeam() !== undefined || delegationTitle(this.title, this.rawInput) !== undefined
  }

  /**
   * Merge one report, settling the call when it carries a final status.
   * @param update - announcement, later update, or permission subject of this call.
   */
  merge(update: ToolCall | ToolCallUpdate): void {
    if (update.kind !== undefined && update.kind !== null) this.kind = update.kind
    if (update.title !== undefined && update.title !== null && update.title !== '') {
      this.title = update.title
      this.teamDirty = true
    }
    if (update.rawInput !== undefined) {
      this.rawInput = update.rawInput
      this.teamDirty = true
    }
    if (update.rawOutput !== undefined) this.rawOutput = update.rawOutput
    if (update.content !== undefined && update.content !== null) this.content = update.content
    if (update.locations !== undefined && update.locations !== null) this.paths = update.locations.map(location => location.path)
    if (update.status === 'completed') this.settle()
    else if (update.status === 'failed') this.settle('failed')
  }

  /**
   * Settle the call with the facts reported so far; later calls are ignored.
   * @param failure - why the call did not succeed; absent for success.
   */
  settle(failure?: AgentToolSettlement['failure']): void {
    if (this.done) return
    this.done = true
    const text = outputText(this.content, this.rawOutput)
    this.settlement.resolve({
      outcome: { ...this.outcome(), ...text === '' ? { noOutput: true as const } : {} },
      text: text.length > this.maxOutputChars ? `${text.slice(0, this.maxOutputChars)}\n[output truncated at ${this.maxOutputChars} characters]` : text,
      ...failure === undefined ? {} : { failure },
    })
  }

  /**
   * Facts to record when the call is announced.
   * @returns the current title, kind, command, and paths.
   */
  describe(): AgentToolCall {
    const team = this.resolveTeam()
    if (team !== undefined) return { kind: 'think', title: team.title }
    const delegated = delegationTitle(this.title, this.rawInput)
    if (delegated !== undefined) return { kind: 'think', title: delegated }
    const command = this.kind === 'execute' ? commandText(this.rawInput) : undefined
    const paths = [...new Set([...this.paths, ...this.diffs().map(diff => diff.path)])]
    return {
      kind: this.kind,
      title: this.title,
      ...command === undefined ? {} : { command },
      ...paths.length === 0 ? {} : { paths },
    }
  }

  private diffs(): AgentDiff[] {
    return this.content.flatMap(item => item.type === 'diff'
      ? [{ path: item.path, oldText: item.oldText ?? null, newText: item.newText }]
      : [])
  }

  private outcome(): AgentToolOutcome {
    const diffs = this.diffs()
    const size = diffs.reduce((total, diff) => total + (diff.oldText?.length ?? 0) + diff.newText.length, 0)
    const exitCode = this.kind === 'execute' ? exitCodeOf(this.rawOutput) : undefined
    const oversized = size > this.maxOutputChars
    return {
      ...this.describe(),
      ...exitCode === undefined ? {} : { exitCode },
      ...oversized ? { diffsOmitted: true as const } : {},
      ...diffs.length === 0 || oversized ? {} : { diffs },
    }
  }
}

/** One plan snapshot, recorded like a tool call that has already finished. */
export class RemotePlan {
  /** Harness call id of the record. */
  readonly callId = ToolCallId(randomUUID())
  /** Settled facts of the snapshot. */
  readonly settled: Promise<AgentToolSettlement>
  private readonly record: AgentToolCall

  /** @param entries - complete plan at this point of the turn. */
  constructor(entries: readonly AgentPlanEntry[]) {
    this.record = { kind: 'plan', title: 'Plan', entries }
    this.settled = Promise.resolve({ outcome: this.record, text: '' })
  }

  /**
   * Facts to record for the snapshot.
   * @returns the plan entries under kind `plan`.
   */
  describe(): AgentToolCall {
    return this.record
  }
}
