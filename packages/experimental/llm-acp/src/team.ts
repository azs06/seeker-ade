/**
 * Lets the agent of one Session ask other agents and models for help, such as
 * a review. Each teammate runs as its own agent process in the same directory
 * and keeps its conversation for later questions in the Session.
 * @module @deepseek-ai/dsh-llm-acp/team
 */
import type { SessionUpdate } from '@agentclientprotocol/sdk'
import { errorMessage, HarnessError } from '@deepseek-ai/dsh-error'
import type { AcpConnection } from './connection.ts'
import { findTeammate, type RosterAgent, type Teammate } from './roster.ts'

/** What the team needs from the adapter. */
export interface TeamOptions {
  /** Display name of the asking agent. */
  readonly caller: string
  /** Longest time one tool call waits for answers (ms). */
  readonly waitMs: number
  /** Limit on one answer, in characters. */
  readonly maxAnswerChars: number
  /** Read the configured agents, waiting for unfinished model listings until the signal aborts. */
  readonly roster: (signal: AbortSignal) => Promise<readonly RosterAgent[]>
  /** Optional non-blocking snapshot of agents and models known right now. */
  readonly snapshotRoster?: () => readonly RosterAgent[]
  /**
   * Start a teammate's agent process.
   * @param teammate - agent and model to start.
   * @param mayEdit - reads whether the current task allows file changes.
   * @param signal - aborts the start.
   */
  readonly open: (teammate: Teammate, mayEdit: () => boolean, signal: AbortSignal) => Promise<AcpConnection>
  /** Show one line of a teammate's activity in the Session. */
  readonly note: (label: string, activity: string) => void
}

/** One question a teammate is answering. */
interface Task {
  readonly settled: Promise<void>
  answer: { readonly text: string; readonly failed: boolean } | undefined
}

/** One teammate's process, permission, and current question. */
interface Member {
  readonly teammate: Teammate
  connection: Promise<AcpConnection> | undefined
  mayEdit: boolean
  task: Task | undefined
  /** Settles once the previous task, answered or stopped, has released the connection. */
  previous: Promise<void>
}

/** Answers of the asked teammates. */
export interface TeamReport {
  readonly text: string
  /** Whether every answer in the report is a failure. */
  readonly failed: boolean
}

/** Teammates of one Session. */
export class AgentTeam {
  private readonly members = new Map<string, Member>()
  private work = new AbortController()

  /** @param options - adapter access and limits. */
  constructor(private readonly options: TeamOptions) {}

  /**
   * Give the same task to one or more teammates and wait for their answers.
   * Nothing starts when a name is unknown or a teammate is still busy.
   * @param names - agent or model names.
   * @param task - complete instructions.
   * @param mayEdit - whether the teammates may change files.
   * @param signal - stops waiting; the teammates continue.
   * @returns the answers so far.
   */
  async ask(names: readonly string[], task: string, mayEdit: boolean, signal: AbortSignal): Promise<TeamReport> {
    const work = this.work.signal
    const limit = AbortSignal.any([signal, work, AbortSignal.timeout(this.options.waitMs)])
    let roster: readonly RosterAgent[] | undefined
    if (this.options.snapshotRoster !== undefined) {
      const snapshot = this.options.snapshotRoster()
      const allResolved = names.every((name) => {
        const match = findTeammate(snapshot, name)
        if (match === undefined) return false
        if (match.model === undefined) return true
        const matchIndex = snapshot.findIndex(agent => agent.provider === match.provider)
        // Only accept a model match without waiting if no earlier-configured agent is still undiscovered.
        return snapshot.slice(0, matchIndex).every(agent => agent.models !== undefined)
      })
      if (allResolved) roster = snapshot
    }
    roster ??= await this.options.roster(limit)
    signal.throwIfAborted()
    work.throwIfAborted()
    const asked = new Map<string, Teammate>()
    for (const name of names) {
      const teammate = findTeammate(roster, name)
      if (teammate === undefined) {
        throw new HarnessError(`No agent offers "${name}". Call list_agents, with a search for a model name, and use a listed name.`, 'AGENT_NOT_FOUND')
      }
      asked.set(keyOf(teammate), teammate)
    }
    const members = [...asked].map(([key, teammate]) => this.member(key, teammate))
    const busy = members.find(member => member.task !== undefined)
    if (busy !== undefined) {
      throw new HarnessError(`${busy.teammate.label} is still working on an earlier task. Call wait_for_agents first.`, 'AGENT_BUSY')
    }
    return this.report(members.map(member => ({ member, task: this.start(member, task, mayEdit) })), limit)
  }

  /**
   * Wait for teammates that have not answered yet.
   * @param signal - stops waiting; the teammates continue.
   * @returns the answers so far.
   */
  async wait(signal: AbortSignal): Promise<TeamReport> {
    const running = [...this.members.values()].flatMap(member => member.task === undefined ? [] : [{ member, task: member.task }])
    if (running.length === 0) return { text: 'No agent is working on a task.', failed: false }
    return this.report(running, AbortSignal.any([signal, AbortSignal.timeout(this.options.waitMs)]))
  }

