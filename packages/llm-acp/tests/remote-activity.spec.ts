/** Merging, reading, and dividing agent updates without a process. */
import type { SessionConfigOption, SessionUpdate, StopReason } from '@agentclientprotocol/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { RemoteToolCall } from '../src/activity.ts'
import { readAgentTool } from '../src/card.ts'
import { AgentCatalog } from '../src/catalog.ts'
import { readOptions } from '../src/options.ts'
import { assertIdle, RemoteTurn } from '../src/turn.ts'

afterEach(() => { vi.useRealTimers() })

function call(update: Record<string, unknown>, limit = 100): RemoteToolCall {
  const remote = new RemoteToolCall('id', limit)
  remote.merge({ toolCallId: 'id', ...update })
  return remote
}

describe('RemoteToolCall', () => {
  it.each([
    [{ command: 'ls -a' }, 'ls -a'],
    [{ CommandLine: 'echo hi' }, 'echo hi'],
    [{ command: ['git', 'status'] }, 'git status'],
    [{ command: ['sh', '-c', 'a && b'] }, 'a && b'],
    [{ command: ['sh', 'run', 'x'] }, 'sh run x'],
    [{ command: ['git', 1] }, undefined],
    [{}, undefined],
  ])('reads the command of %j', (rawInput, command) => {
    expect(call({ kind: 'execute', rawInput }).describe().command).toBe(command)
  })

  it('cuts long output and leaves out oversized diffs', async () => {
    const diff = { type: 'diff', path: '/a', newText: 'x'.repeat(20) }
    const { text, outcome } = await call({ status: 'completed', rawOutput: 'y'.repeat(20), content: [diff] }, 10).settled
    expect(text).toBe(`${'y'.repeat(10)}\n[output truncated at 10 characters]`)
    expect(outcome).toEqual({ kind: 'other', title: 'id', paths: ['/a'], diffsOmitted: true })
    expect(readAgentTool(outcome)).toEqual(outcome)
  })

  it('records a new file without earlier text', async () => {
    const { outcome } = await call({ status: 'completed', content: [{ type: 'diff', path: '/a', newText: 'x' }] }).settled
    expect(outcome.diffs).toEqual([{ path: '/a', oldText: null, newText: 'x' }])
  })

  it.each([
    ['Run invoke_subagent', { Role: 'Codebase Researcher', TypeName: 'research' }, 'Codebase Researcher'],
    ['Run invoke_subagent', { TypeName: 'research' }, 'research'],
    ['Run run_workflow', { Description: 'Audit packages' }, 'Audit packages'],
    ['Run swarm', { action: 'add', name: 'worker' }, 'swarm add: worker'],
    ['Run swarm', { action: 'status' }, 'swarm status'],
  ])('treats %s as a delegating agent call', (title, rawInput, expected) => {
    const remote = call({ kind: 'other', title, rawInput })
    expect(remote.delegates).toBe(true)
    expect(remote.describe()).toEqual({ kind: 'think', title: expected })
  })
})

it('reads recorded facts and ignores malformed lists', () => {
  expect(readAgentTool({ kind: 'edit' })).toBeUndefined()
  expect(readAgentTool({ kind: 'edit', title: 'E', paths: [1], entries: [{ content: 'x' }], diffs: [{ path: '/a' }] })).toEqual({ kind: 'edit', title: 'E' })
})

it('flattens grouped choices and ignores other option types', () => {
  const options: SessionConfigOption[] = [
    { type: 'boolean', id: 'fast', name: 'Fast', category: 'model', currentValue: true },
    {
      type: 'select', id: 'm', name: 'Model', category: 'model', currentValue: 'a',
      options: [{ group: 'g', name: 'Lab', options: [{ value: 'a', name: 'A', description: 'Best' }, { value: 'b', name: 'B', description: null }] }],
    },
  ]
  expect(readOptions(options)).toEqual({
    model: { configId: 'm', current: 'a', choices: [{ id: 'a', name: 'Lab/A', description: 'Best' }, { id: 'b', name: 'Lab/B' }] },
  })
  expect(readOptions(null, null)).toEqual({})
})

