/** Team lifecycle with driven connections, for states a real agent process reaches only by timing. */
import type { SessionUpdate } from '@agentclientprotocol/sdk'
import { expect, it, vi } from 'vitest'
import type { AcpConnection } from '../src/connection.ts'
import { AgentTeam, type TeamOptions } from '../src/team.ts'

const signal = () => new AbortController().signal
const text = (value: string): SessionUpdate => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: value } })
const call = (status: 'in_progress' | 'completed', title?: string) =>
  ({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status, ...title === undefined ? {} : { title } }) as SessionUpdate

type Prompt = (update: (value: SessionUpdate) => void, signal: AbortSignal) => Promise<string>

function setup(prompt: Prompt, extra: Partial<TeamOptions> = {}, facts = {}) {
  const connection = {
    failed: false,
    select: () => Promise.resolve(true),
    prompt: (_blocks: unknown, update: (value: SessionUpdate) => void, abort: AbortSignal) => prompt(update, abort),
    dispose: vi.fn(() => Promise.resolve()),
    ...facts,
  }
  const open = vi.fn(() => Promise.resolve<AcpConnection>(connection as never))
  const note = vi.fn()
  const team = new AgentTeam({
    caller: 'Lead', waitMs: 2_000, maxAnswerChars: 50, open, note,
    roster: () => Promise.resolve([{ provider: 'a', name: 'A', models: { current: 'm', choices: [{ id: 'm', name: 'M' }] } }]),
    ...extra,
  })
  return { team, open, note, connection }
}

it('separates text around tool use, names each finished call, and cuts long answers', async () => {
  const { team, note } = setup((update) => {
    for (const value of [text('Looking.'), call('completed'), call('completed', 'Read a'), text('Fine. '), text('x'.repeat(60))]) update(value)
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'image', data: '', mimeType: 'image/png' } })
    return Promise.resolve('end_turn')
  })
  const { text: answer } = await team.ask(['a'], 'x', false, signal())
  expect(answer).toMatch(/^## A\n\nLooking\.\n\nFine\. x+\n\[answer truncated at 50 characters\]$/u)
  expect(note.mock.calls).toEqual([['A', 'c1'], ['A', 'Read a']])
})

it('reports a model that disappeared, and replaces a failed process at the next question', async () => {
  const { team, open, connection } = setup(() => Promise.resolve('end_turn'), {}, { failed: true, select: () => Promise.resolve(false) })
  expect(await team.ask(['m'], 'x', false, signal())).toEqual({ text: '## M (A)\n\nFailed: M (A) is not offered any more.', failed: true })
  expect(connection.dispose).toHaveBeenCalledOnce()
  await team.ask(['m'], 'x', false, signal())
  expect(open).toHaveBeenCalledTimes(2)
})

it('returns at once to a caller that stopped waiting, while the agent continues', async () => {
  const { team, open } = setup(() => new Promise(() => { /* never answers */ }))
  const caller = new AbortController()
  const asking = team.ask(['a'], 'x', false, caller.signal)
  await vi.waitFor(() => { expect(open).toHaveBeenCalledOnce() })
  caller.abort()
  expect((await asking).text).toContain('Still working')
})

it('tells a waiting caller that the turn ended', async () => {
  const { team, open } = setup((_update, stopped) => new Promise((_resolve, reject) => {
    stopped.addEventListener('abort', () => { reject(stopped.reason as Error) })
  }))
  const asking = team.ask(['a'], 'x', false, signal())
  await vi.waitFor(() => { expect(open).toHaveBeenCalledOnce() })
  team.stop()
  expect(await asking).toEqual({ text: '## A\n\nFailed: The turn that asked this agent ended.', failed: true })
})

it('reports agents as working when the listing used the whole wait', async () => {
  const { team } = setup(() => new Promise(() => { /* never answers */ }), {
    waitMs: 20,
    roster: async (limit) => {
      await new Promise((resolve) => { limit.addEventListener('abort', resolve) })
      return [{ provider: 'a', name: 'A' }]
    },
  })
  expect((await team.ask(['a'], 'x', false, signal())).text).toContain('Still working')
  team.stop()
  expect((await team.wait(signal())).text).toBe('No agent is working on a task.')
})

it('starts nothing for a task stopped before its turn', async () => {
  const { team, open } = setup(() => Promise.resolve('end_turn'))
  const asking = team.ask(['a'], 'x', false, signal())
  team.stop()
  await expect(asking).rejects.toThrow('The turn that asked this agent ended.')
  expect(open).not.toHaveBeenCalled()
  expect(team.release()).toEqual([])
})
