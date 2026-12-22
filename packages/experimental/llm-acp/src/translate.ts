/**
 * Pure translation between harness request messages and ACP prompts, and
 * between ACP session updates and harness stream chunks.
 * @module @deepseek-ai/dsh-llm-acp/translate
 */
import type { ContentBlock as AcpContentBlock, SessionUpdate, StopReason } from '@agentclientprotocol/sdk'
import type { FinishReason, ImageBlock, RequestMessage, StreamChunk, ToolCallId } from '@deepseek-ai/dsh-llm'

/** Conversation parts one remote prompt needs. */
export interface PromptPlan {
  /** Exchanges the remote session has not seen, in conversation order. */
  readonly missed: readonly RequestMessage[]
  /** Messages after the last assistant reply: the input this call answers. */
  readonly input: readonly RequestMessage[]
}

/** Where the remote session's own knowledge of the conversation ends. */
export interface PromptAnchor {
  /** Provider route whose replies the remote session wrote. */
  readonly provider: string
  /** Whether the remote session holds this conversation up to its last reply. */
  readonly remembers: boolean
}

function lastAssistant(messages: readonly RequestMessage[], provider?: string): number {
  return messages.findLastIndex(message => message.role === 'assistant'
    && (provider === undefined || message.source.provider === provider))
}

/**
 * Split a request into what the remote session has missed and what it must
 * answer. Replies written on other routes since its own last reply count as missed.
 * @param messages - the request messages in conversation order.
 * @param anchor - the remote session's route and memory.
 * @returns the missed exchanges and the unanswered input.
 */
export function planPrompt(messages: readonly RequestMessage[], anchor: PromptAnchor): PromptPlan {
  const known = anchor.remembers ? lastAssistant(messages, anchor.provider) : -1
  const answered = lastAssistant(messages)
  return { missed: messages.slice(known + 1, answered + 1), input: messages.slice(answered + 1) }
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
 * Render exchanges the remote session has not seen as one transcript paragraph.
 * @param missed - messages from {@link planPrompt}.
 * @returns the transcript, or `undefined` when the messages hold no text.
 */
export function transcriptOf(missed: readonly RequestMessage[]): string | undefined {
  const lines: string[] = []
  for (const message of missed) {
    const text = messageText(message).trim()
    if (text.length === 0) continue
    if (isPersonInput(message)) lines.push(`User: ${text}`)
    else if (message.role === 'assistant') lines.push(`Assistant: ${text}`)
  }
  if (lines.length === 0) return undefined
  return `Earlier conversation in this session, for context:\n\n${lines.join('\n\n')}`
}

/** Convert one stored image to an ACP block. */
export type ImageReader = (block: ImageBlock) => Promise<AcpContentBlock>

/**
 * Build the ACP blocks for person input. Harness-injected context and tool
 * messages stay local because the remote agent composes its own context and
 * tools.
 * @param input - unanswered messages from {@link planPrompt}.
 * @param readImage - image conversion for the connected agent.
 * @returns ACP blocks in order; empty when the input carries nothing to send.
 */
export async function toAcpPrompt(input: readonly RequestMessage[], readImage: ImageReader): Promise<AcpContentBlock[]> {
  const blocks: AcpContentBlock[] = []
  for (const message of input) {
    if (!isPersonInput(message)) continue
    for (const block of message.content) {
      if (block.type === 'text' && block.text.length > 0) blocks.push({ type: 'text', text: block.text })
      else if (block.type === 'image') blocks.push(await readImage(block))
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
 * reasoning lines, which is how activity appears when the request does not
 * offer `agent_tool`. Agents often announce a tool with a generic title and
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

/**
 * Describe tool activity as one reasoning line.
 * @param label - tool kind, or `failed`.
 * @param title - the agent's title for the call.
 * @returns the reasoning content.
 */
export function toolLine(label: string, title: string): UpdateContent {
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
   * Add one complete tool call after closing the open block.
   * @param id - Harness call id.
   * @param name - tool name.
   * @param args - serialized JSON arguments.
   * @returns the chunks to emit, in order.
   */
  toolCall(id: ToolCallId, name: string, args: string): StreamChunk[] {
    const chunks = this.close()
    const index = this.next++
    chunks.push(
      { type: 'block-start', index, blockType: 'tool-call' },
      { type: 'tool-call-delta', index, id, name, argumentsDelta: args },
      { type: 'block-end', index, block: { type: 'tool-call', id, name, arguments: args } },
    )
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
