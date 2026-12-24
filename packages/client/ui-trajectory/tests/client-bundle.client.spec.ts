// @vitest-environment jsdom
/**
 * Real tsdown artifact shape: lib/client.js hands off through
 * window.__ModuleLoader__.load, resolves externals through the injected
 * require, returns the exports (apply + inject), and a mounted apply
 * registers the view tab into a real SlotRegistry ring. Skips when dist/ is
 * not built (`pnpm --filter @deepseek-ai/dsh-client-ui-trajectory bundle`).
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'
import { UiConversation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'

const PLUGIN_ID = '@deepseek-ai/dsh-client-ui-trajectory'

interface Handoff {
  id: string
  /** File name of a package-local chunk; the entry registration has none. */
  chunk?: string
  factory: (require: (spec: string) => unknown) => Record<string, unknown>
  meta?(): {
    stylesheets?: Readonly<Record<string, {
      text(context: { asset(reference: string): string }): string
    }>>
  }
}
type Win = { __ModuleLoader__?: { load(h: Handoff): void } }

function readBundle(file: string): string | undefined {
  try {
    // import.meta.url is http-scheme in the jsdom pool; vitest runs from the
    // repo root, so resolve the artifact repo-relatively instead.
    return readFileSync(resolve('packages/client/ui-trajectory/lib', file), 'utf8')
  } catch {
    return undefined
  }
}

afterEach(() => {
  delete (window as Win).__ModuleLoader__
  for (const el of document.querySelectorAll('style')) el.remove()
})

describe('tsdown client artifact', () => {
  const code = readBundle('client.js')
  /** The lazily loaded view, which owns the package's stylesheets. */
  const viewCode = readBundle('client.TrajectoryView.js')

  async function loadArtifact() {
    const handoffs: Handoff[] = []
    ;(window as Win).__ModuleLoader__ = { load: (h) => { handoffs.push(h) } }
    // The implied-eval ban targets accidental string execution, not this
    // deliberate built-bundle fixture running in the window scope.
    // oxlint-disable-next-line typescript/no-implied-eval, typescript/no-unsafe-call
    new Function(code!)()
    // Chunks the entry requires precede it in the same file.
    const entry = handoffs.at(-1)
    if (entry === undefined || entry.chunk !== undefined) throw new Error('client.js did not end with its entry registration')
    const modules = new Map<string, unknown>([
      ['react', await import('react')],
      ['react/jsx-runtime', await import('react/jsx-runtime')],
      ['react-dom', await import('react-dom')],
      ['@tanstack/react-virtual', await import('@tanstack/react-virtual')],
      ['@deepseek-ai/dsh-client-store', await import('@deepseek-ai/dsh-client-store')],
      ['@deepseek-ai/dsh-client-ui-conversation/client', await import('@deepseek-ai/dsh-client-ui-conversation/client')],
      ['@deepseek-ai/dsh-client-ui-primitives/client', await import('@deepseek-ai/dsh-client-ui-primitives/client')],
    ])
    const require = (spec: string): unknown => {
      if (modules.has(spec)) return modules.get(spec)
      const chunk = handoffs.find(handoff => handoff.chunk !== undefined && `./${handoff.chunk}` === spec)
      if (chunk === undefined) throw new Error(`unexpected require: ${spec}`)
      const loaded = chunk.factory(require)
      modules.set(spec, loaded)
      return loaded
    }
    return { handoff: entry, exports: entry.factory(require), handoffs, require }
  }

  it.skipIf(code === undefined)('hands off with the manifest id and a DI-require factory', async () => {
    const { handoff, exports } = await loadArtifact()
    expect(handoff.id).toBe(PLUGIN_ID)
    expect(exports.apply).toBeTypeOf('function')
    expect(exports.inject).toEqual([
      'slots', 'sessions', 'uiSession', 'uiConversation', 'locale', 'remote', 'remote.toolResults',
    ])
  })

  it.skipIf(code === undefined)('mounted as an object plugin, apply registers the view tab on the real ring', async () => {
    const { exports } = await loadArtifact()
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    const slots = new SlotRegistry(ctx)
    ctx.provide('uiSession', { provide: () => () => {} } as never)
    // The conversation entry's role: the ring must be declared before riders land.
    slots.register({
      name: 'root',
      children: { 'conversation.view': { kind: 'list', scope: 'session' } },
    }, (_p: { renderSlot?: unknown }) => null)
    // Paging is session-owned; this registration-only probe never renders the
    // entry, so the binding stays deliberately empty. The locale plugin backs
    // the locale-aware view tab label (its settings scope needs a connection
    // handle and the Host-facing settings/remote seams).
    const sessions = { binding: () => undefined }
    ctx.provide('sessions', sessions)
    const uiConversation = new UiConversation(ctx, sessions as never)
    const { events, views } = uiConversation
    ctx.provide('connection', { api: { settings: {} }, isLoopback: false } as never)
    ctx.provide('remote', { $on: () => () => {} } as never)
    ctx.provide('remote.toolResults', {})
    ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(true) }, get: () => stubConfigForm().scope } as never)
    const locale = await import('@deepseek-ai/dsh-client-locale/client')
    await ctx.plugin({ inject: [...locale.inject], apply: locale.apply })
    const fiber = ctx.plugin(exports as { apply: (ctx: Context) => void })
    await fiber.await()
    expect(slots.entries('conversation.view').map(e => e.options.id)).toEqual(['trajectory'])
    expect(events.entries().length).toBeGreaterThan(0)
    expect(views.entries()).toHaveLength(1)
    await fiber.dispose()
    expect(slots.entries('conversation.view')).toHaveLength(0)
    expect(events.entries()).toEqual([])
    expect(views.entries()).toEqual([])
  })

  it.skipIf(code === undefined || viewCode === undefined)('provides stylesheet text through metadata without injecting it during factory execution', async () => {
    const before = [...document.querySelectorAll('style')]
    const { handoffs, require } = await loadArtifact()
    // oxlint-disable-next-line typescript/no-implied-eval, typescript/no-unsafe-call
    new Function(viewCode!)()
    const view = handoffs.at(-1)
    expect(view?.chunk).toBe('client.TrajectoryView.js')
    expect(view!.factory(require)).toBeTypeOf('object')
    expect([...document.querySelectorAll('style')]).toEqual(before)
    const stylesheets = view!.meta?.().stylesheets
    expect(stylesheets).toBeDefined()
    const resources = Object.entries(stylesheets!)
    expect(resources.length).toBeGreaterThan(0)
    for (const [path, stylesheet] of resources) {
      expect(path).toMatch(/^src\/client\/.+\.css$/u)
      expect(typeof stylesheet.text).toBe('function')
      const text = stylesheet.text({ asset: reference => reference })
      expect(text).toBeTypeOf('string')
      expect(text.trim().length).toBeGreaterThan(0)
      expect(text).toMatch(/\{[^}]+\}/)
    }
    expect([...document.querySelectorAll('style')]).toEqual(before)
  })
})
