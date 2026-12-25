import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime, { createMessage } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, RequestMessage, StreamChunk } from '@deepseek-ai/dsh-llm'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import * as acp from '../src/index.ts'
import { AGENT_MODEL } from '../src/card.ts'
import { assertConfig } from '../src/config.ts'

type SessionId = NonNullable<GenerateOptions['sessionId']>

const fakeAgent = fileURLToPath(new URL('./fake-acp-agent.ts', import.meta.url))
const dirs: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  // The subprocess runtime listens for process exit until its root context is disposed.
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

interface Setup {
  readonly env?: Record<string, string>
  readonly permission?: acp.PermissionPolicy
  readonly approval?: 'allowed-once' | 'rejected' | 'absent'
  readonly workingDirectory?: boolean
  readonly command?: string
  readonly disposeEofGraceMs?: number
}

/** Mount the adapter over one fake agent with stub agent, directory, and approval services. */
async function setup({ env = {}, permission = 'ask', approval = 'absent', workingDirectory = true, command = process.execPath, disposeEofGraceMs = 6_000 }: Setup = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'llm-acp-'))
  dirs.push(cwd)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(LocalSubprocessRuntime)
  const agents = new Map(['session', 'session2'].map(id => [id, { id, session: { id } }]))
  const approvals: string[] = []
  for (const key of ['agents', 'workingDirectory', 'approval']) ctx.provide(key)
  ctx.set('agents', { get: (id: string) => agents.get(id), list: () => [] } as never)
  if (workingDirectory) ctx.set('workingDirectory', { get: () => cwd } as never)
  if (approval !== 'absent') {
    ctx.set('approval', {
      overrideOf: () => undefined,
      request: (req: { toolName: string; reason?: string }) => {
        approvals.push(`${req.toolName} | ${req.reason ?? ''}`)
        return Promise.resolve(approval)
      },
    } as never)
  }
  const fiber = ctx.plugin(acp, {
    agents: [{ provider: 'fake', name: 'Fake agent', command, args: [fakeAgent], env, permission, contextWindow: 1000 }],
    disposeEofGraceMs,
    disposeGraceMs: 3_000,
    cancelGraceMs: 15_000,
    discoverModels: false,
    discoveryTimeoutMs: 10_000,
    discoveryCommandsMs: 100,
    toolAnnounceDelayMs: 50,
    maxToolOutputChars: 1_000, teamwork: true, teamWaitMs: 45_000,
  })
  await fiber
  return { ctx, cwd, approvals, fiber, agents }
}

const user = (text: string): RequestMessage => ({ role: 'user', content: [{ type: 'text', text }] })
const reply = (text: string): RequestMessage => createMessage({
  role: 'assistant',
  content: [{ type: 'text', text }],
  source: { kind: 'model', provider: 'fake', model: AGENT_MODEL },
})

async function collect(ctx: Context, messages: RequestMessage[], signal?: AbortSignal, sessionId = 'session') {
  const chunks: StreamChunk[] = []
  for await (const chunk of ctx.llm.stream({
    provider: 'fake',
    model: AGENT_MODEL,
    messages,
    sessionId: brandString<SessionId>(sessionId),
    ...(signal === undefined ? {} : { signal }),
  })) chunks.push(chunk)
  return chunks
}

const tempPath = (name: string): string => {
  const dir = mkdtempSync(join(tmpdir(), 'llm-acp-file-'))
  dirs.push(dir)
  return join(dir, name)
}

async function until(file: string): Promise<void> {
  while (!existsSync(file)) await new Promise(resolve => setTimeout(resolve, 10))
}

