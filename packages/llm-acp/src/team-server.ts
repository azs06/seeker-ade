/**
 * Serves the team tools to external agents over the Model Context Protocol, on
 * a loopback HTTP port. Each Session has its own secret address header, so an
 * agent reaches only its own team.
 * @module @deepseek-ai/dsh-llm-acp/team-server
 */
import { createServer, type Server } from 'node:http'
import type { McpServer as McpServerAddress } from '@agentclientprotocol/sdk'
import { errorMessage } from '@deepseek-ai/dsh-error'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { toNodeHandler, type NodeIncomingMessageLike } from '@modelcontextprotocol/node'
import { createMcpHandler, McpServer, type CallToolResult } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { TeamReport } from './team.ts'

/** Name under which agents see the tool server. */
export const TEAM_SERVER = 'teammates'

/** Operations of one Session's team. */
export interface TeamTools {
  readonly list: (search: string | undefined, signal: AbortSignal) => Promise<string>
  readonly ask: (names: readonly string[], task: string, mayEdit: boolean, signal: AbortSignal) => Promise<TeamReport>
  readonly wait: (signal: AbortSignal) => Promise<TeamReport>
}

const INSTRUCTIONS = 'Ask other coding agents and models for help, such as a review or a second opinion. '
  + 'When the person writes a name such as @opus, @codex, or @gpt, that name is an agent or model for ask_agents, not a file.'

async function answer(run: () => Promise<TeamReport>): Promise<CallToolResult> {
  try {
    const { text, failed } = await run()
    return { content: [{ type: 'text', text }], isError: failed }
  } catch (error: unknown) {
    return { content: [{ type: 'text', text: errorMessage(error) }], isError: true }
  }
}

function serve(team: TeamTools): McpServer {
  const server = new McpServer({ name: TEAM_SERVER, version: '1.0.0' }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS })
  server.registerTool('list_agents', {
    description: 'List the coding agents and models that ask_agents can reach. Pass search to list matching models.',
    inputSchema: z.object({ search: z.string().optional().describe('Part of a model name, such as opus') }),
    annotations: { readOnlyHint: true },
  }, ({ search }, { mcpReq }) => answer(async () => ({ text: await team.list(search, mcpReq.signal), failed: false })))
  server.registerTool('ask_agents', {
    description: 'Give one task to one or more other coding agents or models, and get their answers. Use it when the person asks for '
      + 'a review, rating, or opinion from another agent or model, or asks you to delegate work. The agents work in your directory at '
      + 'the same time and see its files, but not your conversation: state the goal, the files or diff to look at, and the answer you '
      + 'need. Asking the same agent again continues its conversation. A slow agent is reported as still working; then call wait_for_agents.',
    inputSchema: z.object({
      agents: z.array(z.string()).min(1).describe('Agent or model names as the person wrote them, such as opus, codex, or opus:opencode'),
      task: z.string().min(1).describe('Complete instructions, the same for every agent'),
      may_edit: z.boolean().default(false).describe('Let the agents change files. Leave false for reviews.'),
    }),
  }, ({ agents, task, may_edit: mayEdit }, { mcpReq }) => answer(() => team.ask(agents, task, mayEdit, mcpReq.signal)))
  server.registerTool('wait_for_agents', {
    description: 'Wait for agents that ask_agents reported as still working, and get their answers. Repeat until every agent has answered.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  }, (_input, { mcpReq }) => answer(() => team.wait(mcpReq.signal)))
  return server
}

/** The loopback tool server, started for the first Session that needs it. */
export class TeamServer {
  private readonly teams = new Map<string, TeamTools>()
  private readonly secrets = new Map<string, string>()
  private listening: Promise<{ readonly server: Server; readonly url: string }> | undefined

  /**
   * Make one Session's team reachable.
   * @param sessionId - harness Session.
   * @param team - the Session's team operations.
   * @returns the address to pass to the Session's agent.
   */
  async address(sessionId: string, team: TeamTools): Promise<McpServerAddress> {
    this.listening ??= this.listen()
    const { url } = await this.listening
    const secret = this.secrets.get(sessionId) ?? `${randomUUID()}${randomUUID()}`
    this.secrets.set(sessionId, secret)
    this.teams.set(`Bearer ${secret}`, team)
    return { type: 'http', name: TEAM_SERVER, url, headers: [{ name: 'Authorization', value: `Bearer ${secret}` }] }
  }

  /**
   * Refuse further calls of one Session.
   * @param sessionId - harness Session.
   */
  remove(sessionId: string): void {
    this.teams.delete(`Bearer ${this.secrets.get(sessionId)}`)
    this.secrets.delete(sessionId)
  }

  /**
   * Stop the server.
   * @returns resolves once the port is closed.
   */
  async dispose(): Promise<void> {
    this.teams.clear()
    const running = this.listening
    this.listening = undefined
    if (running === undefined) return
    const { server } = await running
    const closed = new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    server.closeAllConnections()
    await closed
  }

  private async listen(): Promise<{ readonly server: Server; readonly url: string }> {
    const handle = toNodeHandler({
      fetch: async (request) => {
        const team = this.teams.get(request.headers.get('authorization') ?? '')
        if (team === undefined) return new Response(null, { status: 401 })
        return createMcpHandler(() => serve(team)).fetch(request)
      },
    })
    const server = createServer((request, response) => { void handle(request as NodeIncomingMessageLike, response) })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => { resolve() })
    })
    const address = server.address()
    /* v8 ignore next 2 -- a TCP server that is listening has an address object */
    if (address === null || typeof address === 'string') {
      throw /* plain-error: Node reports an address object for every listening TCP server. */ new Error('llm-acp: tool server has no port')
    }
    return { server, url: `http://127.0.0.1:${address.port}/mcp` }
  }
}
