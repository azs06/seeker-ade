import { expect, it, vi } from 'vitest'
import { createAgentMentionSource, type ProviderModels } from '../src/client/mentions.ts'

const own = { id: 'agent', name: 'own' }
const groups: ProviderModels[] = [
  { id: 'gemini', name: 'Gemini CLI', models: [own, { id: 'neon', name: 'Neon' }, { id: 'carbon', name: 'Carbon' }] },
  { id: 'claude-code', name: 'Claude Code', models: [own, { id: 'opus', name: 'Opus 5.6' }] },
  { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'neon-chat', name: 'Neon chat' }] },
]
const source = createAgentMentionSource(() => Promise.resolve(groups))
const find = async (query: string, extra = {}, signal = new AbortController().signal) =>
  (await source.candidates({} as never, { query, signal, ...extra } as never)).map(candidate => candidate.name)

it('lists external agents first, and their models by the start of a word', async () => {
  expect(await find('')).toEqual(['gemini', 'claude-code'])
  expect(await find('neon')).toEqual(['neon:gemini'])
  expect(await find('5.6')).toEqual(['opus:claude-code'])
  expect(await find('code')).toEqual(['claude-code'])
  expect(await find('eon')).toEqual([])
})

it('leaves paths, quoted names, and superseded queries to other sources', async () => {
  expect(await find('src/neon')).toEqual([])
  expect(await find('neon', { quoted: true })).toEqual([])
  expect(await find('neon', {}, AbortSignal.abort())).toEqual([])
})

it('inserts the name that reaches the agent as written', async () => {
  const insert = { source: 'agent-model', ref: '@neon:gemini', clipboardText: '@neon:gemini' }
  const pick = vi.fn((candidate: object) => source.onPick({ candidate } as never))
  expect(pick({ name: 'neon:gemini', label: 'Neon' })).toEqual({ insert: { ...insert, label: 'Neon' } })
  expect(pick({ name: 'neon:gemini' })).toEqual({ insert: { ...insert, label: 'neon:gemini' } })
  expect(source.codec?.clipboardText('@neon:gemini')).toBe('@neon:gemini')
  expect(await source.codec?.serialize('@neon:gemini', new AbortController().signal)).toBe('@neon:gemini')
})