/** Whether a process with this id exists. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error: unknown) {
    // ESRCH: no such process.
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false
    throw error
  }
}

const lastOf = (chunks: StreamChunk[]) => chunks.at(-1)

const textOf = (chunks: StreamChunk[], kind: 'text' | 'reasoning') => chunks
  .flatMap(chunk => (chunk.type === 'block-end' && chunk.block.type === kind ? [chunk.block.text] : []))
  .join('|')

describe('llm-acp', () => {
  it('lists one model per agent and unregisters on unload', async () => {
    const { ctx, fiber } = await setup()
    expect(ctx.llm.listProviders()).toContainEqual({ id: 'fake', name: 'Fake agent' })
    expect(await ctx.llm.listModels('fake')).toEqual([{ provider: 'fake', id: 'agent', name: 'Fake agent' }])
    const prepared = await ctx.llm.prepareCall({ provider: 'fake', model: 'agent' })
    expect(prepared.context).toEqual({ contextWindow: 1000 })
    expect(prepared.retryPolicy).toMatchObject({ mode: 'normal', maxRetries: 0 })
    await expect(ctx.llm.prepareCall({ provider: 'fake', model: 'other' })).rejects.toThrow(/does not offer model "other"/)
    await fiber.dispose()
    expect(ctx.llm.listProviders().map(provider => provider.id)).not.toContain('fake')
  })

  it('streams reasoning and text and reuses one remote session across turns', async () => {
    const { ctx, cwd, fiber } = await setup()
    const first = await collect(ctx, [user('hello')])
    expect(textOf(first, 'reasoning')).toBe('thinking\n> read: Read README.md\n\nPlan:\n[x] answer\n')
    expect(textOf(first, 'text')).toBe(`prompt 1; blocks 1; cwd ${cwd}; permission none; first hello`)
    expect(first.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })

    const second = await collect(ctx, [user('hello'), reply('earlier'), user('again')])
    expect(textOf(second, 'text')).toBe(`prompt 2; blocks 1; cwd ${cwd}; permission none; first again`)
    await fiber.dispose()
  })

  it('seeds a fresh remote session with the stored transcript', async () => {
    const { ctx, fiber } = await setup()
    const chunks = await collect(ctx, [user('q'), reply('a'), user('next')])
    expect(textOf(chunks, 'text')).toMatch(/^prompt 1; blocks 2; .*first Earlier conversation in this session, for context:\n\nUser: q\n\nAssistant: a$/)
    await fiber.dispose()
  })

  it.each([
    ['allow', 'absent', 'yes', []],
    ['reject', 'absent', 'no', []],
    ['ask', 'absent', 'no', []],
    ['ask', 'allowed-once', 'yes', ['Fake agent: edit | Edit main.ts']],
    ['ask', 'rejected', 'no', ['Fake agent: edit | Edit main.ts']],
    ['allow', 'absent', 'cancelled', []],
  ] as const)('answers permission with policy %s and approval %s', async (permission, approval, decision, asked) => {
    const onlyReject = decision === 'cancelled' ? { FAKE_ONLY_REJECT: '1' } : {}
    const { ctx, approvals, fiber } = await setup({ env: { FAKE_PERMISSION: '1', ...onlyReject }, permission, approval })
    expect(textOf(await collect(ctx, [user('go')]), 'text')).toContain(`permission ${decision};`)
    expect(approvals).toEqual(asked)
    await fiber.dispose()
  })

  it('names an untitled tool call by its kind fallback and id', async () => {
    const { ctx, approvals, fiber } = await setup({ env: { FAKE_PERMISSION: '1', FAKE_BARE_TOOL: '1' }, approval: 'allowed-once' })
    expect(textOf(await collect(ctx, [user('go')]), 'text')).toContain('permission yes;')
    expect(approvals).toEqual(['Fake agent: other | t2'])
    await fiber.dispose()
  })

  it('ends a turn normally when the agent cancels it after a declined permission', async () => {
    const { ctx, fiber } = await setup({ env: { FAKE_PERMISSION: '1', FAKE_CANCEL_ON_REJECT: '1' }, permission: 'reject' })
    const chunks = await collect(ctx, [user('go')])
    expect(textOf(chunks, 'text')).toBe('stopped after rejection')
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
    await fiber.dispose()
  })

  it('cancels the remote turn on abort and keeps the session usable', async () => {
    const ready = tempPath('ready')
    const { ctx, fiber } = await setup({ env: { FAKE_HANG: '1', FAKE_READY_FILE: ready } })
    const controller = new AbortController()
    const running = collect(ctx, [user('wait')], controller.signal)
    await until(ready)
    controller.abort()
    const chunks = await running
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'aborted' } })
    await fiber.dispose()
  })

  it('reports an agent exit as an error and starts a new process next time', async () => {
    const { ctx, fiber } = await setup({ env: { FAKE_EXIT_ON_PROMPT: '1' } })
    expect((await collect(ctx, [user('x')])).at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'error' } })
    expect((await collect(ctx, [user('x')])).at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'error' } })
    await fiber.dispose()
  })

  it('rejects auxiliary, sessionless, unknown-agent, and empty requests', async () => {
    const { ctx, fiber } = await setup()
    const finish = async (options: Parameters<typeof ctx.llm.stream>[0]) => {
      let last: StreamChunk | undefined
      for await (const chunk of ctx.llm.stream(options)) last = chunk
      return last
    }
    const base = { provider: 'fake', model: AGENT_MODEL, messages: [user('x')] }
    expect(await finish(base)).toMatchObject({ reason: { kind: 'error', failure: { code: 'INVALID_REQUEST' } } })
    expect(await finish({ ...base, sessionId: brandString<SessionId>('other') }))
      .toMatchObject({ reason: { kind: 'error', failure: { code: 'INVALID_REQUEST' } } })
    expect(await finish({ ...base, sessionId: brandString<SessionId>('session'), messages: [] }))
      .toMatchObject({ reason: { kind: 'error', failure: { code: 'INVALID_REQUEST' } } })
    await fiber.dispose()
  })

  it('closes only the disposed agent session and seeds its next process from the transcript', async () => {
    const { ctx, fiber, agents } = await setup()
    await collect(ctx, [user('one')])
    await collect(ctx, [user('two')], undefined, 'session2')
    const disposed = agents.get('session')
    ctx.emit(disposed as never, 'agent/disposed', { agent: disposed } as never)
    expect(textOf(await collect(ctx, [user('one'), reply('r'), user('three')]), 'text')).toMatch(/^prompt 1; blocks 2;/)
    expect(textOf(await collect(ctx, [user('two'), reply('r'), user('four')], undefined, 'session2'), 'text')).toMatch(/^prompt 2; blocks 1;/)
    await fiber.dispose()
  })

  it('refuses a second prompt while one runs on the same session', async () => {
    const ready = tempPath('ready')
    const { ctx, fiber } = await setup({ env: { FAKE_HANG: '1', FAKE_READY_FILE: ready } })
    const controller = new AbortController()
    const first = collect(ctx, [user('a')], controller.signal)
    await until(ready)
    const second = lastOf(await collect(ctx, [user('b')]))
    expect(second?.type === 'finish' && second.reason.kind === 'error' ? second.reason.failure.message : '').toMatch(/already running/)
    controller.abort()
    expect(lastOf(await first)).toMatchObject({ reason: { kind: 'aborted' } })
    await fiber.dispose()
  })

  it('reports an abort when the agent exits while cancelling', async () => {
    const ready = tempPath('ready')
    const { ctx, fiber } = await setup({ env: { FAKE_HANG: '1', FAKE_READY_FILE: ready, FAKE_EXIT_ON_CANCEL: '1' } })
    const controller = new AbortController()
    const running = collect(ctx, [user('a')], controller.signal)
    await until(ready)
    controller.abort()
    expect(lastOf(await running)).toMatchObject({ reason: { kind: 'aborted' } })
    await fiber.dispose()
  })

  it('aborts during the handshake and stops the half-started agent', async () => {
    const ready = tempPath('ready')
    const hold = tempPath('hold')
    writeFileSync(hold, 'hold')
    const { ctx, fiber } = await setup({ env: { FAKE_INIT_READY: ready, FAKE_INIT_HOLD: hold }, disposeEofGraceMs: 50 })
    const controller = new AbortController()
    const running = collect(ctx, [user('a')], controller.signal)
    await until(ready)
    controller.abort()
    expect(lastOf(await running)).toMatchObject({ reason: { kind: 'aborted' } })
    rmSync(hold)
    expect(textOf(await collect(ctx, [user('b')]), 'text')).toMatch(/^prompt 1;/)
    await fiber.dispose()
  })

  it('fails a turn whose agent returns no session id or cannot start', async () => {
    const broken = await setup({ env: { FAKE_NO_SESSION_ID: '1' } })
    expect(lastOf(await collect(broken.ctx, [user('a')]))).toMatchObject({ reason: { kind: 'error' } })
    await broken.fiber.dispose()
    const missing = await setup({ command: join(tmpdir(), 'llm-acp-missing-agent') })
    expect(lastOf(await collect(missing.ctx, [user('a')]))).toMatchObject({ reason: { kind: 'error' } })
    await missing.fiber.dispose()
  })

  it('needs the working directory service', async () => {
    const { ctx, fiber } = await setup({ workingDirectory: false })
    expect(lastOf(await collect(ctx, [user('a')]))).toMatchObject({ reason: { kind: 'error', failure: { code: 'INVALID_CONFIG' } } })
    await fiber.dispose()
  })

  it('cancels a permission request that arrives between prompts', async () => {
    const late = tempPath('late')
    const { ctx, fiber } = await setup({ env: { FAKE_LATE_PERMISSION: late }, permission: 'allow' })
    await collect(ctx, [user('a')])
    writeFileSync(`${late}.go`, '')
    await until(late)
    expect(readFileSync(late, 'utf8')).toBe('cancelled')
    await fiber.dispose()
  })

  it('terminates an agent that ignores end of input on unload', async () => {
    const pidFile = tempPath('pid')
    const { ctx, fiber } = await setup({ env: { FAKE_IGNORE_EOF: '1', FAKE_PID_FILE: pidFile }, disposeEofGraceMs: 50 })
    await collect(ctx, [user('a')])
    const pid = Number(readFileSync(pidFile, 'utf8'))
    expect(isAlive(pid)).toBe(true)
    await fiber.dispose()
    expect(isAlive(pid)).toBe(false)
  })

  it('rejects invalid configuration at load', () => {
    const route = { provider: 'a', name: 'A', command: 'x', args: [], env: {}, permission: 'ask' as const, contextWindow: 1 }
    const base = {
      disposeEofGraceMs: 1, disposeGraceMs: 1, cancelGraceMs: 1, discoverModels: false, discoveryTimeoutMs: 1,
      discoveryCommandsMs: 1, toolAnnounceDelayMs: 1, maxToolOutputChars: 1, teamwork: true, teamWaitMs: 45_000,
    }
    expect(() => { assertConfig({ ...base, agents: [] }) }).toThrow(/at least one agent/)
    expect(() => { assertConfig({ ...base, agents: [route, route] }) }).toThrow(/configured twice/)
    expect(() => { assertConfig({ ...base, agents: [{ ...route, provider: '' }] }) }).toThrow(/empty/)
    expect(() => { assertConfig({ ...base, disposeGraceMs: 0, agents: [route] }) }).toThrow(/disposeGraceMs/)
  })
})
