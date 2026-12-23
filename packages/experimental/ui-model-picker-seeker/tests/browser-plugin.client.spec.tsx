// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply as hostApply } from '../src/index.ts'
import { createFavorites, FAVORITES_KEY } from '../src/client/favorites.ts'
import { apply, inject } from '../src/client/index.ts'
import type { ModelPickerInjected } from '../src/client/ModelPicker.tsx'

const SEAT = 'conversation.input.model'

afterEach(() => { localStorage.clear() })

async function bench() {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({ name: 'root', children: { [SEAT]: { kind: 'single', scope: 'session' } } } as never, () => null)
  slots.register({ name: SEAT } as never, () => null)
  const dictionaries: string[] = []
  ctx.provide('locale', {
    register: (ns: string) => {
      dictionaries.push(ns)
      return () => { dictionaries.splice(dictionaries.indexOf(ns), 1) }
    },
    bind: (ns: string) => (key: string) => `${ns}:${key}`,
    resolveText: (text: unknown) => text,
  } as never)
  ctx.provide('uiResponsive', {} as never)
  const directory = {
    store: createSnapshotStore({}),
    load: vi.fn(() => Promise.reject(new Error('offline'))),
    select: vi.fn(() => Promise.resolve(undefined)),
  }
  ctx.provide('modelDirectories', { directoryFor: () => directory } as never)
  const addresses: Record<string, unknown> = { fork: { mode: 'continuable' }, task: { mode: 'one-shot' } }
  ctx.provide('sessions', { subagentAddress: (id: string) => addresses[id] } as never)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  await ctx.plugin(function settled() {}).await()
  return { slots, dictionaries, directory, fiber }
}

describe('Seeker model picker plugin', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('renders in place of the shared selector and gives the seat back when it stops', async () => {
    const { slots, dictionaries, fiber } = await bench()
    const ranks = () => slots.entries(SEAT).map(entry => entry.options.priority ?? 0)
    expect(ranks()).toEqual([-1, 0])
    expect(dictionaries).toEqual(['ui-model-picker-seeker'])
    await fiber.dispose()
    expect(ranks()).toEqual([0])
    expect(dictionaries).toEqual([])
  })

  it('reads and changes the shared selection of the Session', async () => {
    const { slots, directory } = await bench()
    const create = (id: string): ModelPickerInjected => slots.entries(SEAT)[0]?.inject?.(id as never) as never
    const face = create('main')
    expect(face.directory).toBe(directory.store)
    expect(face.shared('menu.model')).toBe('model:menu.model')
    expect(face.resolveText('Beta')).toBe('Beta')
    face.load()
    await face.select({ provider: 'a', model: 'b' })
    expect(directory.load).toHaveBeenCalledOnce()
    expect(directory.select).toHaveBeenCalledWith({ provider: 'a', model: 'b' })
    expect(['main', 'fork', 'task'].map(id => create(id).available)).toEqual([true, true, false])
  })
})

describe('favorites', () => {
  it('adds and removes keys and restores them in a new window', () => {
    const favorites = createFavorites()
    const listener = vi.fn()
    favorites.subscribe(listener)
    favorites.toggle('one')
    favorites.toggle('two')
    favorites.toggle('one')
    expect(listener).toHaveBeenCalled()
    expect(createFavorites().getSnapshot()).toEqual(['two'])
  })

  it('ignores stored values it did not write', () => {
    localStorage.setItem(FAVORITES_KEY, '["one", 2]')
    const mixed = createFavorites()
    expect(mixed.getSnapshot()).toEqual(['one'])
    expect(mixed.getSnapshot()).toBe(mixed.getSnapshot())
    localStorage.setItem(FAVORITES_KEY, '{"one":true}')
    expect(createFavorites().getSnapshot()).toEqual([])
  })
})
