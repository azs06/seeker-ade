import { describe, expect, it } from 'vitest'
import { agentLetters, listRows, modelKey, effortMenu, type AgentGroup } from '../src/client/rows.ts'

function group(id: string, name: string, models: readonly string[]): AgentGroup {
  return { id, name, models: models.map(model => ({ id: model, name: model })) }
}

const big = group('a', 'Agent one', Array.from({ length: 9 }, (_, index) => `m${index + 1}`))
const small = group('b', 'Other agent', ['x1', 'x2'])
const request = { agent: 'a', query: '', favorites: [], current: undefined, expanded: false }
const ids = (result: ReturnType<typeof listRows>): string[] => result.rows.map(row => row.model.id)

describe('listRows', () => {
  it('lists the first six models of a long list until it is expanded', () => {
    expect(listRows([big, small], request)).toMatchObject({ shortened: true, rows: { length: 6 } })
    expect(listRows([big, small], { ...request, expanded: true })).toMatchObject({ shortened: false, rows: { length: 9 } })
    expect(ids(listRows([big, small], { ...request, agent: 'b' }))).toEqual(['x1', 'x2'])
  })

  it('shows the complete list when it would hide one row or the model in use', () => {
    const seven = group('a', 'Agent one', ['1', '2', '3', '4', '5', '6', '7'])
    expect(listRows([seven], request).shortened).toBe(false)
    expect(ids(listRows([big], { ...request, current: modelKey('a', 'm8') }))).toHaveLength(9)
    expect(ids(listRows([big], { ...request, current: modelKey('a', 'm6') }))).toHaveLength(6)
  })

  it('searches every agent by model and agent name', () => {
    expect(ids(listRows([big, small], { ...request, query: 'x2' }))).toEqual(['x2'])
    expect(ids(listRows([big, small], { ...request, query: 'other' }))).toEqual(['x1', 'x2'])
  })

  it('lists favorites that still exist', () => {
    const favorites = [modelKey('b', 'x2'), modelKey('b', 'gone')]
    expect(ids(listRows([big, small], { ...request, agent: undefined, favorites }))).toEqual(['x2'])
  })
})

describe('agentLetters', () => {
  it('takes initials from two words or two letters from one', () => {
    expect(['Claude Code', 'pi', 'codex', 'gemini-cli', ''].map(agentLetters)).toEqual(['CC', 'Pi', 'Co', 'GC', ''])
  })
})

describe('effortMenu', () => {
  const efforts = [{ id: 'off', name: 'Off' }, { id: 'high', name: 'High' }]
  it('leaves out off on DeepSeek routes unless it is the default', () => {
    expect(effortMenu('claude-code', { efforts }).efforts).toEqual(efforts)
    expect(effortMenu('deepseek-official', { efforts }).efforts).toEqual([efforts[1]])
    expect(effortMenu('deepseek-account', { efforts, defaultEffort: 'off' }).efforts).toEqual(efforts)
  })

  it('takes the Ultracode entries together as one switch', () => {
    const plain = [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }]
    const listed = [...plain, ...['default', 'low', 'high'].map(id => ({ id: `${id}+ultracode`, name: id }))]
    expect(effortMenu('claude-code', { efforts: plain })).toEqual({ efforts: plain, ultracode: false })
    expect(effortMenu('claude-code', { efforts: listed })).toEqual({ efforts: plain, ultracode: true })
  })
})
