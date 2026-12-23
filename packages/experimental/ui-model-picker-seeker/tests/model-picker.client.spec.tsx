// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { en as sharedEn } from '@deepseek-ai/dsh-client-ui-model-selection/src/client/locales.ts'
import { createDocumentPortal } from '@deepseek-ai/dsh-client-ui-renderer/src/client/document-portal.tsx'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFavorites } from '../src/client/favorites.ts'
import { en } from '../src/client/locales.ts'
import { ModelPicker } from '../src/client/ModelPicker.tsx'
import { modelKey } from '../src/client/rows.ts'

type Props = ComponentProps<typeof ModelPicker>

const Portal = createDocumentPortal(document)
const scrollIntoView = vi.fn()
let platform = 'Linux x86_64'

function translate(dictionary: Record<string, string>) {
  return (key: string, params: Record<string, unknown> = {}): string =>
    (dictionary[key] ?? key).replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name]))
}

const efforts = [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }]
const groups: ModelDirectoryState['groups'] = [
  {
    id: 'claude-code', name: 'Claude Code', models: [
      { id: 'agent', name: 'Opus', badge: { text: 'Default', tone: 'neutral' }, reasoning: { efforts, defaultEffort: 'medium' } },
      { id: 'sonnet', name: 'Sonnet', reasoning: { efforts, defaultEffort: 'medium' } },
      { id: 'haiku', name: 'Haiku' },
      ...Array.from({ length: 6 }, (_, index) => ({ id: `old-${index}`, name: `Old ${index}` })),
    ],
  },
  { id: 'codex', name: 'Codex', models: [{ id: 'gpt', name: 'GPT', reasoning: { efforts } }] },
]

function setup(overrides: Partial<ModelDirectoryState> = {}, props: Partial<Props> = {}) {
  const directory = createSnapshotStore<ModelDirectoryState>({
    current: { provider: 'claude-code', model: 'agent', reasoningEffort: 'high' },
    routable: true, groups, failures: [], status: 'ready', pending: null, error: null, ...overrides,
  })
  const select = vi.fn<Props['select']>((selection) => {
    directory.update((state) => { state.current = selection })
    return Promise.resolve({ ok: true, value: undefined })
  })
  const load = vi.fn()
  const favorites = createFavorites()
  const element = (extra: Partial<Props> = {}) => (
    <ModelPicker
      locked={false} available directory={directory} favorites={favorites} load={load} select={select}
      resolveText={text => typeof text === 'string' ? text : text.en}
      shared={translate(sharedEn)} t={translate(en)}
      useMobile={() => false} useDocumentPortal={() => Portal} {...props} {...extra}
    />
  )
  const view = render(element())
  return { directory, select, load, favorites, rerender: (extra: Partial<Props>) => { view.rerender(element(extra)) } }
}

const trigger = () => screen.getByRole('button', { expanded: false })
const open = () => { fireEvent.click(trigger()) }
const picker = () => screen.queryByRole('dialog')
const search = () => screen.getByRole('searchbox')
const models = () => within(screen.getByRole('radiogroup', { name: 'Model' })).queryAllByRole('radio')
const model = (name: RegExp) => within(screen.getByRole('radiogroup', { name: 'Model' })).getByRole('radio', { name })
const effort = (name: RegExp) => within(screen.getByRole('radiogroup', { name: 'Reasoning' })).getByRole('radio', { name })
const activeRow = () => document.getElementById(search().getAttribute('aria-activedescendant') ?? '')
const press = (target: Element, key: string, init: object = {}) => fireEvent.keyDown(target, { key, ...init })
const click = async (element: Element) => { await act(async () => { fireEvent.click(element) }) }

beforeEach(() => {
  platform = 'Linux x86_64'
  vi.spyOn(navigator, 'platform', 'get').mockImplementation(() => platform)
  scrollIntoView.mockClear()
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  vi.restoreAllMocks()
})

