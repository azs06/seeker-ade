/**
 * Gives pi the team tool server through pi's own `mcp.json`. pi-acp ignores
 * ACP `mcpServers`, but pi reads `<agent-dir>/mcp.json`, so a temporary agent
 * directory mirrors the user's entries and adds the server, and
 * `PI_CODING_AGENT_DIR` points pi at it.
 * @module @deepseek-ai/dsh-llm-acp/pi-tool-server
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { McpServer } from '@agentclientprotocol/sdk'
import { TEAM_SERVER } from './team-server.ts'

/** Environment variable pi reads the agent directory from. */
export const PI_AGENT_DIR = 'PI_CODING_AGENT_DIR'
/** Environment variable prefix for the tool server's headers. */
const HEADER_ENV = 'DSH_ACP_TEAM_HEADER'
/** Description pi lists with the server in its system prompt. */
const DESCRIPTION = 'Ask other coding agents and models for help, such as a review or a second opinion.'

/** A one-off environment for a pi process, and cleanup of its temporary agent directory. */
export interface PiToolServer {
  /** Environment to spawn pi with. */
  readonly env: Readonly<Record<string, string>>
  /** Remove the temporary agent directory. */
  readonly dispose: () => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Read the user's `mcp.json`, keeping top-level fields; a missing or invalid file counts as empty. */
function readConfig(userDir: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(userDir, 'mcp.json'), 'utf8'))
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * Build the environment that makes pi connect to `toolServer`: mirror the
 * user's pi agent directory in a temporary one, add the server to a copy of
 * its `mcp.json`, and put header values in environment variables so the file
 * holds no secret.
 * @param toolServer - the team tool server offered to this Session.
 * @param env - the route's explicit environment.
 * @param parentEnv - the host environment, consulted for an agent directory override.
 * @returns the environment and the cleanup for the temporary directory.
 */
export function withPiToolServer(
  toolServer: McpServer,
  env: Readonly<Record<string, string>>,
  parentEnv: Readonly<Record<string, string | undefined>> = process.env,
): PiToolServer {
  if (!('type' in toolServer) || toolServer.type !== 'http') {
    throw /* plain-error: the team server is always HTTP. */ new Error('llm-acp: pi needs an HTTP team tool server')
  }
  const userDir = env[PI_AGENT_DIR] ?? parentEnv[PI_AGENT_DIR] ?? join(homedir(), '.pi', 'agent')
  const headers: Record<string, string> = {}
  const extraEnv: Record<string, string> = {}
  toolServer.headers.forEach((header, index) => {
    const key = `${HEADER_ENV}_${index}`
    extraEnv[key] = header.value
    headers[header.name] = `\${${key}}`
  })
  const config = readConfig(userDir)
  const servers = isRecord(config.mcpServers) ? { ...config.mcpServers } : {}
  servers[TEAM_SERVER] = {
    url: toolServer.url,
    ...Object.keys(headers).length === 0 ? {} : { headers },
    exposure: 'direct',
    description: DESCRIPTION,
  }
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-agent-'))
  try {
    chmodSync(dir, 0o700)
    if (existsSync(userDir)) {
      for (const name of readdirSync(userDir)) {
        if (name === 'mcp.json') continue
        symlinkSync(join(userDir, name), join(dir, name))
      }
    }
    const file = join(dir, 'mcp.json')
    writeFileSync(file, `${JSON.stringify({ ...config, mcpServers: servers }, null, 2)}\n`, { mode: 0o600 })
    chmodSync(file, 0o600)
  } catch (error: unknown) {
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
  return {
    env: { ...env, ...extraEnv, [PI_AGENT_DIR]: dir },
    dispose: () => { rmSync(dir, { recursive: true, force: true }) },
  }
}
