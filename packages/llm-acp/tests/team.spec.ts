/** One agent asking other agents through the served tools, over the real agent loop and real subprocesses. */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import * as acp from '../src/index.ts'
import { describeRoster, findTeammate, type RosterAgent } from '../src/roster.ts'
import { teamCall } from '../src/team-call.ts'
import { TeamServer } from '../src/team-server.ts'

const fakeAgent = fileURLToPath(new URL('./fake-coding-agent.ts', import.meta.url))
const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

interface Asked { readonly toolName: string; readonly reason?: string }

/** Boot three agents of the same scripted kind; `env` applies to `helper` and `second`. */
async function boot({ env = {}, config = {}, answer = 'allowed-once' }: {
  readonly env?: Record<string, string>
  readonly config?: Partial<acp.Config>
  readonly answer?: string
} = {}) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'llm-acp-team-')))
  const ctx = new Context()
  const asked: Asked[] = []
  cleanups.push(() => { rmSync(cwd, { recursive: true, force: true }) }, async () => { await ctx.fiber.dispose() })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(LocalSubprocessRuntime)
  ctx.provide('approval')
  ctx.set('approval', {
    overrideOf: () => undefined,
    request: ({ toolName, reason }: Asked) => {
      asked.push({ toolName, ...reason === undefined ? {} : { reason } })
      return Promise.resolve(toolName.startsWith('Lead') ? 'allowed-once' : answer)
    },
  } as never)
  const route = (provider: string, name: string, extra = {}) =>
    ({ provider, name, command: process.execPath, args: [fakeAgent], env: extra })
  await ctx.plugin(acp, acp.Config({
    agents: [route('lead', 'Lead'), route('helper', 'Helper', env), route('second', 'Second', env)],
    toolAnnounceDelayMs: 5_000,
    ...config,
  } as acp.Config))
  const harness = await mountAgentLoopTestHarness(ctx)
  const agent = await harness.create(brandString<SessionId>('session'), { provider: 'lead', model: 'agent' }, { cwd })
  return { ctx, cwd, agent, asked }
}

const idle = (agent: Agent) => vi.waitFor(() => { expect(agent.status).toBe('idle') }, { timeout: 15_000, interval: 10 })
const send = (agent: Agent, text: string): void => {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
}
const tool = (name: string, args: object = {}): string => `tool ${name} ${JSON.stringify(args)};`

/** Send a message and return the results of the calls it caused. */
async function run(agent: Agent, text: string): Promise<string[]> {
  const before = results(agent).length
  send(agent, text)
  await idle(agent)
  return results(agent).slice(before)
}

const results = (agent: Agent): string[] => agent.session.deriveMessages().flatMap(message => message.role === 'tool'
  ? [message.content.flatMap(item => item.type === 'text' ? [item.text] : []).join('').replace(/^Error: /u, '')]
  : [])
const log = (agent: Agent): string => JSON.stringify(agent.session.deriveMessages())

