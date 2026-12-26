/** The launcher and live settings use the same translation from preferences to a Cordis layer. */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { z } from 'zod'
import type { Choices, Provider, ProviderView } from './types.ts'

export const native = 'deepseek-official'
const field = z.string().trim().min(1).max(512).regex(/^[^\r\n\0]+$/u)
const provider = z.object({
  provider: field.regex(/^[a-z][a-z0-9_-]{0,63}$/u),
  name: field.max(100),
  command: field,
  args: z.array(z.string().max(4096).regex(/^[^\0\r\n]*$/u)).max(128).default([]),
  enabled: z.boolean().default(true),
})

const preferences = z.object({
  primary: field,
  deepseek: z.boolean(),
  removed: z.array(z.string()),
  disabled: z.array(z.string()),
  custom: z.array(provider),
})

export const choices = z.object({
  agents: z.array(provider).max(100),
  deepseek: z.boolean(),
  primary: field,
}).refine(({ agents, deepseek, primary }) => {
  const ids = new Set([native, 'deepseek-account', 'constructor', 'prototype'])
  for (const agent of agents) {
    if (ids.has(agent.provider)) return false
    ids.add(agent.provider)
  }
  return primary === native ? deepseek : agents.some(agent => agent.enabled && agent.provider === primary)
})

/** Keep custom commands and built-in preferences, so an upgrade can replace the shipped commands. */
export function preferencesFor(input: Choices, builtins: Provider[]): string {
  const { agents, primary, deepseek } = choices.parse(input)
  const ids = new Set(builtins.map(row => row.provider))
  return JSON.stringify({
    primary, deepseek,
    removed: builtins.filter(row => !agents.some(agent => agent.provider === row.provider)).map(row => row.provider),
    disabled: agents.filter(row => ids.has(row.provider) && !row.enabled).map(row => row.provider),
    custom: agents.filter(row => !ids.has(row.provider)),
  }, null, 2) + '\n'
}

/** Apply the saved choices to this release's roster. */
export function restoreProviders(text: string, builtins: Provider[], primary: string): Choices {
  if (!text) return { agents: builtins, primary, deepseek: false }
  const saved = preferences.parse(JSON.parse(text))
  const ids = new Set(builtins.map(row => row.provider))
  const migrate = (id: string): string => id === 'gemini' && ids.has('agy') && !ids.has(id) ? 'agy' : id
  const removed = new Set(saved.removed.map(migrate))
  const disabled = new Set(saved.disabled.map(migrate))
  // A discovered command can become a built-in on upgrade. Its explicit state wins over a renamed predecessor.
  for (const row of saved.custom) {
    if (!ids.has(row.provider)) continue
    removed.delete(row.provider)
    if (row.enabled) disabled.delete(row.provider)
    else disabled.add(row.provider)
  }
  const agents = [
    ...builtins.filter(row => !removed.has(row.provider)).map(row => ({ ...row, enabled: !disabled.has(row.provider) })),
    ...saved.custom.filter(row => !ids.has(row.provider)),
  ]
  const wanted = saved.custom.some(row => row.provider === saved.primary) ? saved.primary : migrate(saved.primary)
  const active = agents.filter(agent => agent.enabled)
  const selected = active.some(row => row.provider === wanted) || (wanted === native && saved.deepseek)
    ? wanted : active[0]?.provider ?? native
  return choices.parse({ agents, primary: selected, deepseek: saved.deepseek })
}

/** Replace a private settings file without exposing a partial document to another reader. */
export function replace(file: string, text: string): void {
  const temp = file + '.' + randomUUID()
  try {
    writeFileSync(temp, text, { mode: 0o600, flag: 'wx' })
    renameSync(temp, file)
  } finally { rmSync(temp, { force: true }) }
}

/** Read editable values and generate the runtime layer from trusted built-ins and validated custom routes. */
export function providerLayer(home: string, base: string, forced = false, override?: string) {
  const file = resolve(home, 'ade-providers.json')
  const overlay = resolve(home, 'cache', 'ade-providers.overlay.json')
  const text = override ?? (existsSync(file) ? readFileSync(file, 'utf8') : '')
  const defaults = loadOverlayPatches('dsh', base)
  const config: unknown = defaults.flatMap(row => row.insert ?? []).find(row => row.id === 'llm-acp')?.config
  const shipped = z.object({ agents: z.array(provider.extend({ toolServerDelivery: z.string().optional() })) }).parse(config).agents
  const builtins = shipped.map(row => provider.parse(row))
  const primary = z.object({ provider: field }).parse(defaults.find(row => row.id === 'agent-default-model')?.config).provider
  const saved = restoreProviders(text, builtins, primary)
  const view: ProviderView = {
    ...saved, builtins, forced, deepseek: forced || saved.deepseek, revision: createHash('sha256').update(text).digest('hex'),
  }
  const routes = saved.agents.filter(row => row.enabled).map(({ provider, name, command, args }) => ({
    provider, name, command, args, toolServerDelivery: shipped.find(row => row.provider === provider)?.toolServerDelivery,
  }))
  const direct = saved.primary === native
  const patches: object[] = text ? [
    { id: 'llm-acp', disabled: routes.length === 0, config: { agents: routes } },
    { id: 'agent-default-model', config: { provider: saved.primary, model: direct ? 'deepseek-flash' : 'agent' } },
    // selectedDefault is volatile. Replacing the registry itself would invalidate live Session bindings.
    { id: 'agent-preset-registry', config: { default: 'ade', selectedDefault: direct ? 'standard' : 'ade' } },
  ] : []
  if (saved.deepseek) {
    for (const row of loadOverlayPatches('dsh', join(dirname(base), 'ade-deepseek.overlay.yml'))) {
      patches.push(row.id === 'ui-cua' ? { id: row.id, disabled: !['darwin', 'win32'].includes(process.platform) } : row)
    }
  }
  return { view, file, text, overlay, patch: JSON.stringify(patches, null, 2) + '\n', persisted: saved.deepseek }
}

/** Create the launch layer on every boot so removed plugins cannot survive in the cache. */
export function prepareProviders(home: string, base: string): string {
  const { overlay, patch } = providerLayer(home, base)
  mkdirSync(dirname(overlay), { recursive: true })
  replace(overlay, patch)
  return overlay
}
