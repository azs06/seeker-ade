import { describe, expect, it } from 'vitest'
import { createMessage } from '@deepseek-ai/dsh-llm'
import type { RequestMessage } from '@deepseek-ai/dsh-llm'
import { ChunkWriter, finishReasonOf, splitPendingInput, toAcpPrompt, transcriptOf, UpdateDescriber } from '../src/translate.ts'

const user = (text: string): RequestMessage => ({ role: 'user', content: [{ type: 'text', text }] })
const assistant = (text: string): RequestMessage => createMessage({
  role: 'assistant',
  content: [{ type: 'text', text }],
  source: { kind: 'model', provider: 'claude-code', model: 'agent' },
})
const injected = (text: string): RequestMessage => createMessage({
  role: 'user',
  content: [{ type: 'text', text }],
  source: { kind: 'model', provider: 'x', model: 'y' },
})

describe('splitPendingInput', () => {
  it('returns everything after the last assistant message as input', () => {
    const messages = [user('a'), assistant('b'), user('c'), user('d')]
    const { history, input } = splitPendingInput(messages)
    expect(history).toEqual(messages.slice(0, 2))
    expect(input).toEqual(messages.slice(2))
  })

  it('treats a conversation without replies as all input', () => {
    expect(splitPendingInput([user('a')])).toEqual({ history: [], input: [user('a')] })
  })
})

describe('toAcpPrompt and transcriptOf', () => {
  it('forwards only person-typed text and prepends a transcript when given', () => {
    expect(toAcpPrompt([user('hi'), injected('context'), user('')], 'T')).toEqual([
      { type: 'text', text: 'T' },
      { type: 'text', text: 'hi' },
    ])
  })

  it('renders person and assistant turns and skips empty history', () => {
    expect(transcriptOf([user('q'), injected('ctx'), assistant('a')])).toBe(
      'Earlier conversation in this session, for context:\n\nUser: q\n\nAssistant: a',
    )
    expect(transcriptOf([injected('ctx')])).toBeUndefined()
    const empty: RequestMessage = { role: 'user', content: [{ type: 'text', text: '' }] }
    const thought = createMessage({
      role: 'assistant',
      content: [{ type: 'reasoning', text: 'hidden' }, { type: 'text', text: 'a' }],
      source: { kind: 'model', provider: 'claude-code', model: 'agent' },
    })
    expect(transcriptOf([empty, user('q'), thought])).toBe('Earlier conversation in this session, for context:\n\nUser: q\n\nAssistant: a')
  })
})

describe('UpdateDescriber', () => {
  it('maps text, thoughts, and plans', () => {
    const describer = new UpdateDescriber()
    expect(describer.describe({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'x' } })).toEqual({ kind: 'text', text: 'x' })
    expect(describer.describe({ sessionUpdate: 'agent_message_chunk', content: { type: 'resource_link', name: 'a.ts', uri: 'file:///a.ts' } }))
      .toEqual({ kind: 'text', text: '[a.ts](file:///a.ts)' })
    expect(describer.describe({ sessionUpdate: 'agent_message_chunk', content: { type: 'image', data: '', mimeType: 'image/png' } })).toBeUndefined()
    expect(describer.describe({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 't' } })).toEqual({ kind: 'reasoning', text: 't' })
    expect(describer.describe({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '' } })).toBeUndefined()
    expect(describer.describe({
      sessionUpdate: 'plan',
      entries: [
        { content: 'a', status: 'pending', priority: 'low' },
        { content: 'b', status: 'in_progress', priority: 'low' },
        // @ts-expect-error -- a future wire status outside the current union
        { content: 'c', status: 'blocked', priority: 'low' },
      ],
    })).toEqual({ kind: 'reasoning', text: '\nPlan:\n[ ] a\n[~] b\nblocked c\n' })
    expect(describer.describe({ sessionUpdate: 'current_mode_update', currentModeId: 'x' })).toBeUndefined()
  })

  it('prints a tool call again only when its title changes, and its failure', () => {
    const describer = new UpdateDescriber()
    expect(describer.describe({ sessionUpdate: 'tool_call', toolCallId: '1', title: 'Terminal', kind: 'execute' }))
      .toEqual({ kind: 'reasoning', text: '\n> execute: Terminal\n' })
    expect(describer.describe({ sessionUpdate: 'tool_call_update', toolCallId: '1', title: 'npm test' }))
      .toEqual({ kind: 'reasoning', text: '\n> execute: npm test\n' })
    expect(describer.describe({ sessionUpdate: 'tool_call_update', toolCallId: '1', status: 'completed' })).toBeUndefined()
    expect(describer.describe({ sessionUpdate: 'tool_call_update', toolCallId: '1', status: 'failed' }))
      .toEqual({ kind: 'reasoning', text: '\n> failed: npm test\n' })
    expect(describer.describe({ sessionUpdate: 'tool_call', toolCallId: '2', title: 'Other' }))
      .toEqual({ kind: 'reasoning', text: '\n> tool: Other\n' })
    expect(describer.describe({ sessionUpdate: 'tool_call_update', toolCallId: '3', status: 'failed' }))
      .toEqual({ kind: 'reasoning', text: '\n> failed: 3\n' })
  })
})

describe('ChunkWriter', () => {
  it('opens a new block on each change of kind and closes the last one', () => {
    const writer = new ChunkWriter()
    expect(writer.close()).toEqual([])
    expect([...writer.push('reasoning', 'r'), ...writer.push('text', 'a'), ...writer.push('text', 'b'), ...writer.close()]).toEqual([
      { type: 'block-start', index: 0, blockType: 'reasoning' },
      { type: 'reasoning-delta', index: 0, text: 'r' },
      { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'r' } },
      { type: 'block-start', index: 1, blockType: 'text' },
      { type: 'text-delta', index: 1, text: 'a' },
      { type: 'text-delta', index: 1, text: 'b' },
      { type: 'block-end', index: 1, block: { type: 'text', text: 'ab' } },
    ])
  })
})

describe('finishReasonOf', () => {
  it('maps every ACP stop reason', () => {
    expect(finishReasonOf('end_turn')).toEqual({ kind: 'stop' })
    expect(finishReasonOf('cancelled')).toEqual({ kind: 'stop' })
    expect(finishReasonOf('max_tokens')).toEqual({ kind: 'max-tokens' })
    expect(finishReasonOf('refusal')).toMatchObject({ kind: 'error', failure: { code: 'CONTENT_REFUSED' } })
    expect(finishReasonOf('max_turn_requests')).toMatchObject({ kind: 'error', failure: { code: 'INVALID_RESPONSE' } })
    // @ts-expect-error -- a future wire value outside the current union
    expect(finishReasonOf('later')).toMatchObject({ kind: 'error', failure: { code: 'INVALID_RESPONSE' } })
  })
})
