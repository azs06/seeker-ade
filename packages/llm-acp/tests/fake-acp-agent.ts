/**
 * Scripted ACP agent run as a subprocess by the `dsh-llm-acp` specs. It speaks
 * the agent side of ACP over stdio with no model or network, scripted by
 * environment variables:
 *
 * - `FAKE_PERMISSION=1` — request permission before answering and report the decision.
 * - `FAKE_HANG=1` — after the first chunk, wait for `session/cancel`.
 * - `FAKE_READY_FILE` — touched once a prompt is in flight.
 * - `FAKE_EXIT_ON_PROMPT=1` — exit while handling a prompt.
 * - `FAKE_CANCEL_ON_REJECT=1` — with FAKE_PERMISSION, end the turn as `cancelled` after a declined request.
 * - `FAKE_ONLY_REJECT=1` — with FAKE_PERMISSION, offer only a reject option.
 * - `FAKE_BARE_TOOL=1` — with FAKE_PERMISSION, describe the tool call by id only.
 * - `FAKE_EXIT_ON_CANCEL=1` — exit when `session/cancel` arrives.
 * - `FAKE_NO_SESSION_ID=1` — answer `session/new` without a session id.
 * - `FAKE_INIT_READY` / `FAKE_INIT_HOLD` — touch READY in `initialize`, then wait while HOLD exists.
 * - `FAKE_IGNORE_EOF=1` — stay alive after stdin closes, until a signal.
 * - `FAKE_LATE_PERMISSION` — once `<path>.go` exists after an answer, request permission between prompts; write the outcome to `<path>`.
 * - `FAKE_PID_FILE` — write this process id to the path at startup.
 * - `FAKE_ENV_FILE` — write the pi environment at startup, for tests of pi tool-server delivery.
 *
 * Each answer streams a thought, a tool call, a plan, and text naming the
 * prompt count, the block count, the session cwd, and the first block's text.
 * @module @deepseek-ai/dsh-llm-acp/tests/fake-acp-agent
 */
import { existsSync, writeFileSync } from 'node:fs'
import { Readable, Writable } from 'node:stream'
import {
  agent as createAcpAgentApp,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  type SessionUpdate,
  type StopReason,
} from '@agentclientprotocol/sdk'

let prompts = 0
let cwd = ''
let cancel: ((reason: StopReason) => void) | undefined

if (process.env.FAKE_PID_FILE !== undefined) writeFileSync(process.env.FAKE_PID_FILE, String(process.pid))
if (process.env.FAKE_ENV_FILE !== undefined) {
  writeFileSync(process.env.FAKE_ENV_FILE, JSON.stringify({
    piAgentDir: process.env.PI_CODING_AGENT_DIR,
    teamHeader: process.env.DSH_ACP_TEAM_HEADER_0,
  }))
}
if (process.env.FAKE_IGNORE_EOF === '1') setInterval(() => { /* stay alive until a signal */ }, 1000)

const app = createAcpAgentApp({ name: 'fake-acp-agent' })
  .onRequest(methods.agent.initialize, async () => {
    const { FAKE_INIT_READY: ready, FAKE_INIT_HOLD: hold } = process.env
    if (ready !== undefined && hold !== undefined) {
      writeFileSync(ready, 'ready')
      while (existsSync(hold)) await new Promise(resolve => setTimeout(resolve, 10))
    }
    return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: {}, authMethods: [] }
  })
  .onRequest(methods.agent.session.new, ({ params }) => {
    cwd = params.cwd
    if (process.env.FAKE_NO_SESSION_ID === '1') return Promise.resolve(JSON.parse('{}') as { sessionId: string })
    return Promise.resolve({ sessionId: 'fake-session' })
  })
  .onNotification(methods.agent.session.cancel, () => {
    if (process.env.FAKE_EXIT_ON_CANCEL === '1') process.exit(4)
    cancel?.('cancelled')
    return Promise.resolve()
  })
  .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
    prompts++
    if (process.env.FAKE_EXIT_ON_PROMPT === '1') process.exit(3)
    const update = (u: SessionUpdate): Promise<void> =>
      client.notify(methods.client.session.update, { sessionId: params.sessionId, update: u })
    if (process.env.FAKE_READY_FILE !== undefined) writeFileSync(process.env.FAKE_READY_FILE, 'ready')
    await update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking' } })
    await update({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Read README.md', kind: 'read' })
    await update({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' })
    await update({ sessionUpdate: 'plan', entries: [{ content: 'answer', status: 'completed', priority: 'high' }] })
    let decision = 'none'
    if (process.env.FAKE_PERMISSION === '1') {
      const response = await client.request(methods.client.session.requestPermission, {
        sessionId: params.sessionId,
        toolCall: process.env.FAKE_BARE_TOOL === '1' ? { toolCallId: 't2' } : { toolCallId: 't2', title: 'Edit main.ts', kind: 'edit' },
        options: process.env.FAKE_ONLY_REJECT === '1'
          ? [{ optionId: 'no', name: 'Reject', kind: 'reject_once' }]
          : [
            { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
            { optionId: 'no', name: 'Reject', kind: 'reject_once' },
          ],
      })
      decision = response.outcome.outcome === 'selected' ? response.outcome.optionId : 'cancelled'
      if (process.env.FAKE_CANCEL_ON_REJECT === '1' && decision !== 'yes') {
        await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'stopped after rejection' } })
        return { stopReason: 'cancelled' as const }
      }
    }
    const first = params.prompt[0]
    const firstText = first?.type === 'text' ? first.text : ''
    await update({
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: `prompt ${prompts}; blocks ${params.prompt.length}; cwd ${cwd}; permission ${decision}; first ${firstText}` },
    })
    const late = process.env.FAKE_LATE_PERMISSION
    if (late !== undefined) {
      // The test creates `<path>.go` only after the client has finished the turn.
      void (async () => {
        while (!existsSync(`${late}.go`)) await new Promise(resolve => setTimeout(resolve, 10))
        const response = await client.request(methods.client.session.requestPermission, {
          sessionId: params.sessionId,
          toolCall: { toolCallId: 't3', title: 'Late', kind: 'other' },
          options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }],
        })
        writeFileSync(late, response.outcome.outcome)
      })()
    }
    if (process.env.FAKE_HANG === '1') {
      return { stopReason: await new Promise<StopReason>((resolve) => { cancel = resolve }) }
    }
    return { stopReason: 'end_turn' as const }
  })

app.connect(ndJsonStream(
  Writable.toWeb(process.stdout) as WritableStream<Uint8Array>,
  Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
))
