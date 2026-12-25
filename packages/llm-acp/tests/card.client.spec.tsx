// @vitest-environment jsdom
/** Agent tool card states drawn from recorded calls and results. */
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AGENT_TOOL } from '../src/card.ts'
import type { AgentToolOutcome } from '../src/card.ts'
import { ModelLabel, type ModelLabelInjected } from '../src/client/ModelLabel.tsx'
import { AgentToolCard } from '../src/client/AgentToolCard.tsx'
import { apply, inject } from '../src/client/index.ts'
import { diffLabels, terminalLabels } from '../src/client/labels.ts'
import { displayPath } from '../src/client/model.ts'

afterEach(cleanup)

const openFile = vi.fn()

function useDisclosure() {
  const [expanded, setExpanded] = useState(false)
  return { expanded, setExpanded, toggle: () => { setExpanded(value => !value) } }
}

type CardProps = Parameters<typeof AgentToolCard>[0]

/** The card with a translator that returns the key and its values. */
function show(phase: CardProps['phase'], block: Record<string, unknown>, inspect?: () => void) {
  const props = {
    phase, block, inspect, cwd: '/work', home: '/home/me', openFile, useDisclosure,
    t: (key: string, values?: Record<string, unknown>) => values === undefined ? key : `${key} ${Object.values(values).join('/')}`,
  } as never as CardProps
  return render(<AgentToolCard {...props} />)
}

function result(outcome: AgentToolOutcome, text = '', extra: Record<string, unknown> = {}) {
  return show('result', {
    kind: 'tool-result', callId: 'c', isError: false, meta: outcome, content: [{ type: 'text', text }], ...extra,
  })
}

const expand = (container: HTMLElement) => {
  const toggle = container.querySelector('[aria-expanded]')
  if (toggle === null) throw new Error('row has no disclosure control')
  fireEvent.click(toggle)
}