  /** Stop every running task; teammates keep their conversations. */
  stop(): void {
    this.work.abort(new HarnessError('The turn that asked this agent ended.', 'AGENT_TASK_STOPPED'))
    this.work = new AbortController()
    for (const member of this.members.values()) member.task = undefined
  }

  /**
   * Stop every teammate.
   * @returns the started connections, whose processes the caller disposes.
   */
  release(): Promise<AcpConnection>[] {
    this.stop()
    const connections = [...this.members.values()].flatMap(member => member.connection === undefined ? [] : [member.connection])
    this.members.clear()
    return connections
  }

  private member(key: string, teammate: Teammate): Member {
    let member = this.members.get(key)
    if (member === undefined) {
      member = { teammate, connection: undefined, mayEdit: false, task: undefined, previous: Promise.resolve() }
      this.members.set(key, member)
    }
    return member
  }

  private start(member: Member, task: string, mayEdit: boolean): Task {
    member.mayEdit = mayEdit
    const record: Task = {
      answer: undefined,
      settled: this.run(member, task, this.work.signal).then(
        (text) => { record.answer = { text, failed: false } },
        (error: unknown) => { record.answer = { text: errorMessage(error), failed: true } },
      ),
    }
    member.task = record
    member.previous = record.settled
    return record
  }

  private async run(member: Member, task: string, signal: AbortSignal): Promise<string> {
    const { teammate, previous } = member
    await previous
    signal.throwIfAborted()
    member.connection ??= this.options.open(teammate, () => member.mayEdit, signal)
    let connection: AcpConnection
    try {
      connection = await member.connection
    } catch (error: unknown) {
      member.connection = undefined
      throw error
    }
    try {
      if (teammate.model !== undefined && !await connection.select('model', teammate.model)) {
        throw new HarnessError(`${teammate.label} is not offered any more.`, 'AGENT_NOT_FOUND')
      }
      const answer = new AnswerReader((activity) => { this.options.note(teammate.label, activity) })
      const rule = member.mayEdit ? 'You may change files in this directory.' : 'Do not change any file.'
      const text = `${this.options.caller}, another coding agent working in this directory, asks for your help. ${rule}\n\n${task}`
      const reason = await connection.prompt([{ type: 'text', text }], (update) => { answer.accept(update) }, signal)
      if (reason === 'refusal') throw new HarnessError(`${teammate.label} refused the request.`, 'AGENT_REFUSED')
      return answer.text === '' ? `Finished without an answer (${reason}).` : answer.text
    } finally {
      if (connection.failed) {
        member.connection = undefined
        void connection.dispose()
      }
    }
  }

  private async report(tasks: readonly { readonly member: Member; readonly task: Task }[], limit: AbortSignal): Promise<TeamReport> {
    const expired = new Promise<void>((resolve) => {
      if (limit.aborted) resolve()
      else limit.addEventListener('abort', () => { resolve() }, { once: true })
    })
    await Promise.race([Promise.all(tasks.map(({ task }) => task.settled)), expired])
    const sections = tasks.map(({ member, task }) => {
      const heading = `## ${member.teammate.label}`
      if (task.answer === undefined) return `${heading}\n\nStill working. Call wait_for_agents to get the answer.`
      if (member.task === task) member.task = undefined
      const { text, failed } = task.answer
      const body = text.length > this.options.maxAnswerChars
        ? `${text.slice(0, this.options.maxAnswerChars)}\n[answer truncated at ${this.options.maxAnswerChars} characters]`
        : text
      return `${heading}\n\n${failed ? `Failed: ${body}` : body}`
    })
    return { text: sections.join('\n\n'), failed: tasks.every(({ task }) => task.answer?.failed === true) }
  }
}

function keyOf({ provider, model }: Teammate): string {
  return JSON.stringify([provider, model])
}

/** Collects a teammate's text and names each finished tool call. */
class AnswerReader {
  private readonly parts: string[] = []
  private current = ''
  private readonly titles = new Map<string, string>()

  constructor(private readonly note: (activity: string) => void) {}

  /** Complete text so far, with a paragraph break where the agent used a tool. */
  get text(): string {
    return [...this.parts, this.current].map(part => part.trim()).filter(part => part !== '').join('\n\n')
  }

  accept(update: SessionUpdate): void {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        if (update.content.type === 'text') this.current += update.content.text
        return
      case 'tool_call':
      case 'tool_call_update':
        if (typeof update.title === 'string' && update.title !== '') this.titles.set(update.toolCallId, update.title)
        this.parts.push(this.current)
        this.current = ''
        if (update.status === 'completed' || update.status === 'failed') this.note(this.titles.get(update.toolCallId) ?? update.toolCallId)
        return
      default:
        // Thoughts, plans, and settings are the teammate's own.
    }
  }
}
