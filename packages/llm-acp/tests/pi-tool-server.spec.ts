/** pi receives the team tool server through a temporary agent directory. */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import type { McpServer, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { AcpConnection } from '../src/connection.ts'
import { PI_AGENT_DIR, withPiToolServer } from '../src/pi-tool-server.ts'

const fakeAgent = fileURLToPath(new URL('./fake-acp-agent.ts', import.meta.url))
const dirs: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `llm-acp-${name}-`))
  dirs.push(dir)
  return dir
}

const server: McpServer = {
  type: 'http',
  name: 'teammates',
  url: 'http://127.0.0.1:4321/mcp',
  headers: [{ name: 'Authorization', value: 'Bearer super-secret' }],
}

describe('pi tool server delivery', () => {
  it('mirrors the agent directory, merges mcp.json, and cleans up', () => {
    const root = tempDir('pi')
    const userDir = join(root, 'agent')
    mkdirSync(join(userDir, 'extensions'), { recursive: true })
    writeFileSync(join(userDir, 'settings.json'), '{"quietStartup":true}')
    writeFileSync(join(userDir, 'auth.json'), '{"token":"keep"}')
    writeFileSync(join(userDir, 'mcp.json'), JSON.stringify({
      autoEnableCodemode: false,
      mcpServers: { other: { command: 'npx', args: ['-y', 'other'] } },
    }))
    const prepared = withPiToolServer(server, { [PI_AGENT_DIR]: userDir }, {})
    const dir = prepared.env[PI_AGENT_DIR] ?? ''
    expect(dir).not.toBe(userDir)
    expect(prepared.env.DSH_ACP_TEAM_HEADER_0).toBe('Bearer super-secret')
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    expect(statSync(join(dir, 'mcp.json')).mode & 0o777).toBe(0o600)
    const config = JSON.parse(readFileSync(join(dir, 'mcp.json'), 'utf8')) as Record<string, unknown>
    expect(config).toEqual({
      autoEnableCodemode: false,
      mcpServers: {
        other: { command: 'npx', args: ['-y', 'other'] },
        teammates: {
          url: server.url,
          headers: { Authorization: '${DSH_ACP_TEAM_HEADER_0}' },
          exposure: 'direct',
          description: 'Ask other coding agents and models for help, such as a review or a second opinion.',
        },
      },
    })
    expect(JSON.stringify(config)).not.toContain('super-secret')
    expect(readFileSync(join(dir, 'settings.json'), 'utf8')).toBe('{"quietStartup":true}')
    expect(lstatSync(join(dir, 'extensions')).isSymbolicLink()).toBe(true)
    prepared.dispose()
    expect(existsSync(dir)).toBe(false)
    expect(readFileSync(join(userDir, 'settings.json'), 'utf8')).toBe('{"quietStartup":true}')
    expect(readFileSync(join(userDir, 'auth.json'), 'utf8')).toBe('{"token":"keep"}')
    expect(JSON.parse(readFileSync(join(userDir, 'mcp.json'), 'utf8'))).toEqual({
      autoEnableCodemode: false,
      mcpServers: { other: { command: 'npx', args: ['-y', 'other'] } },
    })
  })

  it('works without an mcp.json and reads the agent directory from the parent environment', () => {
    const root = tempDir('pi-missing')
    const userDir = join(root, 'missing')
    const prepared = withPiToolServer(server, {}, { [PI_AGENT_DIR]: userDir })
    const dir = prepared.env[PI_AGENT_DIR] ?? ''
    const config = JSON.parse(readFileSync(join(dir, 'mcp.json'), 'utf8')) as {
      mcpServers: Record<string, unknown>
    }
    expect(Object.keys(config.mcpServers)).toEqual(['teammates'])
    prepared.dispose()
  })

  it('gives pi the tool server through its environment and removes the directory on dispose', async () => {
    const root = tempDir('pi-open')
    const userDir = join(root, 'agent')
    mkdirSync(userDir, { recursive: true })
    writeFileSync(join(userDir, 'settings.json'), '{}')
    const envFile = join(root, 'env.json')
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(LocalSubprocessRuntime)
    const connection = await AcpConnection.open({
      command: process.execPath,
      args: [fakeAgent],
      env: { FAKE_ENV_FILE: envFile, [PI_AGENT_DIR]: userDir },
      cwd: tempDir('pi-open-cwd'),
      disposeEofGraceMs: 6_000,
      disposeGraceMs: 3_000,
      cancelGraceMs: 15_000,
      toolServer: server,
      toolServerDelivery: 'pi',
      spawn: spec => ctx.subprocess.spawn(spec),
      answerPermission: (): Promise<RequestPermissionResponse> => Promise.resolve({ outcome: { outcome: 'cancelled' } }),
    }, new AbortController().signal)
    const seen = JSON.parse(readFileSync(envFile, 'utf8')) as { piAgentDir: string; teamHeader: string }
    expect(seen.piAgentDir).not.toBe(userDir)
    expect(seen.teamHeader).toBe('Bearer super-secret')
    expect(JSON.parse(readFileSync(join(seen.piAgentDir, 'mcp.json'), 'utf8'))).toMatchObject({
      mcpServers: { teammates: { url: server.url, exposure: 'direct' } },
    })
    await connection.dispose()
    expect(existsSync(seen.piAgentDir)).toBe(false)
  })

  it('removes the directory when the agent fails to open a session', async () => {
    const root = tempDir('pi-fail')
    const userDir = join(root, 'agent')
    mkdirSync(userDir, { recursive: true })
    const envFile = join(root, 'env.json')
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(LocalSubprocessRuntime)
    await expect(AcpConnection.open({
      command: process.execPath,
      args: [fakeAgent],
      env: { FAKE_ENV_FILE: envFile, FAKE_NO_SESSION_ID: '1', [PI_AGENT_DIR]: userDir },
      cwd: tempDir('pi-fail-cwd'),
      disposeEofGraceMs: 6_000,
      disposeGraceMs: 3_000,
      cancelGraceMs: 15_000,
      toolServer: server,
      toolServerDelivery: 'pi',
      spawn: spec => ctx.subprocess.spawn(spec),
      answerPermission: (): Promise<RequestPermissionResponse> => Promise.resolve({ outcome: { outcome: 'cancelled' } }),
    }, new AbortController().signal)).rejects.toThrow('no session id')
    const seen = JSON.parse(readFileSync(envFile, 'utf8')) as { piAgentDir: string }
    expect(existsSync(seen.piAgentDir)).toBe(false)
  })
})