describe('trigger', () => {
  it('names the agent, the model, and the effort in use', () => {
    setup()
    expect(trigger().textContent).toBe('OpusHigh')
    expect(trigger().title).toBe('Claude Code · Opus · High')
    expect(trigger().getAttribute('aria-label')).toBe('Select model, current Opus, reasoning effort High')
  })

  it('shows an effort the catalog does not list by its id', () => {
    setup({ current: { provider: 'codex', model: 'gpt', reasoningEffort: 'xhigh' } })
    expect(trigger().textContent).toBe('GPTxhigh')
  })

  it('shows the saved effort of a model that lists none, or no effort', () => {
    const { directory } = setup({ current: { provider: 'claude-code', model: 'haiku' } })
    expect(trigger().textContent).toBe('Haiku')
    expect(trigger().getAttribute('aria-label')).toBe('Select model, current Haiku')
    act(() => { directory.update((state) => { state.retainedEffort = 'High' }) })
    expect(trigger().textContent).toBe('HaikuHigh')
  })

  it('states loading, then asks for a model while none is known', () => {
    const { directory } = setup({ current: null, groups: [], status: 'loading' })
    expect(trigger().textContent).toBe('Loading models…')
    open()
    expect(within(picker()!).getByRole('status').textContent).toBe('Loading models…')
    act(() => { directory.update((state) => { state.status = 'ready' }) })
    expect(screen.getByRole('button', { name: 'Select model' })).toBeDefined()
    expect(within(picker()!).getByRole('status').textContent).toBe('No models available.')
    expect(picker()!.textContent).toContain('This model provides no reasoning effort levels.')
  })

  it('is absent when the Session cannot select and disabled while locked', () => {
    const { rerender } = setup({}, { available: false })
    expect(screen.queryByRole('button')).toBeNull()
    rerender({ available: true, locked: true })
    expect((trigger() as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('agent marks', () => {
  it('draws the logo of a known agent and two letters for any other', () => {
    const agents = ['claude-code', 'codex', 'gemini', 'pi', 'opencode', 'deepseek-official', 'deepseek-account', 'other-agent']
    setup({ groups: agents.map(id => ({ id, name: id, models: [] })) })
    open()
    const marks = screen.getAllByRole('tab').slice(1).map(tab => tab.querySelector('svg') === null ? tab.textContent : 'logo')
    expect(marks).toEqual([...agents.slice(1).map(() => 'logo'), 'OA'])
  })
})

describe('layout', () => {
  it('opens on the agent in use with its models, its efforts, and the search focused', () => {
    const { load } = setup()
    open()
    expect(load).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(search())
    expect(screen.getAllByRole('tab').map(tab => [tab.getAttribute('aria-label'), tab.getAttribute('aria-selected')]))
      .toEqual([['Favorites', 'false'], ['Claude Code', 'true'], ['Codex', 'false']])
    expect(models()).toHaveLength(6)
    expect(model(/Opus/).getAttribute('aria-checked')).toBe('true')
    expect(effort(/High/).getAttribute('aria-checked')).toBe('true')
    expect(effort(/Medium/).textContent).toBe('MediumDefault')
  })

  it('shows the remaining models on request', () => {
    setup()
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(models()).toHaveLength(9)
    expect(document.activeElement).toBe(search())
  })

  it('switches agents and searches all of them', () => {
    setup()
    open()
    fireEvent.click(screen.getByRole('tab', { name: 'Codex' }))
    expect(models().map(row => row.textContent)).toEqual(['GPT'])
    fireEvent.change(search(), { target: { value: 'son' } })
    expect(models().map(row => row.textContent)).toEqual(['Claude CodeSonnet'])
    expect(screen.queryByRole('tab', { selected: true })).toBeNull()
    fireEvent.change(search(), { target: { value: 'nothing like it' } })
    expect(screen.getByRole('status').textContent).toBe('No matching models.')
    expect(search().getAttribute('aria-activedescendant')).toBeNull()
  })

  it('keeps starred models under favorites', () => {
    const { favorites } = setup()
    open()
    fireEvent.click(screen.getByRole('tab', { name: 'Favorites' }))
    expect(screen.getByRole('status').textContent).toBe('Star a model to keep it here.')
    fireEvent.click(screen.getByRole('tab', { name: 'Codex' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add GPT to favorites' }))
    expect(favorites.getSnapshot()).toEqual([modelKey('codex', 'gpt')])
    fireEvent.click(screen.getByRole('tab', { name: 'Favorites' }))
    expect(models().map(row => row.textContent)).toEqual(['CodexGPT'])
    fireEvent.click(screen.getByRole('button', { name: 'Remove GPT from favorites' }))
    expect(models()).toEqual([])
  })

  it('reports agents that failed to load and reloads a failed catalog', () => {
    const { load } = setup({ error: 'offline', failures: [{ id: 'pi', name: 'pi', message: 'not found' }] })
    open()
    expect(screen.getByText('pi failed to load: not found')).toBeDefined()
    expect(screen.getByRole('alert').textContent).toContain('Model operation failed: offline')
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(load).toHaveBeenCalledTimes(2)
  })
})

describe('selection', () => {
  it('selects a model with its default effort and stays open for the effort', async () => {
    const { select } = setup()
    open()
    await click(model(/Sonnet/))
    expect(select).toHaveBeenLastCalledWith({ provider: 'claude-code', model: 'sonnet', reasoningEffort: 'medium' })
    expect(picker()).not.toBeNull()
    await click(effort(/Low/))
    expect(select).toHaveBeenLastCalledWith({ provider: 'claude-code', model: 'sonnet', reasoningEffort: 'low' })
    expect(picker()).toBeNull()
    expect(document.activeElement).toBe(trigger())
    expect(trigger().textContent).toBe('SonnetLow')
  })

  it('closes after a model without efforts, and on the choice already in use', async () => {
    const { select } = setup()
    open()
    await click(model(/Opus/))
    expect(picker()).toBeNull()
    open()
    await click(effort(/High/))
    expect(picker()).toBeNull()
    expect(select).not.toHaveBeenCalled()
    open()
    await click(model(/Haiku/))
    expect(select).toHaveBeenCalledWith({ provider: 'claude-code', model: 'haiku' })
    expect(picker()).toBeNull()
  })

  it('offers the agent\'s own effort when the agent names no default', async () => {
    const { select } = setup({ current: { provider: 'codex', model: 'gpt', reasoningEffort: 'low' } })
    open()
    await click(effort(/Default/))
    expect(select).toHaveBeenCalledWith({ provider: 'codex', model: 'gpt' })
    expect(trigger().textContent).toBe('GPTDefault')
    open()
    fireEvent.click(screen.getByRole('tab', { name: 'Claude Code' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Codex' }))
    expect(effort(/Default/).getAttribute('aria-checked')).toBe('true')
  })

  it('marks the pending model and sends nothing else until it settles', async () => {
    const { select } = setup({ pending: { provider: 'claude-code', model: 'sonnet' } })
    open()
    expect(screen.getByRole('button', { expanded: true }).getAttribute('aria-busy')).toBe('true')
    await click(model(/Haiku/))
    expect(select).not.toHaveBeenCalled()
  })

  it('announces a refused selection and keeps the picker open', async () => {
    const answers: Awaited<ReturnType<Props['select']>>[] = [
      { ok: false, error: { code: 'model/unavailable', message: 'gone' } } as never,
      { ok: false, error: { code: 'session/writer-held', message: 'held' } } as never,
      undefined,
    ]
    const { directory } = setup({}, { select: () => {
      directory.update((state) => { state.error = 'gone' })
      return Promise.resolve(answers.shift())
    } })
    open()
    await click(model(/Haiku/))
    expect(screen.getByText('Model operation failed: model/unavailable: gone')).toBeDefined()
    expect(within(picker()!).queryByRole('alert')).toBeNull()
    await click(model(/Haiku/))
    expect(screen.getByText(/already in use/)).toBeDefined()
    await click(model(/Haiku/))
    expect(picker()).not.toBeNull()
  })

  it('drops the notice when its time is over', async () => {
    vi.useFakeTimers()
    try {
      setup({}, { select: () => Promise.resolve({ ok: false, error: { code: 'x', message: 'gone' } } as never) })
      open()
      await click(model(/Haiku/))
      expect(screen.queryByText(/x: gone/)).not.toBeNull()
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
      expect(screen.queryByText(/x: gone/)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ignores an answer that arrives after the composer is gone', async () => {
    let settle = (_result: { ok: true; value: undefined }): void => {}
    setup({}, { select: () => new Promise((resolve) => { settle = resolve }) })
    open()
    fireEvent.click(model(/Haiku/))
    cleanup()
    await act(async () => { settle({ ok: true, value: undefined }) })
    expect(picker()).toBeNull()
  })
})

describe('Ultracode', () => {
  const both = [...efforts, { id: 'default+ultracode', name: 'Ultracode' }, ...efforts.map(({ id, name }) => ({ id: `${id}+ultracode`, name: `${name} · Ultracode` }))]
  const offering: ModelDirectoryState['groups'] = [{ id: 'claude-code', name: 'Claude Code', models: [
    { id: 'agent', name: 'Opus', reasoning: { efforts: both } }, { id: 'haiku', name: 'Haiku', reasoning: { efforts } },
  ] }]
  const toggle = () => screen.getByRole('switch', { name: 'Ultracode' })

  it('switches on and off with the chosen effort and keeps the picker open', async () => {
    const { select } = setup({ groups: offering })
    open()
    expect(within(screen.getByRole('radiogroup', { name: 'Reasoning' })).getAllByRole('radio').map(item => item.textContent)).toEqual(['Default', 'Low', 'Medium', 'High'])
    expect(toggle().getAttribute('aria-checked')).toBe('false')
    await click(toggle())
    expect(select).toHaveBeenLastCalledWith({ provider: 'claude-code', model: 'agent', reasoningEffort: 'high+ultracode' })
    expect(toggle().getAttribute('aria-checked')).toBe('true')
    expect(effort(/High/u).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('button', { expanded: true }).textContent).toBe('OpusHigh · Ultracode')
    await click(toggle())
    expect(select).toHaveBeenLastCalledWith({ provider: 'claude-code', model: 'agent', reasoningEffort: 'high' })
  })

  it('stays on when another effort is chosen, and is named alone with the agent\'s own effort', async () => {
    const { select } = setup({ groups: offering, current: { provider: 'claude-code', model: 'agent', reasoningEffort: 'high+ultracode' } })
    open()
    await click(effort(/Default/u))
    expect(select).toHaveBeenLastCalledWith({ provider: 'claude-code', model: 'agent', reasoningEffort: 'default+ultracode' })
    expect(trigger().textContent).toBe('OpusUltracode')
    open()
    await click(toggle())
    expect(select).toHaveBeenLastCalledWith({ provider: 'claude-code', model: 'agent' })
  })

  it('is absent for a model that does not offer it', () => {
    setup({ groups: offering, current: { provider: 'claude-code', model: 'haiku' } })
    open()
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('is dropped with the next choice when the model turns out not to offer it', async () => {
    const { select } = setup({ groups: offering, current: { provider: 'claude-code', model: 'haiku', reasoningEffort: 'high+ultracode' } })
    expect(trigger().textContent).toBe('HaikuHigh')
    open()
    await click(effort(/Low/u))
    expect(select).toHaveBeenLastCalledWith({ provider: 'claude-code', model: 'haiku', reasoningEffort: 'low' })
  })

  it('never shows the combined id of a model without efforts', () => {
    const { directory } = setup({ current: { provider: 'claude-code', model: 'haiku', reasoningEffort: 'high+ultracode' }, retainedEffort: 'high+ultracode' })
    expect(trigger().textContent).toBe('Haikuhigh')
    act(() => { directory.update((state) => { state.retainedEffort = 'default+ultracode' }) })
    expect(trigger().textContent).toBe('Haiku')
  })

  it('is reached with the arrows after the efforts', () => {
    setup({ groups: offering })
    open()
    effort(/High/u).focus()
    press(effort(/High/u), 'ArrowDown')
    expect(document.activeElement).toBe(toggle())
  })
})

describe('keyboard and pointer', () => {
  it('moves through models with the arrows and selects with Enter', async () => {
    const { select } = setup()
    open()
    press(search(), 'ArrowUp')
    expect(activeRow()?.textContent).toBe('Old 2')
    press(search(), 'ArrowDown')
    scrollIntoView.mockClear()
    press(search(), 'ArrowDown')
    expect(activeRow()?.textContent).toBe('Sonnet')
    expect(scrollIntoView).toHaveBeenCalledOnce()
    await act(async () => { press(search(), 'Enter') })
    expect(select).toHaveBeenCalledWith({ provider: 'claude-code', model: 'sonnet', reasoningEffort: 'medium' })
    fireEvent.change(search(), { target: { value: 'zzz' } })
    press(search(), 'ArrowDown')
    press(search(), 'Enter')
    expect(select).toHaveBeenCalledOnce()
  })

  it('selects and closes with the platform modifier and a row number', async () => {
    const { select } = setup()
    open()
    expect(screen.getAllByText('Ctrl')).toHaveLength(6)
    press(search(), '3', { metaKey: true })
    press(search(), '9', { ctrlKey: true })
    expect(select).not.toHaveBeenCalled()
    await act(async () => { press(search(), '2', { ctrlKey: true }) })
    expect(select).toHaveBeenCalledOnce()
    expect(picker()).toBeNull()
    platform = 'MacIntel'
    open()
    expect(screen.getAllByText('⌘')).toHaveLength(6)
    await act(async () => { press(search(), '3', { metaKey: true }) })
    expect(select).toHaveBeenLastCalledWith({ provider: 'claude-code', model: 'haiku' })
  })

  it('moves within the agents and the efforts with the arrows', () => {
    setup()
    open()
    const tabs = screen.getAllByRole('tab')
    tabs[0]!.focus()
    press(tabs[0]!, 'ArrowUp')
    expect(document.activeElement).toBe(tabs[2])
    effort(/Low/).focus()
    press(effort(/Low/), 'ArrowDown')
    expect(document.activeElement).toBe(effort(/Medium/))
    expect(press(effort(/Medium/), 'Enter')).toBe(true)
  })

  it('leaves keys alone while closed and during text composition', () => {
    setup()
    expect(press(trigger(), 'ArrowDown')).toBe(true)
    open()
    expect(press(search(), 'Enter', { isComposing: true })).toBe(true)
    expect(picker()).not.toBeNull()
  })

  it('highlights the row under the pointer without scrolling and keeps the search focused', () => {
    setup()
    open()
    scrollIntoView.mockClear()
    fireEvent.mouseMove(model(/Sonnet/))
    expect(activeRow()?.textContent).toBe('Sonnet')
    expect(scrollIntoView).not.toHaveBeenCalled()
    expect(fireEvent.mouseDown(model(/Sonnet/))).toBe(false)
    expect(fireEvent.mouseDown(search())).toBe(true)
  })

  it('closes on Escape, the trigger, an outside press, and focus elsewhere', () => {
    setup()
    const outside = document.body.appendChild(document.createElement('button'))
    open()
    press(search(), 'Escape')
    expect(document.activeElement).toBe(trigger())
    open()
    fireEvent.click(screen.getByRole('button', { expanded: true }))
    expect(picker()).toBeNull()
    open()
    fireEvent.pointerDown(search())
    fireEvent.pointerDown(screen.getByRole('button', { expanded: true }))
    fireEvent.blur(search(), { relatedTarget: null })
    fireEvent.blur(search(), { relatedTarget: screen.getAllByRole('tab')[0]! })
    fireEvent.blur(search(), { relatedTarget: screen.getByRole('button', { expanded: true }) })
    expect(picker()).not.toBeNull()
    fireEvent.pointerDown(outside)
    expect(picker()).toBeNull()
    open()
    fireEvent.blur(search(), { relatedTarget: outside })
    expect(picker()).toBeNull()
    outside.remove()
  })

  it('leaves the search unfocused on a phone and hides the key hints', () => {
    setup({}, { useMobile: () => true })
    open()
    expect(document.activeElement).toBe(picker())
    expect(screen.queryByText('Ctrl')).toBeNull()
  })
})
