/** Agent turns recorded by the production agent loop over a scripted coding agent. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent, AgentOptions } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, ReasoningEffortId, ToolResultMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import * as acp from '../src/index.ts'
import { AcpAgentAdapter } from '../src/adapter.ts'
import { followRoute, agentTool } from '../src/tool.ts'
import { AGENT_TOOL, readAgentTool } from '../src/card.ts'

const fakeAgent = fileURLToPath(new URL('./fake-coding-agent.ts', import.meta.url))
const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

interface Setup {
  readonly env?: Record<string, string>
  readonly config?: Partial<acp.Config>
  readonly provide?: Record<string, unknown>
}

/** Boot the production loop with one fake agent route. */
async function boot({ env = {}, config = {}, provide = {} }: Setup = {}) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'llm-acp-turn-')))
  const ctx = new Context()
  cleanups.push(() => { rmSync(cwd, { recursive: true, force: true }) }, async () => { await ctx.fiber.dispose() })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(CommandRuntime)
  for (const [key, value] of Object.entries(provide)) {
    ctx.provide(key)
    ctx.set(key as never, value as never)
  }
  await ctx.plugin(acp, acp.Config({
    agents: ['fake', 'other'].map(provider => ({ provider, name: `Agent ${provider}`, command: process.execPath, args: [fakeAgent], env })),
    discoverModels: false,
    // Longer than any pause between two updates, so a call is recorded only with its final title.
    toolAnnounceDelayMs: 5_000,
    ...config,
  } as acp.Config))
  const harness = await mountAgentLoopTestHarness(ctx)
  const create = (id = 'session', options: AgentOptions = { provider: 'fake', model: 'agent' }) =>
    harness.create(brandString<SessionId>(id), options, { cwd })
  return { ctx, cwd, create }
}

const say = (text: string, extra: ContentBlock[] = []) => createUserMessage({
  content: [{ type: 'text', text }, ...extra as never[]], source: { kind: 'user' },
})

async function turn(agent: Agent, text: string, extra?: ContentBlock[]): Promise<void> {
  agent.followup(say(text, extra))
  await idle(agent)
}
const idle = (agent: Agent) => vi.waitFor(() => { expect(agent.status).toBe('idle') }, { timeout: 15_000, interval: 10 })

const resultLine = ({ isError, content }: ToolResultMessage): string =>
  `result${isError === true ? ' (error)' : ''}: ${content.flatMap(item => item.type === 'text' ? [item.text] : []).join('')}`

/**
 * Readable transcript in log order, with each result directly after its call:
 * whether two calls share a step depends on when their updates arrive.
 */
function transcript(agent: Agent): string[] {
  const messages = agent.session.deriveMessages()
  const results = new Map(messages.flatMap(message => message.role === 'tool'
    ? [[message.toolCallId, resultLine(message)]] as const
    : []))
  return messages.flatMap(message => message.content.flatMap((block): string[] => {
    if (message.role !== 'assistant') return []
    if (block.type === 'text' || block.type === 'reasoning') return [`${block.type}: ${block.text.trim()}`]
    if (block.type === 'tool-call') return [`call: ${block.name} ${block.arguments}`, results.get(block.id) ?? 'no result']
    return []
  }))
}

/** Settings and prompt facts the fake agent reports in its closing text. */
function report(agent: Agent): Record<string, unknown> {
  const last = transcript(agent).findLast(line => line.startsWith('text: {'))
  return JSON.parse((last ?? 'text: {}').slice('text: '.length)) as Record<string, unknown>
}