describe('RemoteTurn', () => {
  /** A turn whose agent the test drives directly. */
  function drive(announceDelayMs = 5) {
    const ends: ((reason: StopReason) => void)[] = []
    let update: (update: SessionUpdate) => void = () => {}
    const sent: unknown[] = []
    const connection = {
      prompt: (blocks: unknown, onUpdate: typeof update) => {
        sent.push(blocks)
        update = onUpdate
        return new Promise<StopReason>((resolve) => { ends.push(resolve) })
      },
    }
    const turn = new RemoteTurn(connection as never, [{ type: 'text', text: 'go' }], {
      cards: true, announceDelayMs, maxOutputChars: 100, replay: {},
    })
    const send = (value: Record<string, unknown>) => { update(value as never) }
    const end = (reason: StopReason) => { ends.shift()?.(reason) }
    return { turn, sent, send, end }
  }
  const read = async (turn: RemoteTurn, signal = new AbortController().signal) => {
    const chunks: StreamChunk[] = []
    for await (const chunk of turn.step(signal)) chunks.push(chunk)
    return chunks
  }

  it('records a pending call after a quiet interval and settles it when the turn stops', async () => {
    const { turn, send, end } = drive()
    send({ sessionUpdate: 'tool_call', toolCallId: 'a', title: 'A', status: 'pending' })
    const step = await read(turn)
    expect(step.at(-1)).toMatchObject({ reason: { kind: 'tool-calls' } })
    const id = turn.permissionSubject({ toolCallId: 'a', title: 'Better A' })
    const recorded = id === undefined ? undefined : turn.call(id)
    expect(recorded?.describe()).toMatchObject({ title: 'Better A' })
    end('cancelled')
    expect(await recorded?.settled).toMatchObject({ failure: 'stopped' })
  })

  it('records a pending call before the text that follows it', async () => {
    const { turn, send, end } = drive(60_000)
    send({ sessionUpdate: 'tool_call', toolCallId: 'a', title: 'A', status: 'pending' })
    send({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done' } })
    end('end_turn')
    expect((await read(turn)).at(-1)).toMatchObject({ reason: { kind: 'tool-calls' } })
    expect(JSON.stringify(await read(turn))).toContain('done')
  })

  it('finds no call it never recorded', () => {
    const { turn } = drive()
    expect(turn.call('missing' as never)).toBeUndefined()
  })

  it('records a subagent the agent never finished, and no call for its permission requests', async () => {
    const { turn, send, end } = drive()
    send({ sessionUpdate: 'tool_call', toolCallId: 'd', title: 'Explore', kind: 'think', status: 'in_progress' })
    expect(turn.permissionSubject({ toolCallId: 'd' })).toBeUndefined()
    expect(turn.permissionSubject({ toolCallId: 'unknown' })).toBeUndefined()
    send({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done' } })
    end('end_turn')
    await turn.done()
    expect(JSON.stringify(await read(turn))).toContain('Explore')
  })

  it('records a subagent once when it is first reported as finished', async () => {
    const { turn, send, end } = drive()
    send({ sessionUpdate: 'tool_call', toolCallId: 'd', title: 'Explore', kind: 'think', status: 'completed' })
    end('end_turn')
    await turn.done()
    const step = await read(turn)
    expect(step.filter(chunk => chunk.type === 'tool-call-delta')).toHaveLength(1)
    expect(JSON.stringify(step)).not.toContain('reasoning')
    expect(step.at(-1)).toMatchObject({ reason: { kind: 'tool-calls' } })
  })

  it('sends input that arrives after the prompt ended as a further prompt', async () => {
    const { turn, sent, end } = drive()
    end('end_turn')
    await turn.done()
    turn.followUp([{ type: 'text', text: 'more' }])
    end('end_turn')
    await turn.done()
    expect(sent).toHaveLength(2)
    await read(turn)
    expect(turn.open).toBe(false)
  })

  it('queues input during a prompt and records a call once although its kind changes', async () => {
    const { turn, sent, send, end } = drive()
    send({ sessionUpdate: 'tool_call', toolCallId: 'a', title: 'A', status: 'in_progress' })
    turn.followUp([{ type: 'text', text: 'more' }])
    send({ sessionUpdate: 'tool_call_update', toolCallId: 'a', kind: 'think', status: 'completed' })
    expect(sent).toHaveLength(1)
    end('end_turn')
    await vi.waitFor(() => { expect(sent).toHaveLength(2) })
    end('end_turn')
    await turn.done()
    const chunks = [...await read(turn), ...await read(turn)]
    expect(chunks.filter(chunk => chunk.type === 'finish').map(chunk => chunk.reason.kind)).toEqual(['tool-calls', 'stop'])
  })

  it('refuses a second reader and an aborted one', async () => {
    const { turn, end } = drive()
    const aborted = new AbortController()
    aborted.abort(new Error('stop'))
    const reading = read(turn, aborted.signal)
    expect(() => { assertIdle(turn) }).toThrow(/already running/u)
    end('cancelled')
    await reading
    expect(turn.open).toBe(false)
  })
})

it('lists once, keeps commands that arrive with the session, and reports a failure', async () => {
  const connection = { options: {}, images: false, commands: [{ name: 'review', description: '' }], dispose: vi.fn(() => Promise.resolve()) }
  const onFailure = vi.fn()
  const open = vi.fn((provider: string) => provider === 'bad' ? Promise.reject(new Error('locked')) : Promise.resolve(connection))
  const catalog = new AgentCatalog({
    enabled: true, timeoutMs: 1_000, commandsMs: 60_000, open: open as never, onFailure, onChange: vi.fn(),
  })
  await Promise.all([catalog.discover('good'), catalog.discover('good'), catalog.discover('bad')])
  expect(open).toHaveBeenCalledTimes(2)
  expect(catalog.get('good')?.commands).toHaveLength(1)
  expect(onFailure).toHaveBeenCalledWith('bad', expect.any(Error))
  await catalog.dispose()
  expect(connection.dispose).toHaveBeenCalledOnce()
})
