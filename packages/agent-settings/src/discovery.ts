/** Inspect executable names on the Host without running commands or installing adapters. */
import { constants } from 'node:fs'
import { access, readdir, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import type { Candidate, Provider } from './types.ts'

const adapters: Record<string, string[]> = {
  'claude-code': ['claude-agent-acp', 'claude'],
  codex: ['codex-acp', 'codex'],
  pi: ['pi-acp', 'pi'],
  gemini: ['gemini'],
}
const commands = [
  ['agy', 'Antigravity', 'acp'],
  ['kiro-cli', 'Kiro CLI', 'acp'],
  ['vibe-acp', 'Mistral Vibe'],
] as const

async function executable(file: string): Promise<boolean> {
  try {
    if (!(await stat(file)).isFile()) return false
    await access(file, constants.X_OK)
    return true
  } catch { return false }
}

/** Prefer the first executable on PATH. Ignore relative entries that change with the Session workspace. */
export async function discoverAgents(builtins: Provider[], search = process.env.PATH ?? ''): Promise<Candidate[]> {
  const names = new Set<string>(commands.map(([name]) => name))
  for (const agent of builtins) {
    for (const name of adapters[agent.provider] ?? [agent.command]) names.add(name)
  }
  const found = new Map<string, string>()
  for (const dir of new Set(search.split(delimiter).filter(isAbsolute))) {
    const files = await readdir(dir).catch(() => [])
    for (const entry of files) {
      const name = process.platform === 'win32' ? entry.toLowerCase().replace(/\.(exe|cmd|bat|com)$/u, '') : entry
      if (found.has(name) || (!names.has(name) && !/^[a-z][a-z0-9_-]{0,59}-acp$/u.test(name))) continue
      const file = join(dir, entry)
      if (await executable(file)) found.set(name, file)
    }
  }
  const results: Candidate[] = []
  for (const agent of builtins) {
    const aliases = adapters[agent.provider] ?? [agent.command]
    const path = aliases.map(name => found.get(name)).find(Boolean)
    if (path) results.push({ agent, path })
    for (const name of aliases) found.delete(name)
  }
  for (const [provider, path] of found) {
    const spec = commands.find(([id]) => id === provider)
    const agent = { provider, name: spec?.[1] ?? provider, command: path, args: spec?.[2] ? [spec[2]] : [], enabled: true }
    results.push({ agent, path })
  }
  return results.sort((a, b) => a.agent.name.localeCompare(b.agent.name))
}
