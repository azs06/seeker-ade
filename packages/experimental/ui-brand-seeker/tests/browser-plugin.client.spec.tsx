// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { apply, inject } from '../src/client/index.ts'
import { brandName, DolphinMark } from '../src/client/Brand.tsx'
import { apply as hostApply } from '../src/index.ts'

afterEach(() => {
  cleanup()
})

const HOLES = ['sidebar.brand.mark', 'sidebar.brand.name', 'conversation.hero.brand.mark', 'conversation.hero.headline'] as const

async function bench(declare = true) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const dictionaries: string[] = []
  ctx.provide('locale', {
    register: (ns: string) => {
      dictionaries.push(ns)
      return () => { dictionaries.splice(dictionaries.indexOf(ns), 1) }
    },
    bind: () => (key: string) => key === 'brand.name' ? 'Seeker ADE' : key,
  } as never)
  const slots = ctx.get('slots') as SlotRegistry
  const declareHoles = () => slots.register({
    name: 'root',
    children: Object.fromEntries(HOLES.map(name => [name, { kind: name === 'conversation.hero.headline' ? 'hoc' : 'single', scope: 'root' }])),
  } as never, () => null)
  const disposeHoles = declare ? declareHoles() : undefined
  return { ctx, slots, dictionaries, declareHoles, disposeHoles }
}

describe('Seeker browser-brand plugin', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('declares the slot registry and locale services', () => {
    expect(inject).toEqual(['slots', 'locale'])
  })

  it('fills declarations before or after apply and removes every occupant and dictionary on teardown', async () => {
    const before = await bench()
    const fiber = before.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    for (const hole of HOLES) expect(before.slots.entries(hole)).toHaveLength(1)
    expect(before.dictionaries).toEqual(['ui-brand-seeker'])

    before.disposeHoles?.()
    for (const hole of HOLES) expect(before.slots.entries(hole)).toHaveLength(0)
    before.declareHoles()
    await Promise.resolve()
    for (const hole of HOLES) expect(before.slots.entries(hole)).toHaveLength(1)

    await fiber.dispose()
    for (const hole of HOLES) expect(before.slots.entries(hole)).toHaveLength(0)
    expect(before.dictionaries).toEqual([])

    const after = await bench(false)
    await after.ctx.plugin({ inject: [...inject], apply }).await()
    for (const hole of HOLES) expect(after.slots.entries(hole)).toHaveLength(0)
    after.declareHoles()
    await Promise.resolve()
    for (const hole of HOLES) expect(after.slots.entries(hole)).toHaveLength(1)
  })

  it('renders the registered name from the plugin dictionary', async () => {
    const subject = await bench()
    await subject.ctx.plugin({ inject: [...inject], apply }).await()
    const [entry] = subject.slots.entries('sidebar.brand.name')
    const Name = entry?.component as () => React.JSX.Element
    expect(render(<Name />).container.textContent).toBe('Seeker ADE')
  })

  it('shows the plugin name in the browser tab', async () => {
    document.title = 'DeepSeek Harness'
    const { ctx } = await bench()
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(document.title).toBe('Seeker ADE')
    await fiber.dispose()
  })

  it('renders the dolphin at each requested size in the current text color', () => {
    const mark = render(<DolphinMark size={34} />)
    const svg = mark.container.querySelector('svg')
    expect(svg?.getAttribute('width')).toBe('34')
    expect(svg?.getAttribute('fill')).toBe('currentColor')
    mark.rerender(<DolphinMark size={24} />)
    expect(mark.container.querySelector('svg')?.getAttribute('height')).toBe('24')
  })

  it('reads the name on every render', () => {
    let name = 'First'
    const Name = brandName(() => name)
    const view = render(<Name />)
    name = 'Second'
    view.rerender(<Name />)
    expect(view.container.textContent).toBe('Second')
  })
})
