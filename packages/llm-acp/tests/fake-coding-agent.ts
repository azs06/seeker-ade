/**
 * Scripted ACP coding agent run as a subprocess: it offers models, efforts,
 * modes, slash commands, image input, and restorable sessions, and answers
 * by keywords in the prompt. No model or network.
 *
 * Keywords: `work` runs a read, a command, and an edit; `delegate` runs a
 * subagent with one nested read; `plan` publishes a plan twice; `fail` fails a
 * command; `ask` requests permission for an edit; `hold` leaves a command
 * running until cancelled; `slow` keeps a command running until `FAKE_GO`
 * exists; `switch` changes to plan mode by itself. Every answer ends with text describing the prompt and settings.
 *
 * `FAKE_KEPT` restores a session with a model, effort, and Ultracode chosen earlier.
 * `FAKE_ULTRACODE` offers the Ultracode setting, starting with the given `on` or `off`.
 * Environment: `FAKE_STORE` lists session ids across processes, `FAKE_GO`
 * releases `slow`, `FAKE_DEAF=1` ignores cancellation, `FAKE_LOCKED=1` refuses new sessions.
 * `FAKE_LEGACY=1` restores by `session/load`, replaying one old message, and offers modes
 * only through `session/set_mode`.
 * `FAKE_LEGACY=none` restores nothing. `FAKE_ALTERNATE` names a file that makes every second
 * process offer no modes and only the default model; `FAKE_STALL=1` never opens a session.
 * `FAKE_STDERR` is written to stderr at startup.
 * `FAKE_CRASH` prints its value to stderr and exits at startup.
 * `tool <name> <json>;` calls a tool of the offered Model Context Protocol server, after asking permission.
 * `refuse` and `silent` end the turn without an answer.
 * @module @deepseek-ai/dsh-llm-acp/tests/fake-coding-agent
 */
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { Readable, Writable } from 'node:stream'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import {
  agent as createAcpAgentApp, methods, ndJsonStream, PROTOCOL_VERSION, RequestError,
  type McpServer, type RequestPermissionResponse, type SessionConfigOption, type SessionUpdate, type StopReason,
} from '@agentclientprotocol/sdk'

const {
  FAKE_STORE: store, FAKE_GO: go, FAKE_DEAF: deaf, FAKE_LOCKED: locked,
  FAKE_LEGACY: legacy, FAKE_ALTERNATE: alternate, FAKE_STALL: stall, FAKE_KEPT: kept, FAKE_ULTRACODE: ultracode,
} = process.env
if (process.env.FAKE_STDERR !== undefined) process.stderr.write(process.env.FAKE_STDERR)
if (process.env.FAKE_CRASH !== undefined) {
  console.error(process.env.FAKE_CRASH)
  process.exit(1)
}
/** Tool server the client offered. */
let tools: McpServer | undefined
const settings = { model: 'default', effort: 'medium', mode: 'default', ultracode: ultracode ?? 'off' }
const reduced = alternate !== undefined && existsSync(alternate)
if (alternate !== undefined) {
  if (reduced) rmSync(alternate)
  else writeFileSync(alternate, '')
}
let resumed = false
let prompts = 0
let cancel: (() => void) | undefined
let sessionId = ''

/** The default entry names its model as Claude Code's does. */
const descriptions: Record<string, string | undefined> = { default: 'LARGE', large: 'Slower', high: 'Slower' }
const select = (id: keyof typeof settings, category: string, values: readonly string[]): SessionConfigOption => ({
  type: 'select', id, name: id, category, currentValue: settings[id],
  options: values.map(value => ({ value, name: value.toUpperCase(), description: descriptions[value] ?? null })),
})
const configOptions = (): SessionConfigOption[] => [
  select('model', 'model', reduced ? ['default'] : ['default', 'large', 'small']),
  // The small model accepts no effort and no Ultracode, so their options disappear with it.
  ...settings.model === 'small' ? [] : [select('effort', 'thought_level', ['low', 'medium', 'high'])],
  ...settings.model === 'small' || ultracode === undefined ? [] : [select('ultracode', 'model_config', ['on', 'off'])],
  ...legacy === '1' || reduced ? [] : [select('mode', 'mode', ['default', 'plan'])],
]

const sessionState = () => ({
  configOptions: configOptions(),
  ...legacy === '1' ? { modes: { currentModeId: settings.mode, availableModes: [{ id: 'default', name: 'Ask' }, { id: 'plan', name: 'Plan', description: 'Plan first' }] } } : {},
})

const restore = (id: string): void => {
  if (store === undefined || !readFileSync(store, 'utf8').split('\n').includes(id)) throw RequestError.resourceNotFound(id)
  resumed = true
  if (kept !== undefined) Object.assign(settings, { model: 'large', effort: 'high', ultracode: 'on' })
  sessionId = id
}

