/**
 * Pure translation between harness request messages and ACP prompts, and
 * between ACP session updates and harness stream chunks.
 * @module @deepseek-ai/dsh-llm-acp/translate
 */
import type { ContentBlock as AcpContentBlock, SessionUpdate, StopReason } from '@agentclientprotocol/sdk'
import type { FinishReason, RequestMessage, StreamChunk } from '@deepseek-ai/dsh-llm'

/** Request messages split at the last assistant reply. */
export interface PendingInput {
  /** Messages up to and including the last assistant message. */
  readonly history: readonly RequestMessage[]
  /** Messages after the last assistant message: the input this call answers. */
  readonly input: readonly RequestMessage[]
}

/**
 * Split the request at its last assistant message. The remote agent already
 * holds every earlier exchange of a live connection, so only `input` is new.
 * @param messages - the request messages in conversation order.
 * @returns the answered history and the unanswered input.
 */
export function splitPendingInput(messages: readonly RequestMessage[]): PendingInput {
  let last = -1
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index]?.role === 'assistant') {
      last = index
      break
    }
  }
  return { history: messages.slice(0, last + 1), input: messages.slice(last + 1) }
}

/** Whether a message is typed by the person, as opposed to harness-injected context. */
function isPersonInput(message: RequestMessage): boolean {
  if (message.role !== 'user') return false
  return message.source === undefined || message.source.kind === 'user'
}

/** Join the text blocks of one message. */
function messageText(message: RequestMessage): string {
  return message.content
    .flatMap(block => (block.type === 'text' ? [block.text] : []))
    .join('\n')
}

/**
 * Render earlier person and assistant text as one transcript paragraph, used
 * when a fresh remote session continues a stored conversation.
 * @param history - answered messages from {@link splitPendingInput}.
 * @returns the transcript, or `undefined` when the history holds no text.
 */
export function transcriptOf(history: readonly RequestMessage[]): string | undefined {
  const lines: string[] = []
  for (const message of history) {
    const text = messageText(message).trim()
    if (text.length === 0) continue
    if (isPersonInput(message)) lines.push(`User: ${text}`)
    else if (message.role === 'assistant') lines.push(`Assistant: ${text}`)
  }
  if (lines.length === 0) return undefined
  return `Earlier conversation in this session, for context:\n\n${lines.join('\n\n')}`
}

/**
 * Build the ACP prompt for one call. Only person-typed user text crosses;
 * harness-injected context, images, and tool messages stay local because the
 * remote agent composes its own context and tools.
 * @param input - unanswered messages from {@link splitPendingInput}.
 * @param transcript - earlier conversation to prepend on a fresh remote session.
 * @returns ACP text blocks in order; empty when the input carries no text.
 */
export function toAcpPrompt(input: readonly RequestMessage[], transcript?: string): AcpContentBlock[] {
  const blocks: AcpContentBlock[] = []
  if (transcript !== undefined) blocks.push({ type: 'text', text: transcript })
  for (const message of input) {
    if (!isPersonInput(message)) continue
    for (const block of message.content) {
      if (block.type === 'text' && block.text.length > 0) blocks.push({ type: 'text', text: block.text })
    }
  }
  return blocks
}

/** Kind of the harness block an ACP update contributes to. */
type ChunkKind = 'text' | 'reasoning'

/** Display text of one ACP content block; non-text content contributes a placeholder. */
function contentText(content: AcpContentBlock): string {
  switch (content.type) {
    case 'text':
      return content.text
    case 'resource_link':
      return `[${content.name}](${content.uri})`
    default:
      return ''
  }
}

/** Fixed marks for ACP plan entry status; future values print verbatim. */
const PLAN_MARKS: Readonly<Record<string, string>> = { pending: '[ ]', in_progress: '[~]', completed: '[x]' }

/** Content one ACP update contributes to the transcript. */
export interface UpdateContent {
  readonly kind: ChunkKind
  readonly text: string
}

/**
 * Describe the ACP session updates of one turn as harness stream content.
 * Assistant text stays text; thoughts, tool activity, and plans become
 * reasoning lines so the transcript shows the agent's work without claiming
 * harness tool calls. Agents often announce a tool with a generic title and
 * send the specific one in a later update, so each tool call prints again
 * when its title changes.
 */
