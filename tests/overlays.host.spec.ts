/**
 * The ADE example overlay edits only rows the Web bundles declare, so a
 * renamed bundle row cannot turn one of its `disabled: true` entries into a
 * silently skipped patch, and its user guide lists exactly the rows it disables.
 * The opt-in DeepSeek overlay only re-enables rows the ADE overlay disables.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'

const root = resolve(import.meta.dirname, '..')
const overlay = resolve(root, 'overlays/ade.overlay.yml')
const deepseekOverlay = resolve(root, 'overlays/ade-deepseek.overlay.yml')
const bundles = ['node_modules/@deepseek-ai/dsh-base', 'node_modules/@deepseek-ai/dsh-web-app']

interface Row { id?: unknown; config?: unknown; insert?: unknown }

/** Every row id a patch list declares, including inserted rows, group members, and preset children. */
function collectIds(rows: unknown, into: Set<string>): Set<string> {
  if (!Array.isArray(rows)) return into
  for (const row of rows as Row[]) {
    if (typeof row.id === 'string') into.add(row.id)
    collectIds(row.insert, into)
    collectIds(row.config, into)
    if (row.config !== null && typeof row.config === 'object') collectIds((row.config as { plugins?: unknown }).plugins, into)
  }
  return into
}

/** Row ids of the Web profile's bundle layers, read from each bundle's declared patch files. */
function bundleIds(): Set<string> {
  const ids = new Set<string>()
  for (const bundle of bundles) {
    const manifest = JSON.parse(readFileSync(resolve(root, bundle, 'package.json'), 'utf8')) as { dsh: { bundle: { patch: string | string[] } } }
    for (const file of ([] as string[]).concat(manifest.dsh.bundle.patch)) {
      collectIds(parseEntryYaml(readFileSync(resolve(root, bundle, file), 'utf8')), ids)
    }
  }
  return ids
}

const patches: PatchOptions[] = loadOverlayPatches('ade-overlay-test', overlay)
const edits = patches.filter(patch => patch.insert === undefined)
const disabled = edits.filter(patch => patch.disabled === true).map(patch => patch.id)

describe('ADE example overlay', () => {
  it('edits only rows of the Web bundles and inserts only new ids', () => {
    const known = bundleIds()
    expect(edits.map(patch => patch.id).filter(id => id === undefined || !known.has(id))).toEqual([])
    const inserted = patches.flatMap(patch => patch.insert ?? []).map(row => row.id)
    expect(inserted).toEqual([
      'llm-acp', 'preset-ade', 'ui-brand-seeker', 'ui-model-picker-seeker', 'network-access', 'agent-settings',
      'worktree', 'forge', 'forge-github', 'forge-gitlab', 'forge-session', 'forge-panel',
    ])
    expect(inserted.filter(id => id !== undefined && known.has(id))).toEqual([])
  })

  it('inserts the forge bundle rows unchanged, without the model tool', () => {
    const file = resolve(root, 'node_modules/@deepseek-ai/dsh-experimental-forge-bundle/cordis.patch.yml')
    const bundle = (parseEntryYaml(readFileSync(file, 'utf8')) as PatchOptions[]).flatMap(patch => patch.insert ?? [])
    const inserted = patches.flatMap(patch => patch.insert ?? [])
    expect(inserted.slice(6)).toEqual(bundle.filter(row => row.id !== 'tool-worktree'))
  })

  it('makes the ADE preset and an ACP route the defaults', () => {
    const preset = patches.flatMap(patch => patch.insert ?? []).find(row => row.id === 'preset-ade')
    expect(preset?.config).toMatchObject({ id: 'ade', plugins: [] })
    expect(edits.find(patch => patch.id === 'agent-preset-registry')?.config).toEqual({ default: 'ade' })
    expect(edits.find(patch => patch.id === 'agent-default-model')?.config).toEqual({ provider: 'claude-code', model: 'agent' })
  })

  it('lists every disabled row in its guide', () => {
    const table = readFileSync(resolve(root, 'docs/guide.md'), 'utf8').split('\n').filter(line => line.startsWith('| '))
    const listed = table.flatMap(line => [...line.matchAll(/`([a-z0-9-]+)`/g)].map(match => match[1]))
    expect(new Set(listed)).toEqual(new Set(disabled))
  })

  it('re-enables in the DeepSeek overlay only rows it disables', () => {
    const deepseek = loadOverlayPatches('ade-deepseek-overlay-test', deepseekOverlay)
    expect(deepseek.filter(patch => patch.insert !== undefined)).toEqual([])
    const reenabled = deepseek.filter(patch => patch.disabled !== undefined).map(patch => patch.id)
    expect(reenabled.filter(id => id === undefined || !disabled.includes(id))).toEqual([])
    expect(reenabled).toEqual(expect.arrayContaining(['llm-deepseek', 'ui-settings-models', 'ui-subagent', 'cua-runtime']))
    const configured = deepseek.filter(patch => patch.disabled === undefined)
    expect(configured.map(patch => patch.id)).toEqual(['ui-settings-general'])
    const notice = configured[0]?.config as Record<string, unknown> | undefined
    expect(Object.keys(notice ?? {})).toEqual(['welcomeNoticeVersion'])
    expect(typeof notice?.welcomeNoticeVersion).toBe('string')
  })
})
