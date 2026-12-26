import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { expect, it } from 'vitest'
import { discoverAgents } from '../src/discovery.ts'

const codex = { name: 'Codex', provider: 'codex', command: 'npx', args: ['-y', '@agentclientprotocol/codex-acp'], enabled: true }

it('never infers an installed CLI from npx alone and ignores relative PATH entries', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ade-scan-'))
  try {
    writeFileSync(join(dir, 'npx'), '', { mode: 0o755 })
    mkdirSync(join(dir, 'fake-acp'))
    if (process.platform !== 'win32') writeFileSync(join(dir, 'private-acp'), '', { mode: 0o600 })
    expect(await discoverAgents([codex], ['', '.', dir, join(dir, 'missing')].join(delimiter))).toEqual([])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

it('discovers native commands, standalone adapters and built-ins once without executing them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ade-scan-'))
  try {
    const other = join(dir, 'other')
    mkdirSync(other)
    const marker = join(dir, 'executed')
    for (const name of ['codex', 'codex-acp', 'agy', 'kiro-cli', 'local-acp', 'unrelated', 'other/local-acp']) {
      writeFileSync(join(dir, name), '#!/bin/sh\ntouch "' + marker + '"\n', { mode: 0o755 })
    }
    const found = await discoverAgents([codex], [dir, other, dir].join(delimiter))
    expect(found).toHaveLength(4)
    expect(found).toContainEqual({ path: join(dir, 'codex-acp'), agent: codex })
    expect(found.find(row => row.agent.provider === 'agy')?.agent.args).toEqual(['acp'])
    expect(found.find(row => row.agent.provider === 'kiro-cli')?.agent.args).toEqual(['acp'])
    expect(found.find(row => row.agent.provider === 'local-acp')?.agent.command).toBe(join(dir, 'local-acp'))
    expect(existsSync(marker)).toBe(false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