// Each test starts several agent processes.
describe('agents asking agents', { timeout: 30_000 }, () => {
  it('gives several agents one task and returns their answers together', async () => {
    const { agent, asked } = await boot()
    const [answer = ''] = await run(agent, tool('ask_agents', { agents: ['@helper', 'large:second', 'Helper'], task: 'review a.ts' }))
    expect(answer.match(/^## .*$/gmu)).toEqual(['## Helper', '## LARGE (Second)'])
    expect(answer).toContain('Lead, another coding agent working in this directory, asks for your help. Do not change any file.')
    expect(answer).toContain('"model":"large"')
    expect(asked).toEqual([{ toolName: 'Lead: other', reason: 'Ask @helper, @large:second, @Helper' }])
    expect(log(agent)).toContain('Ask @helper, @large:second, @Helper')
  })

  it('shows what the agents do, and continues their conversation when asked again', async () => {
    const { agent } = await boot()
    await run(agent, tool('ask_agents', { agents: ['helper'], task: 'work' }))
    expect(log(agent)).toContain('> Helper: Run tests')
    const [again = ''] = await run(agent, tool('ask_agents', { agents: ['helper'], task: 'fixed, look again' }))
    expect(again).toContain('"prompts":2')
  })

  it('declines file changes unless the task allows them, and otherwise asks the person by the agent\'s name', async () => {
    const { agent, asked } = await boot()
    const [denied = ''] = await run(agent, tool('ask_agents', { agents: ['helper'], task: 'ask' }))
    expect(denied).toContain('"permission":"no"')
    expect(asked).toHaveLength(1)
    const [allowed = ''] = await run(agent, tool('ask_agents', { agents: ['helper'], task: 'ask', may_edit: true }))
    expect(allowed).toContain('"permission":"yes"')
    expect(allowed).toContain('You may change files in this directory.')
    expect(asked.at(-1)).toEqual({ toolName: 'Helper: edit', reason: 'Edit b.ts' })
  })

  it('reports slow agents as working, refuses a second task, and collects the answer later without asking', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'llm-acp-go-')))
    cleanups.push(() => { rmSync(dir, { recursive: true, force: true }) })
    const go = join(dir, 'go')
    const { agent, asked } = await boot({ env: { FAKE_GO: go }, config: { teamWaitMs: 1_500 } })
    const ask = tool('ask_agents', { agents: ['helper'], task: 'slow' })
    send(agent, `${ask} ${ask} ${`${tool('wait_for_agents')} `.repeat(20)}`)
    await vi.waitFor(() => { expect(log(agent)).toContain('still working on an earlier task') }, { timeout: 15_000 })
    writeFileSync(go, '')
    await idle(agent)
    const [first, second, ...later] = results(agent)
    expect(first).toContain('Still working. Call wait_for_agents')
    expect(second).toContain('Helper is still working on an earlier task')
    expect(later.filter(line => line.includes('"prompts":1'))).toHaveLength(1)
    expect(later.at(-1)).toBe('No agent is working on a task.')
    expect(asked).toHaveLength(2)
  })

  it('stops the agents when the turn ends, and lets them be asked again', async () => {
    const { agent, asked, ctx } = await boot({ config: { discoverModels: false } })
    const spawn = vi.spyOn(ctx.subprocess, 'spawn')
    send(agent, tool('ask_agents', { agents: ['helper'], task: 'hold' }))
    // The first process is the asking agent, the second the asked one.
    await vi.waitFor(() => { expect([asked.length, spawn.mock.calls.length]).toEqual([1, 2]) }, { timeout: 15_000 })
    agent.cancel({ kind: 'user' })
    await idle(agent)
    const answers = await run(agent, tool('ask_agents', { agents: ['helper'], task: 'hello' }))
    expect(answers.at(-1)).toContain('hello')
  })

  it('reports unknown names, refusals, empty answers, and agents that cannot start', async () => {
    const { agent } = await boot({ config: { maxToolOutputChars: 40 } })
    expect(await run(agent, tool('ask_agents', { agents: ['nobody'], task: 'x' }))).toEqual([expect.stringMatching(/^No agent offers "nobody"/u)])
    expect(await run(agent, tool('ask_agents', { agents: ['helper'], task: 'refuse' }))).toEqual([expect.stringMatching(/Failed: Helper refused/u)])
    expect(await run(agent, tool('ask_agents', { agents: ['helper'], task: 'silent' }))).toEqual([expect.stringMatching(/Finished without/u)])
    const locked = await boot({ env: { FAKE_LOCKED: '1' } })
    const [failed = ''] = await run(locked.agent, tool('ask_agents', { agents: ['helper'], task: 'x' }))
    expect(failed).toMatch(/^## Helper\n\nFailed: /u)
  })

  it('lists agents and matching models', async () => {
    const { agent, asked } = await boot()
    const [all, matching] = await run(agent, `${tool('list_agents')} ${tool('list_agents', { search: 'larg' })}`)
    expect(all).toContain('@helper (Helper): uses LARGE; offers 2 models')
    expect(matching).toContain('@second (Second): @large:second — LARGE')
    expect(asked).toEqual([])
  })

  it('accepts no task after the turn ended', async () => {
    const address = vi.spyOn(TeamServer.prototype, 'address')
    cleanups.push(() => { address.mockRestore() })
    const { agent } = await boot()
    await run(agent, 'hello')
    const tools = address.mock.calls[0]?.[1]
    await expect((async () => tools?.ask(['helper'], 'x', false, new AbortController().signal))()).rejects.toThrow('only while the Session is answering')
  })

  it('offers no tools when teamwork is off', async () => {
    const { agent } = await boot({ config: { teamwork: false } })
    expect(await run(agent, tool('list_agents'))).toEqual(['no tool server'])
  })
})