describe('agent turns', () => {
  it('records reads, commands, and edits as tool calls inside one remote prompt', async () => {
    const { create, cwd } = await boot()
    const agent = await create()
    await turn(agent, 'work')
    const path = `${cwd}/a.ts`
    expect(transcript(agent).map(line => line.replace(/^text: \{.*/u, 'text: {report}'))).toEqual([
      'reasoning: looking',
      `call: ${AGENT_TOOL} ${JSON.stringify({ kind: 'read', title: 'Read a.ts', paths: [path] })}`,
      'result: const a = 1',
      'text: Now testing.',
      `call: ${AGENT_TOOL} ${JSON.stringify({ kind: 'execute', title: 'Run tests', command: 'npm test' })}`,
      'result: ok 1',
      `call: ${AGENT_TOOL} ${JSON.stringify({ kind: 'edit', title: 'Edit a.ts', paths: [path] })}`,
      `result: Changed ${path}`,
      'text: {report}',
    ])
    expect(report(agent)).toMatchObject({ prompts: 1 })
    const outcomes = agent.session.snapshotEvents().flatMap(event => event.type === 'tool/result' ? [readAgentTool(event.data.meta)] : [])
    expect(outcomes[1]).toMatchObject({ command: 'npm test', exitCode: 0 })
    expect(outcomes[2]?.diffs).toEqual([{ path, oldText: 'const a = 1', newText: 'const a = 2' }])
  })

  it('shows a subagent\'s activity before its finished call, and a repeated plan once', async () => {
    const { create } = await boot()
    const agent = await create()
    await turn(agent, 'delegate')
    expect(transcript(agent).slice(0, -1)).toEqual([
      'reasoning: > think: Explore',
      `call: ${AGENT_TOOL} {"kind":"read","title":"Nested read"}`,
      'result: Finished with no output.',
      `call: ${AGENT_TOOL} {"kind":"think","title":"Explore"}`,
      'result: found it',
    ])
    await turn(agent, 'plan')
    expect(transcript(agent).filter(line => line.includes('"kind":"plan"'))).toHaveLength(1)
    expect(transcript(agent)).toContain('result: [in_progress] one')
  })

  it('records a failed call and lets the agent continue', async () => {
    const { create } = await boot()
    const agent = await create()
    await turn(agent, 'fail')
    expect(transcript(agent).find(line => line.startsWith('result'))).toMatch(/^result \(error\): .*boom/u)
    expect(report(agent)).toMatchObject({ prompts: 1 })
  })

  it('attaches a permission question to the recorded call and prefers a one-time answer', async () => {
    const asked: Record<string, unknown>[] = []
    const { create } = await boot({
      provide: { approval: { overrideOf: () => undefined, request: (request: Record<string, unknown>) => { asked.push(request); return Promise.resolve('allowed-once') } } },
    })
    const agent = await create()
    await turn(agent, 'ask')
    const call = agent.session.deriveMessages().flatMap(message => message.content).find(block => block.type === 'tool-call')
    expect(asked).toMatchObject([{ toolName: 'Agent fake: edit', reason: 'Edit b.ts', callId: call?.id }])
    expect(report(agent)).toMatchObject({ permission: 'yes' })
  })

  it.each([
    ['danger-full-access', 'never', 'yes'],
    ['workspace-write', 'never', 'no'],
    ['danger-full-access', 'ask', 'no'],
  ])('answers without asking only under full access: %s with %s', async (mode, policy, permission) => {
    const { create } = await boot({
      provide: {
        approval: { overrideOf: () => policy, request: () => Promise.resolve('rejected') },
        sandboxPolicy: { resolve: () => ({ mode }) },
      },
    })
    const agent = await create()
    await turn(agent, 'ask')
    expect(report(agent)).toMatchObject({ permission })
  })

  it('stops the remote turn with the harness turn and stays usable', async () => {
    const { create } = await boot()
    const agent = await create()
    agent.followup(say('hold'))
    await vi.waitFor(() => { expect(agent.session.snapshotEvents().some(event => event.type === 'tool/call')).toBe(true) }, { timeout: 15_000 })
    agent.cancel({ kind: 'user' })
    await idle(agent)
    await turn(agent, 'again')
    expect(report(agent)).toMatchObject({ prompts: 2, text: 'again' })
  })

  it('replaces an agent that ignores cancellation', async () => {
    const { create } = await boot({ env: { FAKE_DEAF: '1' }, config: { cancelGraceMs: 50, disposeEofGraceMs: 50 } })
    const agent = await create()
    agent.followup(say('hold'))
    await vi.waitFor(() => { expect(agent.session.snapshotEvents().some(event => event.type === 'tool/call')).toBe(true) }, { timeout: 15_000 })
    agent.cancel({ kind: 'user' })
    await idle(agent)
    await turn(agent, 'again')
    expect(report(agent)).toMatchObject({ prompts: 1 })
  })

  it('sends steering after the running prompt within the same turn', async () => {
    const go = join(realpathSync(tmpdir()), `llm-acp-go-${process.pid}`)
    cleanups.push(() => { rmSync(go, { force: true }) })
    const { create } = await boot({ env: { FAKE_GO: go } })
    const agent = await create()
    agent.followup(say('slow'))
    await vi.waitFor(() => { expect(agent.session.snapshotEvents().some(event => event.type === 'tool/call')).toBe(true) }, { timeout: 15_000 })
    agent.steer(say('also this'))
    writeFileSync(go, '')
    await idle(agent)
    expect(report(agent)).toMatchObject({ prompts: 2, text: 'also this' })
    expect(agent.session.snapshotEvents().filter(event => event.type === 'turn/start')).toHaveLength(1)
  })

  it.each([['session/resume', {}], ['session/load', { FAKE_LEGACY: '1' }]])('restores the remote session through %s, but only for the same Session', async (_method, extra) => {
    const store = join(realpathSync(mkdtempSync(join(tmpdir(), 'llm-acp-store-'))), 'sessions')
    cleanups.push(() => { rmSync(join(store, '..'), { recursive: true, force: true }) })
    const { ctx, create } = await boot({ env: { FAKE_STORE: store, ...extra } })
    const agent = await create()
    await turn(agent, 'first')
    const messages = [...agent.session.deriveMessages()]
    const ask = async (sessionId: string) => {
      const chunks: string[] = []
      ctx.agents.get(brandString<SessionId>(sessionId))
      for await (const chunk of ctx.llm.stream({ provider: 'fake', model: 'agent', sessionId: brandString<SessionId>(sessionId), messages: [...messages, say('second')] })) {
        if (chunk.type === 'text-delta') chunks.push(chunk.text)
      }
      return JSON.parse(chunks.join('')) as Record<string, unknown>
    }
    await create('fork')
    expect(await ask('fork')).toMatchObject({ resumed: false, text: expect.stringMatching(/^Earlier conversation.*second$/su) as string })
    // Emitting the disposal ends the remote process while the test keeps the agent addressable.
    ctx.emit(agent as never, 'agent/disposed', { agent } as never)
    // The strict JSON read also shows that messages replayed by the agent are not repeated.
    expect(await ask('session')).toMatchObject({ resumed: true, text: 'second' })
    writeFileSync(store, '')
    ctx.emit(agent as never, 'agent/disposed', { agent } as never)
    expect(await ask('session')).toMatchObject({ resumed: false })
    expect(existsSync(store) && readFileSync(store, 'utf8')).toContain('remote-')
  })

  it('tells a route what another route answered since its last reply', async () => {
    const { create } = await boot()
    const agent = await create()
    await turn(agent, 'one')
    agent.model.select({ provider: 'other', model: 'agent' })
    await turn(agent, 'two')
    expect(report(agent)['text']).toMatch(/User: one[\s\S]*\|two$/u)
    agent.model.select({ provider: 'fake', model: 'agent' })
    await turn(agent, 'three')
    const { prompts, text } = report(agent)
    expect(prompts).toBe(2)
    expect(text).toMatch(/^Earlier conversation[\s\S]*User: two[\s\S]*\|three$/u)
    expect(String(text).startsWith('Earlier conversation in this session, for context:\n\nUser: two')).toBe(true)
  })
})

describe('agent_tool', () => {
  const exec = (signal = new AbortController().signal) => ({ agent: { id: 's' }, callId: 'c', signal }) as never
  const settled = (failure?: string) => ({ call: { settled: Promise.resolve({ outcome: { kind: 'read', title: 'R' }, text: '', failure }) } })

  it('fails when no live agent owns the call, and when the agent failed or stopped', async () => {
    const cancel = vi.fn()
    const over = (live?: object) => agentTool({ liveCall: () => live === undefined ? undefined : { ...live, cancel } as never })
    const args = { kind: 'read', title: 'R' }
    await expect(over().execute(args, exec())).rejects.toMatchObject({ code: 'AGENT_TOOL_UNAVAILABLE' })
    await expect(over().execute(args, { callId: 'c', signal: new AbortController().signal } as never)).rejects.toMatchObject({ code: 'AGENT_TOOL_UNAVAILABLE' })
    await expect(over(settled('failed')).execute(args, exec())).rejects.toMatchObject({ code: 'AGENT_TOOL_FAILED' })
    await expect(over(settled('stopped')).execute(args, exec())).rejects.toMatchObject({ code: 'AGENT_TOOL_STOPPED' })
    await expect(over(settled()).execute(args, exec(AbortSignal.abort(new Error('halt'))))).rejects.toThrow('halt')
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('finds no live call in a Session without a turn', () => {
    const adapter = new AcpAgentAdapter(new Context(), acp.Config({ agents: [{ provider: 'fake', name: 'F', command: 'x' }] } as acp.Config))
    expect(adapter.liveCall('none', ToolCallId('c'))).toBeUndefined()
  })

  it('records no card facts for an unreadable result', () => {
    const { output } = agentTool({ liveCall: () => undefined })
    const facts = (value: object | string) => output.presentationMeta?.({}, value as never)
    expect([facts('text'), facts({}), facts({ outcome: { kind: 'x' } })]).toEqual([null, null, { kind: 'x' }])
  })

  it('checks agents that exist at load and ignores events of Sessions without one', () => {
    const check = vi.fn()
    const listeners = new Map<string, (...args: unknown[]) => void>()
    followRoute({
      on: (name: string, listener: (...args: unknown[]) => void) => { listeners.set(name, listener) },
      agents: { list: () => ['present'], get: () => undefined },
    } as never, check)
    listeners.get('session/event')?.({ id: 'gone' }, { type: 'model/selection' })
    expect(check.mock.calls).toEqual([['present']])
  })
})

describe('agent settings', () => {
  /** Alternates between a full and a reduced offer with every new process. */
  const alternating = () => {
    const file = join(realpathSync(mkdtempSync(join(tmpdir(), 'llm-acp-alt-'))), 'flag')
    cleanups.push(() => { rmSync(join(file, '..'), { recursive: true, force: true }) })
    return { FAKE_ALTERNATE: file }
  }
  const command = (ctx: Context, agent: Agent, line: string) => ctx.commands.execute(agent, line, [], new AbortController().signal)
  const listed = (ctx: Context, count: number) =>
    vi.waitFor(async () => { expect(await ctx.llm.listModels('fake')).toHaveLength(count) }, { timeout: 15_000 })

  it('fails the turn when the agent no longer offers the chosen model or mode', async () => {
    const { ctx, create } = await boot({ env: alternating(), config: { discoverModels: true } })
    await listed(ctx, 3)
    const agent = await create('session', { provider: 'fake', model: 'large' })
    await turn(agent, 'x')
    expect(JSON.stringify(agent.session.snapshotEvents())).toContain('does not offer model')
    // The refused Session's reduced offer is what the route shows now.
    expect(JSON.stringify(await command(ctx, agent, '/mode'))).toContain('has not offered any modes')
    const second = await create('second')
    await turn(second, 'switch')
    expect(report(second)).toMatchObject({ mode: 'plan' })
    expect(JSON.stringify(await command(ctx, agent, '/mode plan'))).toContain('did not switch modes')
    const third = await create('third')
    await command(ctx, third, '/mode plan')
    await turn(third, 'x')
    expect(JSON.stringify(third.session.snapshotEvents())).toContain('does not offer mode')
    await command(ctx, second, '/mode default')
    const reduced = await create('fourth')
    await turn(reduced, 'x')
    const last = await create('fifth')
    await turn(last, 'switch')
  })

  it('accepts a stored model while the agent cannot be listed', async () => {
    const { ctx } = await boot({ env: { FAKE_LOCKED: '1' }, config: { discoverModels: true } })
    expect(await ctx.llm.resolveModelInfo('fake', 'large')).toMatchObject({ id: 'large', name: 'large' })
  })

  it.each<[string, Record<string, string>, RegExp]>([
    ['quotes the output of an agent that crashes', { FAKE_CRASH: 'cannot find its settings' }, /^llm-acp: F did not list its models.*: cannot find its settings$/],
    ['names the error of an agent that refuses a session', { FAKE_LOCKED: '1' }, /^llm-acp: F did not list its models.*: Authentication required$/],
  ])('%s in one listing warning', async (_, env, reason) => {
    const { ctx } = await boot({ env })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => { /* asserted below */ })
    cleanups.push(() => { warn.mockRestore() })
    const spawn = vi.fn((spec: SubprocessSpawnSpec) => ctx.subprocess.spawn(spec))
    const adapter = new AcpAgentAdapter(
      { get: () => undefined, subprocess: { spawn } } as never,
      acp.Config({ agents: [{ provider: 'fake', name: 'F', command: process.execPath, args: [fakeAgent], env }] } as acp.Config),
    )
    await adapter.listModels('fake')
    await vi.waitFor(() => { expect(warn).toHaveBeenCalledOnce() }, { timeout: 10_000 })
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(reason))
    expect(spawn.mock.calls[0]?.[0].stdio.stderr).not.toBe('inherit')
    await adapter.dispose()
  })

  it('shows the error output of a Session agent without its unknown-message lines', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    cleanups.push(() => { write.mockRestore() })
    const output = 'first\nUnexpected case: {"type":"system","detail":"private"}\nUnexpected case: disk full\nlast'
    const { ctx, create } = await boot({ env: { FAKE_STDERR: output } })
    await turn(await create(), 'hello')
    // The last line has no line break, so it is complete only once the agent exits.
    await ctx.fiber.dispose()
    const shown = () => write.mock.calls.map(([text]) => String(text)).join('')
    await vi.waitFor(() => { expect(shown()).toContain('last\n') })
    expect(shown()).toContain('first\nUnexpected case: disk full\nlast\n')
    expect(shown()).not.toContain('private')
  })

  it('stops waiting for a listing when the call is aborted, and stops the listing on unload', async () => {
    const { ctx } = await boot({ env: { FAKE_STALL: '1' }, config: { discoverModels: true } })
    const abort = new AbortController()
    const call = ctx.llm.prepareCall({ provider: 'fake', model: 'agent' }, abort.signal)
    abort.abort(new Error('halt'))
    await expect(call).rejects.toThrow('halt')
  })

  it('removes an agent\'s commands when its Session leaves the route, and keeps existing ones', async () => {
    const { ctx, create } = await boot()
    const own = { name: 'compact', description: 'Harness command', handler: () => ({ kind: 'success' as const }) }
    ctx.effect(() => ctx.commands.register(own))
    const names = (agent: Agent) => ctx.commands.list(agent).map(item => item.name)
    const elsewhere = await create('elsewhere', { provider: 'other', model: 'agent' })
    const agent = await create()
    await turn(agent, 'x')
    await vi.waitFor(() => { expect(names(agent)).toContain('review') })
    expect(ctx.commands.list(agent).find(item => item.name === 'compact')?.description).toBe('Harness command')
    expect(names(elsewhere)).not.toContain('review')
    agent.model.select({ provider: 'unrelated', model: 'm' })
    await vi.waitFor(() => { expect(names(agent)).toEqual(['compact']) })
  })

  it('abandons a starting agent when its Session closes', async () => {
    const { ctx, create } = await boot({ env: { FAKE_STALL: '1' } })
    const agent = await create()
    const spawn = vi.spyOn(ctx.subprocess, 'spawn')
    agent.followup(say('x'))
    await vi.waitFor(() => { expect(spawn).toHaveBeenCalled() })
    ctx.emit(agent as never, 'agent/disposed', { agent } as never)
    agent.cancel({ kind: 'user' })
    await idle(agent)
    expect(report(agent)).toEqual({})
  })

  it('refuses /mode on another provider', async () => {
    const { ctx, create } = await boot()
    const agent = await create()
    await turn(agent, 'x')
    agent.model.select({ provider: 'unrelated', model: 'm' })
    // The command of the former route may still be registered at this instant.
    const answer = await command(ctx, agent, '/mode plan')
    expect(JSON.stringify(answer ?? 'has not offered any modes')).toContain('has not offered any modes')
  })

  it('starts over when the agent can restore nothing', async () => {
    const { ctx, create } = await boot({ env: { FAKE_LEGACY: 'none' } })
    const agent = await create()
    await turn(agent, 'first')
    ctx.emit(agent as never, 'agent/disposed', { agent } as never)
    await turn(agent, 'second')
    expect(report(agent)).toMatchObject({ prompts: 1, resumed: false, text: expect.stringContaining('User: first') as string })
  })

  it('stops the agent when its Session closes mid-turn', async () => {
    const { ctx, create } = await boot()
    const agent = await create()
    agent.followup(say('hold'))
    await vi.waitFor(() => { expect(agent.session.snapshotEvents().some(event => event.type === 'tool/call')).toBe(true) }, { timeout: 15_000 })
    ctx.emit(agent as never, 'agent/disposed', { agent } as never)
    await idle(agent)
    expect(transcript(agent).some(line => line.startsWith('result (error)'))).toBe(true)
  })

  it('lists models after a background session and applies the chosen model and effort', async () => {
    const { ctx, create } = await boot({ config: { discoverModels: true, discoveryCommandsMs: 200 } })
    expect((await ctx.llm.listModels('fake')).map(model => model.id)).toEqual(['agent'])
    await vi.waitFor(async () => {
      expect((await ctx.llm.listModels('fake')).map(model => model.id)).toEqual(['agent', 'large', 'small'])
    }, { timeout: 15_000 })
    const [own] = await ctx.llm.listModels('fake')
    expect(own).toMatchObject({ name: 'LARGE', badge: { text: { en: 'Default' } } })
    expect((await ctx.llm.resolveModelInfo('fake', 'agent')).reasoning?.defaultEffort).toBe('medium')
    const info = await ctx.llm.resolveModelInfo('fake', 'large')
    expect(info.reasoning?.defaultEffort).toBeUndefined()
    expect(info).toMatchObject({ name: 'LARGE', inputModalities: ['text', 'image'], reasoning: { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }] } })
    const agent = await create('session', { provider: 'fake', model: 'large', reasoningEffort: brandString<ReasoningEffortId>('high') })
    await turn(agent, 'x')
    expect(report(agent)).toMatchObject({ model: 'large', effort: 'high' })
    agent.model.select({ provider: 'fake', model: 'agent' })
    await turn(agent, 'y')
    expect(report(agent)).toMatchObject({ model: 'default', effort: 'medium' })
    // One Session's choices never change what the agent's own entry shows.
    expect((await ctx.llm.listModels('fake'))[0]?.name).toBe('LARGE')
    expect((await ctx.llm.resolveModelInfo('fake', 'agent')).reasoning?.defaultEffort).toBe('medium')
    await expect(ctx.llm.prepareCall({ provider: 'fake', model: 'missing' })).rejects.toThrow(/does not offer model "missing"/u)
  })

  it('returns a restored session to the agent\'s own model and effort when its own entry is selected', async () => {
    const store = join(realpathSync(mkdtempSync(join(tmpdir(), 'llm-acp-store-'))), 'sessions')
    cleanups.push(() => { rmSync(join(store, '..'), { recursive: true, force: true }) })
    const { ctx, create } = await boot({ env: { FAKE_STORE: store, FAKE_KEPT: '1' } })
    const agent = await create()
    await turn(agent, 'first')
    const messages = [...agent.session.deriveMessages(), say('second')]
    ctx.emit(agent as never, 'agent/disposed', { agent } as never)
    let text = ''
    for await (const chunk of ctx.llm.stream({ provider: 'fake', model: 'agent', sessionId: agent.id, messages })) {
      if (chunk.type === 'text-delta') text += chunk.text
    }
    expect(JSON.parse(text)).toMatchObject({ resumed: true, model: 'default', effort: 'medium' })
    // The restored session's earlier choice is not taken for the agent's own.
    expect((await ctx.llm.resolveModelInfo('fake', 'agent')).reasoning?.defaultEffort).toBe('medium')
  })

  it('keeps the default entry when the agent refuses a session', async () => {
    const { ctx } = await boot({ env: { FAKE_LOCKED: '1' }, config: { discoverModels: true } })
    await ctx.llm.listModels('fake')
    const prepared = await ctx.llm.prepareCall({ provider: 'fake', model: 'agent' })
    expect(prepared.config.model).toBe('agent')
    expect((await ctx.llm.listModels('fake')).map(model => model.id)).toEqual(['agent'])
  })

  it('offers modes and the agent\'s own commands to its Sessions only', async () => {
    const { ctx, create } = await boot()
    const agent = await create()
    const names = (target: Agent) => ctx.commands.list(target).map(command => command.name)
    const run = async (line: string) => (await ctx.commands.execute(agent, line, [], new AbortController().signal))
    expect(names(agent)).toContain('mode')
    await turn(agent, 'x')
    await vi.waitFor(() => { expect(names(agent)).toContain('review') })
    expect(names(agent)).not.toContain('plugin:tool')
    expect(JSON.stringify(await run('/mode'))).toContain('● default')
    expect(JSON.stringify(await run('/mode nope'))).toContain('Unknown mode')
    await run('/mode plan')
    await run('/review src')
    await idle(agent)
    expect(report(agent)).toMatchObject({ mode: 'plan', text: '/review src' })
    const plain = await create('plain', { provider: 'elsewhere', model: 'm' })
    expect(names(plain)).not.toContain('mode')
  })

  it('switches modes of an agent without configuration options, now or at the next prompt', async () => {
    const { ctx, create } = await boot({ env: { FAKE_LEGACY: '1' } })
    const agent = await create()
    const run = (line: string) => ctx.commands.execute(agent, line, [], new AbortController().signal)
    expect(JSON.stringify(await run('/mode'))).toContain('has not offered any modes')
    await turn(agent, 'x')
    expect(JSON.stringify(await run('/mode'))).toContain('Plan first')
    await run('/mode Plan')
    await turn(agent, 'y')
    expect(report(agent)).toMatchObject({ mode: 'plan' })
    const other = await create('second')
    await ctx.commands.execute(other, '/mode plan', [], new AbortController().signal)
    await turn(other, 'z')
    expect(report(other)).toMatchObject({ prompts: 1, mode: 'plan' })
  })

  it('follows a mode the agent changes itself', async () => {
    const { ctx, create } = await boot()
    const agent = await create()
    await turn(agent, 'switch')
    expect(JSON.stringify(await ctx.commands.execute(agent, '/mode', [], new AbortController().signal))).toContain('● plan')
  })

  it('keeps the agent\'s effort when the chosen model accepts none', async () => {
    const { ctx, create } = await boot({ config: { discoverModels: true } })
    await vi.waitFor(async () => { expect(await ctx.llm.listModels('fake')).toHaveLength(3) }, { timeout: 15_000 })
    const agent = await create('session', { provider: 'fake', model: 'small', reasoningEffort: brandString<ReasoningEffortId>('high') })
    await turn(agent, 'x')
    expect(report(agent)).toMatchObject({ model: 'small', effort: 'medium' })
    // The model's own list is empty now, but the saved choice still sends.
    expect((await ctx.llm.resolveModelInfo('fake', 'small')).reasoning).toBeUndefined()
    await turn(agent, 'y')
    expect(report(agent)).toMatchObject({ prompts: 2, model: 'small', effort: 'medium' })
    expect((await ctx.llm.resolveModelInfo('fake', 'large')).reasoning?.efforts).toHaveLength(3)
  })

  describe('Ultracode', () => {
    const effort = (id: string) => ({ reasoningEffort: brandString<ReasoningEffortId>(id) })
    const reasoning = async (ctx: Context, model: string) => {
      const info = (await ctx.llm.resolveModelInfo('fake', model)).reasoning
      return { ids: info?.efforts.map(item => item.id), names: info?.efforts.map(item => item.name), own: info?.defaultEffort }
    }

    it('is offered with every effort and applied together with it', async () => {
      const { ctx, create } = await boot({ env: { FAKE_ULTRACODE: 'off' }, config: { discoverModels: true } })
      await vi.waitFor(async () => { expect(await ctx.llm.listModels('fake')).toHaveLength(3) }, { timeout: 15_000 })
      expect(await reasoning(ctx, 'agent')).toEqual({
        ids: ['low', 'medium', 'high', 'default+ultracode', 'low+ultracode', 'medium+ultracode', 'high+ultracode'],
        names: ['LOW', 'MEDIUM', 'HIGH', 'Ultracode', 'LOW · Ultracode', 'MEDIUM · Ultracode', 'HIGH · Ultracode'],
        own: 'medium',
      })
      const agent = await create('session', { provider: 'fake', model: 'large', ...effort('high+ultracode') })
      await turn(agent, 'a')
      expect(report(agent)).toMatchObject({ model: 'large', effort: 'high', ultracode: 'on' })
      agent.model.select({ provider: 'fake', model: 'large', ...effort('low') })
      await turn(agent, 'b')
      expect(report(agent)).toMatchObject({ effort: 'low', ultracode: 'off' })
      agent.model.select({ provider: 'fake', model: 'large', ...effort('default+ultracode') })
      await turn(agent, 'c')
      expect(report(agent)).toMatchObject({ effort: 'medium', ultracode: 'on' })
      agent.model.select({ provider: 'fake', model: 'agent' })
      await turn(agent, 'd')
      expect(report(agent)).toMatchObject({ model: 'default', effort: 'medium', ultracode: 'off' })
    })

    it('is left out by a model without it, and the conversation continues', async () => {
      const { ctx, create } = await boot({ env: { FAKE_ULTRACODE: 'off' }, config: { discoverModels: true } })
      const agent = await create('session', { provider: 'fake', model: 'small', ...effort('default+ultracode') })
      await turn(agent, 'a')
      await turn(agent, 'b')
      expect(report(agent)).toMatchObject({ prompts: 2, model: 'small', ultracode: 'off' })
      expect((await reasoning(ctx, 'small')).ids).toBeUndefined()
      expect((await reasoning(ctx, 'large')).ids).toContain('high+ultracode')
    })

    it('stays off without a choice, even when the agent\'s own settings turn it on', async () => {
      const { ctx, create } = await boot({ env: { FAKE_ULTRACODE: 'on' }, config: { discoverModels: true } })
      const agent = await create()
      await turn(agent, 'a')
      expect(report(agent)).toMatchObject({ effort: 'medium', ultracode: 'off' })
      expect(await reasoning(ctx, 'agent')).toMatchObject({ own: 'medium' })
      expect((await reasoning(ctx, 'large')).own).toBeUndefined()
    })

    it('sends a saved choice before any model is known to offer it', async () => {
      const { create } = await boot({ config: { discoverModels: true } })
      const agent = await create('session', { provider: 'fake', model: 'large', ...effort('high+ultracode') })
      await turn(agent, 'a')
      expect(report(agent)).toMatchObject({ model: 'large', effort: 'high', ultracode: 'off' })
    })

    it('is off again in a restored session without the choice', async () => {
      const store = join(realpathSync(mkdtempSync(join(tmpdir(), 'llm-acp-store-'))), 'sessions')
      cleanups.push(() => { rmSync(join(store, '..'), { recursive: true, force: true }) })
      const { ctx, create } = await boot({ env: { FAKE_STORE: store, FAKE_KEPT: '1', FAKE_ULTRACODE: 'off' } })
      const agent = await create()
      await turn(agent, 'first')
      const messages = [...agent.session.deriveMessages(), say('second')]
      ctx.emit(agent as never, 'agent/disposed', { agent } as never)
      let text = ''
      for await (const chunk of ctx.llm.stream({ provider: 'fake', model: 'agent', sessionId: agent.id, messages })) {
        if (chunk.type === 'text-delta') text += chunk.text
      }
      expect(JSON.parse(text)).toMatchObject({ resumed: true, effort: 'medium', ultracode: 'off' })
    })
  })

  it('moves to a new process when the Session directory changes', async () => {
    const { ctx, create, cwd } = await boot()
    const agent = await create()
    await turn(agent, 'x')
    const moved = join(cwd, 'moved')
    mkdirSync(moved)
    vi.spyOn(ctx.workingDirectory, 'get').mockReturnValue(moved)
    await turn(agent, 'work')
    expect(transcript(agent)).toContain(`result: Changed ${moved}/a.ts`)
    expect(report(agent)).toMatchObject({ prompts: 1, text: expect.stringContaining('User: x') as string })
  })

  it('names an image whose file is unavailable', async () => {
    const { create } = await boot()
    const agent = await create()
    const attachment = { attachmentId: `sha256:${'0'.repeat(64)}`, mediaType: 'image/png', width: 1, height: 1, bytes: 3 }
    await turn(agent, 'see', [{ type: 'image', attachment } as never])
    expect(report(agent)).toMatchObject({ images: [], text: expect.stringMatching(/^see\|.+/u) as string })
    await turn(agent, 'again', [{ type: 'image', attachment, offloaded: true } as never])
    expect(report(agent)).toMatchObject({ images: [], text: expect.stringMatching(/^again\|.+/u) as string })
  })

  it('sends images to an agent that reads them', async () => {
    const attachments = { readImageRequest: () => Promise.resolve({ data: Buffer.from('png'), mediaType: 'image/png' }) }
    const { create } = await boot({ provide: { attachments } })
    const agent = await create()
    const attachment = { attachmentId: `sha256:${'0'.repeat(64)}`, mediaType: 'image/png', width: 1, height: 1, bytes: 3 }
    await turn(agent, 'see', [{ type: 'image', attachment } as never])
    expect(report(agent)).toMatchObject({ images: [`image/png:${Buffer.from('png').toString('base64')}`] })
  })
})