export class UpdateDescriber {
  private readonly tools = new Map<string, { kind: string; title: string }>()

  /**
   * Describe one update.
   * @param update - one `session/update` payload.
   * @returns the content to append, or `undefined` for updates with no new transcript text.
   */
  describe(update: SessionUpdate): UpdateContent | undefined {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        const text = contentText(update.content)
        return text.length === 0 ? undefined : { kind: 'text', text }
      }
      case 'agent_thought_chunk': {
        const text = contentText(update.content)
        return text.length === 0 ? undefined : { kind: 'reasoning', text }
      }
      case 'tool_call': {
        const tool = { kind: update.kind ?? 'tool', title: update.title }
        this.tools.set(update.toolCallId, tool)
        return toolLine(tool.kind, tool.title)
      }
      case 'tool_call_update': {
        const known = this.tools.get(update.toolCallId)
        const tool = { kind: update.kind ?? known?.kind ?? 'tool', title: update.title ?? known?.title ?? update.toolCallId }
        this.tools.set(update.toolCallId, tool)
        if (update.status === 'failed') return toolLine('failed', tool.title)
        return tool.title === known?.title ? undefined : toolLine(tool.kind, tool.title)
      }
      case 'plan':
        return {
          kind: 'reasoning',
          text: `\nPlan:\n${update.entries.map(entry => `${PLAN_MARKS[entry.status] ?? entry.status} ${entry.content}`).join('\n')}\n`,
        }
      default:
        // Mode, command, usage, and future update kinds carry no transcript text.
        return undefined
    }
  }
}

/** One reasoning line for tool activity. */
function toolLine(label: string, title: string): UpdateContent {
  return { kind: 'reasoning', text: `\n> ${label}: ${title}\n` }
}

/**
 * Assemble interleaved text and reasoning into harness block chunks. Each
 * change of kind closes the open block and starts the next index.
 */
export class ChunkWriter {
  private open: { kind: ChunkKind; index: number; text: string } | undefined
  private next = 0

  /**
   * Append content, switching blocks when the kind changes.
   * @param kind - the block kind the text belongs to.
   * @param text - nonempty content to append.
   * @returns the chunks to emit, in order.
   */
  push(kind: ChunkKind, text: string): StreamChunk[] {
    const chunks: StreamChunk[] = []
    if (this.open !== undefined && this.open.kind !== kind) chunks.push(...this.close())
    if (this.open === undefined) {
      this.open = { kind, index: this.next++, text: '' }
      chunks.push({ type: 'block-start', index: this.open.index, blockType: kind })
    }
    this.open.text += text
    chunks.push(kind === 'text'
      ? { type: 'text-delta', index: this.open.index, text }
      : { type: 'reasoning-delta', index: this.open.index, text })
    return chunks
  }

  /**
   * Close the open block, if any.
   * @returns the closing chunk, or nothing when no block is open.
   */
  close(): StreamChunk[] {
    const open = this.open
    if (open === undefined) return []
    this.open = undefined
    return [{ type: 'block-end', index: open.index, block: { type: open.kind, text: open.text } }]
  }
}

/**
 * Map a completed ACP turn to a harness finish reason. A caller abort is
 * reported by the abort itself; `cancelled` here means the agent ended the
 * turn on its own, such as after a declined permission request.
 * @param reason - the `session/prompt` stop reason.
 * @returns the finish reason for the terminal chunk.
 */
export function finishReasonOf(reason: StopReason): FinishReason {
  switch (reason) {
    case 'end_turn':
    case 'cancelled':
      return { kind: 'stop' }
    case 'max_tokens':
      return { kind: 'max-tokens' }
    case 'refusal':
      return { kind: 'error', failure: { code: 'CONTENT_REFUSED', message: 'The agent refused the request.' } }
    case 'max_turn_requests':
      return { kind: 'error', failure: { code: 'INVALID_RESPONSE', message: 'The agent reached its turn request limit.' } }
    default:
      return { kind: 'error', failure: { code: 'INVALID_RESPONSE', message: `The agent stopped with an unknown reason: ${String(reason)}` } }
  }
}