describe('names', () => {
  const select = (current: string, ...choices: [string, string, string?][]) =>
    ({ current, choices: choices.map(([id, name, description]) => ({ id, name, ...description === undefined ? {} : { description } })) })
  const roster: RosterAgent[] = [
    { provider: 'claude-code', name: 'Claude Code', models: select('default', ['default', 'Default', 'Opus 5.6'], ['sonnet', 'Sonnet', 'Sonnet 5.6'], ['fable', 'Fable 5.2']) },
    { provider: 'codex', name: 'Codex', models: select('gpt-6', ['gpt-6-mini', 'GPT-6 mini'], ['gpt-6', 'GPT-6']) },
    { provider: 'gemini', name: 'Gemini CLI', models: select('auto', ['neon', 'Neon'], ['carbon', 'Carbon']) },
    { provider: 'opencode', name: 'opencode', models: select('x', ['lab/neon', 'Lab/Neon']) },
    { provider: 'pi', name: 'pi' },
  ]

  it.each([
    ['@Neon', 'gemini', 'neon'],
    ['Fable 5.2', 'claude-code', 'fable'],
    ['@sonnet-5.6', 'claude-code', 'sonnet'],
    ['@opus', 'claude-code', undefined],
    ['@GPT', 'codex', 'gpt-6'],
    ['neon:opencode', 'opencode', 'lab/neon'],
    ['@claude code', 'claude-code', undefined],
    ['@pi', 'pi', undefined],
  ])('finds %s', (name, provider, model) => {
    const found = findTeammate(roster, name)
    expect([found?.provider, found?.model]).toEqual([provider, model])
  })

  it.each(['', '@', 'missing', 'neon:pi', 'neon:missing'])('finds nothing for "%s"', (name) => {
    expect(findTeammate(roster, name)).toBeUndefined()
  })

  it('describes unknown listings and agents without a match', () => {
    expect(describeRoster(roster).split('\n').at(-1)).toBe('@pi (pi): models not known; ask it by this name')
    expect(describeRoster(roster)).toContain('@gemini (Gemini CLI): uses its default model; offers 2 models')
    expect(describeRoster(roster, 'neon')).toContain('@codex (Codex): no matching model')
  })
})

it('recognizes only complete team tool titles', () => {
  expect(teamCall('teammates: ask_agents', { arguments: { agents: ['opus', 1] } })?.title).toBe('Ask @opus')
  expect(teamCall('mcp__teammates__ask_agents', undefined)?.title).toBe('Ask other agents')
  expect(teamCall('wait_for_agents (teammates MCP Server)', undefined)?.asks).toBe(false)
  expect(teamCall('MCP Tool ask_agents', { ServerName: 'teammates', ToolName: 'ask_agents', Arguments: { agents: ['codex'] } }))
    .toEqual({ title: 'Ask @codex', asks: true })
  expect(teamCall('MCP Tool list_agents', { ServerName: 'teammates', ToolName: 'list_agents', Arguments: {} }))
    .toEqual({ title: 'List other agents', asks: false })
  expect(teamCall('MCP Tool wait_for_agents', { ServerName: 'other', ToolName: 'wait_for_agents' })).toBeUndefined()
  expect(teamCall('rm -rf x # teammates: wait_for_agents', undefined)).toBeUndefined()
  expect(teamCall(undefined, undefined)).toBeUndefined()
})

it('refuses callers without a Session\'s secret, also after the Session closed', async () => {
  const server = new TeamServer()
  cleanups.push(() => server.dispose())
  const address = await server.address('s', {} as never)
  if (!('url' in address)) throw new Error('expected an HTTP address')
  const call = (value: string) => fetch(address.url, { method: 'POST', headers: { authorization: value }, body: '{}' })
  expect(new URL(address.url).hostname).toBe('127.0.0.1')
  expect((await call('Bearer guess')).status).toBe(401)
  expect((await fetch(address.url, { method: 'POST', body: '{}' })).status).toBe(401)
  const secret = address.headers[0]?.value ?? ''
  expect((await call(secret)).status).not.toBe(401)
  server.remove('s')
  expect((await call(secret)).status).toBe(401)
})
