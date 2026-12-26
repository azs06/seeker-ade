import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { choices, native, preferencesFor, prepareProviders, providerLayer, replace, restoreProviders } from '../src/providers.ts'

const base = resolve(import.meta.dirname, '../../../overlays/ade.overlay.yml')
const external = (provider: string) => ({ provider, name: provider, command: provider, args: ['acp'], enabled: true })

it('regenerates the same launch layer with enabled commands and Pi delivery intact', () => {
  const home = mkdtempSync(join(tmpdir(), 'ade-providers-'))
  try {
    const fixture = join(home, 'ade.overlay.yml')
    const source = readFileSync(base, 'utf8')
    writeFileSync(fixture, source.includes('toolServerDelivery: pi') ? source
      : source.replace('provider: pi\n', 'provider: pi\n            toolServerDelivery: pi\n'))
    const { file, view } = providerLayer(home, fixture)
    expect(view.deepseek).toBe(false)
    const pi = view.agents.find(agent => agent.provider === 'pi')!
    const custom = { ...external('custom'), args: ['a b', '--stdio'] }
    const agents = [pi, custom, { ...external('off'), enabled: false }]
    const saved = preferencesFor({ agents, primary: 'custom', deepseek: false }, view.builtins)
    expect(saved).not.toContain('pi-acp')
    replace(file, saved)
    const text = readFileSync(prepareProviders(home, fixture), 'utf8')
    expect(text).toEqual(providerLayer(home, fixture, false, saved).patch)
    expect(JSON.parse(text)).toMatchObject([
      { id: 'llm-acp', config: { agents: [{ provider: 'pi', toolServerDelivery: 'pi' }, { provider: 'custom', args: custom.args }] } },
      { id: 'agent-default-model', config: { provider: 'custom' } },
      { id: 'agent-preset-registry', config: { selectedDefault: 'ade' } },
    ])
  } finally { rmSync(home, { recursive: true, force: true }) }
})

it('supports native-only sessions and a temporary CLI opt-in', () => {
  const home = tmpdir()
  const { view, persisted } = providerLayer(home, base, true, '')
  expect(view.deepseek).toBe(true)
  expect(persisted).toBe(false)
  const saved = preferencesFor({ agents: [], primary: native, deepseek: true }, view.builtins)
  const rows: unknown = JSON.parse(providerLayer(home, base, false, saved).patch)
  expect(rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'llm-acp', disabled: true }),
    expect.objectContaining({ id: 'llm-deepseek', disabled: false }),
    { id: 'agent-preset-registry', config: { default: 'ade', selectedDefault: 'standard' } },
  ]))
})

it('inherits renamed built-ins without reviving disabled or removed agents', () => {
  const old = external('gemini')
  const next = external('agy')
  const pi = external('pi')
  const migrate = (agents: typeof old[], primary = 'pi') => restoreProviders(
    preferencesFor({ primary, agents, deepseek: false }, [old, pi]), [next, pi], 'pi',
  )
  expect(migrate([old, pi], 'gemini')).toMatchObject({ primary: 'agy', agents: [next, pi] })
  expect(migrate([{ ...old, enabled: false }, pi]).agents).toEqual([{ ...next, enabled: false }, pi])
  expect(migrate([pi]).agents).toEqual([pi])
  const local = { ...next, command: '/bin/agy' }
  expect(migrate([local, pi], 'agy')).toMatchObject({ primary: 'agy', agents: [next, pi] })
  expect(migrate([old, { ...local, enabled: false }, pi]).agents).toEqual([{ ...next, enabled: false }, pi])
})

it('rejects reserved, duplicate, invalid, and inactive provider choices', () => {
  const pi = external('pi')
  for (const agents of [[pi, pi], [pi, external(native)], [pi, external('a b')], [{ ...pi, enabled: false }], []]) {
    expect(choices.safeParse({ agents, primary: 'pi', deepseek: false }).success).toBe(false)
  }
})