/** Call one tool of the offered server, as a real agent's Model Context Protocol client does. */
async function callTool(name: string, args: Record<string, unknown>): Promise<{ text: string; failed: boolean }> {
  if (tools === undefined || !('url' in tools)) return { text: 'no tool server', failed: true }
  const client = new Client({ name: 'fake-coding-agent', version: '1' })
  const headers = Object.fromEntries(tools.headers.map(header => [header.name, header.value]))
  await client.connect(new StreamableHTTPClientTransport(new URL(tools.url), { requestInit: { headers } }))
  try {
    const { content, isError } = await client.callTool({ name, arguments: args })
    return { text: content.map(item => item.type === 'text' ? item.text : '').join(''), failed: isError === true }
  } finally {
    await client.close()
  }
}

const announceCommands = (notify: (update: SessionUpdate) => Promise<void>): void => {
  setTimeout(() => {
    void notify({
      sessionUpdate: 'available_commands_update',
      availableCommands: [
        { name: 'review', description: 'Review changes', input: { hint: '[scope]' } },
        { name: 'compact', description: '' },
        { name: 'model', description: 'Also a command of the Web client' },
        { name: 'plugin:tool', description: 'Not addressable from the composer' },
      ],
    })
  }, 5)
}

const app = createAcpAgentApp({ name: 'fake-coding-agent' })
  .onRequest(methods.agent.initialize, () => Promise.resolve({
    protocolVersion: PROTOCOL_VERSION,
    agentCapabilities: {
      promptCapabilities: { image: true },
      mcpCapabilities: { http: true },
      loadSession: legacy === '1',
      ...legacy === undefined ? { sessionCapabilities: { resume: {} } } : {},
    },
    authMethods: [],
  }))
  .onRequest(methods.agent.session.new, ({ params, client }) => {
    tools = params.mcpServers[0]
    if (stall === '1') return new Promise(() => { /* never answered */ })
    if (locked === '1') throw RequestError.authRequired()
    sessionId = `remote-${process.pid}`
    if (store !== undefined) appendFileSync(store, `${sessionId}\n`)
    announceCommands(update => client.notify(methods.client.session.update, { sessionId, update }))
    return Promise.resolve({ sessionId, ...sessionState() })
  })
  .onRequest(methods.agent.session.resume, ({ params }) => {
    restore(params.sessionId)
    return Promise.resolve({ configOptions: configOptions() })
  })
  .onRequest(methods.agent.session.load, async ({ params, client }) => {
    restore(params.sessionId)
    await client.notify(methods.client.session.update, {
      sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'replayed' } },
    })
    return sessionState()
  })
  .onRequest(methods.agent.session.setMode, ({ params }) => {
    settings.mode = params.modeId
    return Promise.resolve({})
  })
  .onRequest(methods.agent.session.setConfigOption, ({ params }) => {
    if (params.configId in settings && typeof params.value === 'string') Object.assign(settings, { [params.configId]: params.value })
    return Promise.resolve({ configOptions: configOptions() })
  })
  .onNotification(methods.agent.session.cancel, () => {
    if (deaf !== '1') cancel?.()
    return Promise.resolve()
  })
  .onRequest(methods.agent.session.prompt, async ({ params, client }): Promise<{ stopReason: StopReason }> => {
    prompts++
    const send = (update: SessionUpdate): Promise<void> => client.notify(methods.client.session.update, { sessionId, update })
    const text = params.prompt.flatMap(block => block.type === 'text' ? [block.text] : []).join('|')
    const input = (params.prompt.at(-1)?.type === 'text' ? text.split('|').at(-1) ?? '' : text).split('\n\n').at(-1) ?? ''
    const has = (word: string): boolean => input.includes(word)
    const cancelled = new Promise<'cancelled'>((resolve) => { cancel = () => { resolve('cancelled') } })

    const calls = [...input.matchAll(/tool (\S+) (\{.*?\});/gu)]
    for (const [index, [, name = '', argumentsJson = '']] of calls.entries()) {
      const rawInput = JSON.parse(argumentsJson) as Record<string, unknown>
      const toolCall = { toolCallId: `t${prompts}-${index}`, title: `teammates: ${name}`, kind: 'other' as const, rawInput }
      await send({ sessionUpdate: 'tool_call', ...toolCall, status: 'pending' })
      const { outcome }: RequestPermissionResponse = await client.request(methods.client.session.requestPermission, {
        sessionId, toolCall, options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }],
      })
      const allowed = outcome.outcome === 'selected' && outcome.optionId === 'yes'
      const result = allowed ? await callTool(name, rawInput) : { text: 'declined', failed: true }
      await send({
        sessionUpdate: 'tool_call_update', toolCallId: toolCall.toolCallId, status: result.failed ? 'failed' : 'completed',
        content: [{ type: 'content', content: { type: 'text', text: result.text } }],
      })
    }
    if (calls.length > 0) return { stopReason: 'end_turn' }
    if (has('refuse')) return { stopReason: 'refusal' }
    if (has('silent')) return { stopReason: 'end_turn' }
    if (has('work')) {
      await send({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'looking' } })
      await send({ sessionUpdate: 'tool_call', toolCallId: 'r', title: 'Read', kind: 'read', status: 'pending' })
      await send({ sessionUpdate: 'tool_call_update', toolCallId: 'r', title: 'Read a.ts', locations: [{ path: `${process.cwd()}/a.ts` }] })
      await send({ sessionUpdate: 'tool_call_update', toolCallId: 'r', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'const a = 1' } }] })
      await send({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Now testing.' } })
      await send({ sessionUpdate: 'tool_call', toolCallId: 'x', title: 'Run tests', kind: 'execute', status: 'in_progress', rawInput: { command: ['bash', '-lc', 'npm test'] } })
      await send({
        sessionUpdate: 'tool_call_update', toolCallId: 'x', status: 'completed', rawOutput: { exit_code: 0 },
        content: [{ type: 'content', content: { type: 'text', text: '```console\nok 1\n```' } }],
      })
      await send({
        sessionUpdate: 'tool_call', toolCallId: 'e', title: 'Edit a.ts', kind: 'edit', status: 'completed',
        content: [{ type: 'diff', path: `${process.cwd()}/a.ts`, oldText: 'const a = 1', newText: 'const a = 2' }],
      })
    }
    if (has('delegate')) {
      await send({ sessionUpdate: 'tool_call', toolCallId: 'd', title: 'Explore', kind: 'think', status: 'in_progress' })
      await send({ sessionUpdate: 'tool_call', toolCallId: 'n', title: 'Nested read', kind: 'read', status: 'completed' })
      await send({ sessionUpdate: 'tool_call_update', toolCallId: 'd', status: 'completed', rawOutput: 'found it' })
    }
    if (has('switch')) {
      settings.mode = 'plan'
      await send({ sessionUpdate: 'current_mode_update', currentModeId: 'plan' })
      await send({ sessionUpdate: 'config_option_update', configOptions: configOptions() })
    }
    if (has('plan')) {
      const plan: SessionUpdate = { sessionUpdate: 'plan', entries: [{ content: 'one', status: 'in_progress', priority: 'high' }] }
      await send(plan)
      await send(plan)
    }
    if (has('fail')) {
      await send({ sessionUpdate: 'tool_call', toolCallId: 'f', title: 'Break', kind: 'execute', status: 'failed', rawOutput: 'boom' })
    }
    let permission = 'none'
    if (has('ask')) {
      const toolCall = { toolCallId: 'p', title: 'Edit b.ts', kind: 'edit' as const }
      await send({ sessionUpdate: 'tool_call', ...toolCall, status: 'pending' })
      const response: RequestPermissionResponse = await client.request(methods.client.session.requestPermission, {
        sessionId, toolCall,
        options: [
          { optionId: 'always', name: 'Always', kind: 'allow_always' },
          { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
          { optionId: 'no', name: 'Reject', kind: 'reject_once' },
        ],
      })
      permission = response.outcome.outcome === 'selected' ? response.outcome.optionId : 'cancelled'
      await send({ sessionUpdate: 'tool_call_update', toolCallId: 'p', status: permission === 'no' ? 'failed' : 'completed' })
    }
    if (has('hold')) {
      await send({ sessionUpdate: 'tool_call', toolCallId: 'h', title: 'Wait', kind: 'execute', status: 'in_progress' })
      return { stopReason: await cancelled }
    }
    if (has('slow')) {
      await send({ sessionUpdate: 'tool_call', toolCallId: 's', title: 'Slow', kind: 'execute', status: 'in_progress' })
      while (go !== undefined && !existsSync(go)) await new Promise(resolve => setTimeout(resolve, 10))
      await send({ sessionUpdate: 'tool_call_update', toolCallId: 's', status: 'completed' })
    }
    const images = params.prompt.flatMap(block => block.type === 'image' ? [`${block.mimeType}:${block.data}`] : [])
    await send({
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: JSON.stringify({ prompts, resumed, ...settings, permission, images, text }) },
    })
    return { stopReason: 'end_turn' }
  })

app.connect(ndJsonStream(
  Writable.toWeb(process.stdout) as WritableStream<Uint8Array>,
  Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
))