describe('AgentToolCard', () => {
  it('shows a changed file relative to the Session and opens it', () => {
    const { container } = result({
      kind: 'edit', title: 'Edit', paths: ['/work/src/a.ts'], diffs: [{ path: '/work/src/a.ts', oldText: 'one\n', newText: 'two\nthree\n' }],
    }, 'Changed /work/src/a.ts')
    fireEvent.click(screen.getByRole('button', { name: 'src/a.ts' }))
    expect(openFile).toHaveBeenCalledWith('/work/src/a.ts')
    expect(container.textContent).toContain('+2 -1')
    expand(container)
    expect(container.textContent).toContain('three')
    expect(container.textContent).not.toContain('Changed /work')
  })

  it('shows a command with its output and exit code', () => {
    const { container } = result({ kind: 'execute', title: 'Run tests', command: 'npm test', exitCode: 1 }, 'not ok 1')
    expect(container.textContent).toContain('Run tests')
    expect(container.textContent).toContain('terminal.exitCode 1')
    expand(container)
    expect(container.textContent).toContain('npm test')
    expect(container.textContent).toContain('not ok 1')
  })

  it('names the active plan step and lists every step', () => {
    const { container } = result({
      kind: 'plan', title: 'Plan',
      entries: [{ content: 'Read', status: 'completed' }, { content: 'Fix', status: 'in_progress' }, { content: 'Test', status: 'pending' }],
    }, '[completed] Read')
    expect(container.textContent).toContain('todo.completed 1/3 · Fix')
    expand(container)
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Read', 'Fix', 'Test'])
    expect(screen.getByRole('img', { name: 'todo.status.inProgress' })).toBeTruthy()
  })

  it('leads a failed call with its message and marks a stopped one', () => {
    const failed = result({ kind: 'other', title: 'Deploy' }, 'permission denied\ndetail', { isError: true, error: { code: 'AGENT_TOOL_FAILED' } })
    expect(failed.container.textContent).toContain('row.failed')
    expect(failed.container.textContent).toContain('permission denied')
    cleanup()
    const stopped = result({ kind: 'execute', title: 'Wait' }, '', { isError: true, error: { code: 'AGENT_TOOL_STOPPED' } })
    expect(stopped.container.textContent).toContain('row.stopped')
  })

  it('reads a running call from its arguments and survives incomplete ones', () => {
    const running = show('start', { callId: 'c', argsRaw: JSON.stringify({ kind: 'read', title: 'Read a.ts' }) })
    expect(running.container.textContent).toContain('row.running')
    expect(running.container.textContent).toContain('Read a.ts')
    cleanup()
    expect(show('start', { callId: 'c', argsRaw: '{"kind":' }).container.textContent).toContain('tool.title.generic')
    cleanup()
    expect(show('preparing', { name: AGENT_TOOL }).container.textContent).toContain('row.preparing')
  })

  it.each([['search', 'tool.title.search'], ['fetch', 'tool.title.webFetch'], ['think', 'tool.activity.agents'], ['move', 'tool.title.edit']])(
    'titles %s calls like the native tools', (kind, title) => {
      expect(result({ kind, title: 'x' }).container.textContent).toContain(title)
    })

  it('keeps the row closed when a file link is used from the keyboard', () => {
    result({ kind: 'read', title: 'Read a.ts', paths: ['/work/a.ts'] }, 'text')
    const link = screen.getByRole('button', { name: 'Read a.ts' })
    for (const key of ['Enter', ' ', 'Tab']) fireEvent.keyDown(link, { key })
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('shows finished plans, failed edits with their diff, and silent calls', () => {
    expect(result({ kind: 'plan', title: 'Plan', entries: [{ content: 'Read', status: 'completed' }] }).container.textContent)
      .toContain('todo.completed 1/1')
    cleanup()
    const failed = result({
      kind: 'edit', title: 'Edit', diffs: [{ path: '/work/a', oldText: null, newText: 'new' }],
    }, 'conflict', { isError: true, error: { code: 'AGENT_TOOL_FAILED' } })
    expand(failed.container)
    expect(screen.getByRole('region').textContent).toBe('conflict')
    expect(failed.container.textContent).toContain('new')
    cleanup()
    const silent = result({ kind: 'execute', title: 'Touch', command: 'touch a', noOutput: true }, 'Finished with no output.')
    expand(silent.container)
    expect(silent.container.textContent).not.toContain('Finished with no output.')
    cleanup()
    const stuck = result({ kind: 'execute', title: 'Break', command: 'false' }, '', { isError: true })
    expand(stuck.container)
    expect(stuck.container.textContent).toContain('terminal.noExitCode')
  })

  it('falls back to the recorded call, or to a generic row, without result facts', () => {
    const block = { kind: 'tool-result', callId: 'c', isError: false, content: [{ type: 'image' }] }
    const recalled = show('result', { ...block, call: { name: AGENT_TOOL, argsRaw: '{"kind":"read","title":"Read a.ts"}' } })
    expect(recalled.container.textContent).toContain('Read a.ts')
    cleanup()
    expect(show('result', { ...block, call: null }).container.textContent).toContain('tool.title.generic')
    cleanup()
    expect(show('start', { callId: 'c' }).container.textContent).toContain('tool.title.generic')
  })

  it('expands long diffs and output with localized labels', () => {
    const lines = Array.from({ length: 60 }, (_, index) => `line ${index}`).join('\n')
    expect(result({ kind: 'edit', title: 'E', diffs: [{ path: '/work/a', oldText: '', newText: lines }] }).container).toBeTruthy()
    const t = (key: string) => key
    expect(diffLabels(t).expandAria(3)).toBe('diff.expandAria')
    expect(diffLabels(t).expand(3)).toBe('diff.expandRest')
    const terminal = terminalLabels(t)
    expect([terminal.signal('SIGTERM'), terminal.expandAria(3), terminal.expand(3)])
      .toEqual(['terminal.signal', 'terminal.expandAria', 'terminal.expandRest'])
  })

  it('registers the card and the agent names read from the model catalog', async () => {
    const register = vi.fn()
    const registerSource = vi.fn()
    const groupsOf = (...ids: string[]) =>
      ({ ok: true, value: { groups: ids.map(id => ({ id, name: id, models: [{ id: 'agent', name: id }] })) } })
    const catalog = vi.fn()
      .mockResolvedValueOnce(groupsOf('codex'))
      .mockResolvedValueOnce(groupsOf('codex', 'pi'))
      .mockResolvedValueOnce(groupsOf('codex', 'pi', 'gemini'))
      .mockResolvedValueOnce({ ok: false, error: { code: 'gone', message: 'no host' } })
      .mockResolvedValueOnce(groupsOf('codex'))
    const local = new Map<string, () => void>()
    const remote = new Map<string, () => void>()
    const slots = { inject: (_name: string, run: () => void) => { run() }, register }
    const scope = {
      effect: (run: () => void) => { run() }, inputTriggers: { registerSource }, slots,
      remote: { models: { catalog }, $on: (event: string, listener: () => void) => { remote.set(event, listener) } },
      on: (event: string, listener: () => void) => { local.set(event, listener) },
      locale: { resolveText: (text: string) => text },
    }
    apply({
      slots,
      inject: (_names: string[], run: (ctx: object) => void) => { run(scope) },
    } as never)
    expect(registerSource).toHaveBeenCalledOnce()
    const source = registerSource.mock.calls[0]?.[0] as InputTriggerSource
    const request = { query: '', signal: new AbortController().signal } as never
    expect(await source.candidates({} as never, request)).toHaveLength(1)
    expect(await source.candidates({} as never, request)).toHaveLength(1)
    expect(catalog).toHaveBeenCalledOnce()
    remote.get('llm/adapters-updated')?.()
    expect(await source.candidates({} as never, request)).toHaveLength(2)
    remote.get('llm/models-updated')?.()
    expect(await source.candidates({} as never, request)).toHaveLength(3)
    local.get('connection/reset')?.()
    await expect(source.candidates({} as never, request)).rejects.toThrow('gone: no host')
    // A failed read is not kept.
    expect(await source.candidates({} as never, request)).toHaveLength(1)
    expect(inject).toEqual(['slots'])
    expect(register).toHaveBeenCalledWith({ name: 'tool.call.toolview', key: AGENT_TOOL, locale: 'conversation' }, AgentToolCard)
    expect(register.mock.calls.at(-1)?.[1]).toBe(ModelLabel)
    const label = register.mock.calls.at(-1)?.[0] as { inject: () => ModelLabelInjected }
    expect(label.inject().resolveText('Default')).toBe('Default')
  })

  it.each([
    ['trigger', 'agent', 'Opus 5.6', 'Claude Code: Opus 5.6'],
    ['menu', 'agent', 'Opus 5.6', 'Claude Code: Opus 5.6'],
    ['option', 'agent', 'Opus 5.6Badge', 'Claude Code: Opus 5.6'],
    ['trigger', 'other', 'BadgeOpus 5.6', null],
    ['option', 'other', 'Opus 5.6Badge', null],
  ] as const)('labels the %s of model %s as %s', (placement, id, text, title) => {
    const { container } = render(<ModelLabel
      provider={{ id: 'claude-code', name: 'Claude Code' }} placement={placement} selected resolveText={String}
      model={{ id, name: 'Opus 5.6', badge: { text: 'Badge', tone: 'neutral' } }}
    />)
    expect(container.textContent).toBe(text)
    expect(container.firstElementChild?.getAttribute('title')).toBe(title)
  })

  it('labels a model without a badge by its name', () => {
    const { container } = render(<ModelLabel
      provider={{ id: 'a', name: 'A' }} model={{ id: 'm', name: 'M' }} placement="trigger" selected resolveText={String}
    />)
    expect(container.textContent).toBe('M')
  })

  it('offers inspection of an open call', () => {
    const inspect = vi.fn()
    const { container } = show('result', { kind: 'tool-result', callId: 'c', isError: false, meta: { kind: 'other', title: 'X' }, content: [{ type: 'text', text: 'out' }] }, inspect)
    expand(container)
    fireEvent.click(screen.getByRole('button', { name: 'row.inspect' }))
    expect(inspect).toHaveBeenCalledOnce()
  })

  it('shortens paths under the Session and home directories only', () => {
    expect(['/work/a', '/home/me/b', '/worker/c'].map(path => displayPath(path, '/work', '/home/me'))).toEqual(['a', '~/b', '/worker/c'])
  })
})
