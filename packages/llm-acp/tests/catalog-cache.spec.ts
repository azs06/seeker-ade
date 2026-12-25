/** Agent offers stored for the next process, and how that process confirms them. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AcpAgentAdapter } from '../src/adapter.ts'
import { AgentCatalog, type AgentOffer } from '../src/catalog.ts'
import { readCatalogCache, writeCatalogCache } from '../src/catalog-cache.ts'
import * as acp from '../src/index.ts'
import type { AgentRoute } from '../src/index.ts'

const homes: string[] = []

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

function scratch(): string {
  const home = mkdtempSync(join(tmpdir(), 'llm-acp-cache-'))
  homes.push(home)
  return home
}

const route = (provider: string, command = 'agent', env = {}): AgentRoute =>
  ({ provider, name: provider, command, args: ['acp'], env, permission: 'ask', contextWindow: 1000 })
const routesOf = (...routes: AgentRoute[]) => new Map(routes.map(item => [item.provider, item]))

const offer = (model: string): AgentOffer => ({
  options: { model: { configId: 'model', current: model, choices: [{ id: model, name: model, description: 'A model' }] } },
  models: new Map([[model, { effort: { current: 'low', choices: [{ id: 'low', name: 'Low' }] } }]]),
  configured: { model },
  images: true,
  commands: [{ name: 'review', description: 'Review', input: { hint: 'what' } }, { name: 'plain', description: '', input: null }],
})

describe('stored offers', () => {
  it('returns what was written, only for routes that start the same command', async () => {
    const path = join(scratch(), 'cache', 'catalog.json')
    const offers = new Map([['same', offer('one')], ['moved', offer('two')]])
    await writeCatalogCache(path, routesOf(route('same', 'agent', { KEY: 'secret-value' }), route('moved'), route('unknown')), id => offers.get(id))
    const read = readCatalogCache(path, routesOf(route('same'), route('moved', 'other'), route('unknown')))
    expect([...read]).toEqual([['same', offer('one')]])
    expect(readFileSync(path, 'utf8')).not.toContain('secret-value')
  })

  it.each([
    ['no file', undefined],
    ['text that is not JSON', '{'],
    ['another version', JSON.stringify({ version: 0, entries: {} })],
    ['no entries', JSON.stringify({ version: 1 })],
  ])('has no offers from %s', (_name, content) => {
    const path = join(scratch(), 'catalog.json')
    if (content !== undefined) writeFileSync(path, content)
    expect(readCatalogCache(path, routesOf(route('a'))).size).toBe(0)
  })

  it('skips a malformed entry and keeps the others', async () => {
    const path = join(scratch(), 'catalog.json')
    const routes = routesOf(route('broken'), route('good'))
    await writeCatalogCache(path, routes, () => offer('one'))
    const file = JSON.parse(readFileSync(path, 'utf8')) as { entries: Record<string, { options?: object }> }
    delete file.entries.broken!.options
    writeFileSync(path, JSON.stringify(file))
    expect([...readCatalogCache(path, routes).keys()]).toEqual(['good'])
  })
})

describe('seeded catalog', () => {
  const connectionOf = (model: string) =>
    ({ ...offer(model), dispose: vi.fn(() => Promise.resolve()) })
  function catalogWith(open: () => Promise<unknown>) {
    const onChange = vi.fn()
    const onFailure = vi.fn()
    const catalog = new AgentCatalog({ enabled: true, timeoutMs: 1_000, commandsMs: 1, open: open as never, onChange, onFailure })
    catalog.seed('a', offer('old'))
    return { catalog, onChange, onFailure }
  }

  it('shows the stored offer until one listing replaces it', async () => {
    const open = vi.fn(() => Promise.resolve(connectionOf('new')))
    const { catalog, onChange } = catalogWith(open)
    const listing = catalog.discover('a')
    expect(catalog.get('a')?.configured.model).toBe('old')
    await listing
    expect(catalog.get('a')?.configured.model).toBe('new')
    expect(onChange).toHaveBeenCalledWith('a')
    await catalog.discover('a')
    expect(open).toHaveBeenCalledOnce()
    await catalog.dispose()
  })

  it('removes the stored offer when the agent cannot start', async () => {
    const { catalog, onChange, onFailure } = catalogWith(() => Promise.reject(new Error('not signed in')))
    await catalog.discover('a')
    expect(catalog.get('a')).toBeUndefined()
    expect(onFailure).toHaveBeenCalledOnce()
    expect(onChange).toHaveBeenCalledWith('a')
    await catalog.dispose()
  })

  it('keeps an offer that a session supplied while the listing failed', async () => {
    const opening = Promise.withResolvers<never>()
    const { catalog } = catalogWith(() => opening.promise)
    const listing = catalog.discover('a')
    catalog.learn('a', connectionOf('live') as never)
    opening.reject(new Error('stopped'))
    await listing
    expect(catalog.get('a')?.configured.model).toBe('live')
    await catalog.dispose()
  })
})

describe('adapter', () => {
  it('lists stored models at once and drops them from disk when the agent is gone', async () => {
    const home = scratch()
    mkdirSync(join(home, 'cache'))
    const path = join(home, 'cache', 'llm-acp-catalog.json')
    const config = acp.Config({ agents: [{ provider: 'a', name: 'A', command: 'missing' }] } as acp.Config)
    await writeCatalogCache(path, new Map(config.agents.map(item => [item.provider, item])), () => offer('old'))
    const ctx = { get: (name: string) => name === 'profileContext' ? { home } : undefined, logger: { info: vi.fn() } }
    const adapter = new AcpAgentAdapter(ctx as never, config)
    const changed = Promise.withResolvers<undefined>()
    adapter.onCatalogChange = () => { changed.resolve(undefined) }
    expect((await adapter.listModels('a')).map(model => model.id)).toEqual(['agent', 'old'])
    // The stub context has no subprocess service, so the listing cannot start the agent.
    await expect(adapter.resolveModel('a', 'unlisted')).resolves.toMatchObject({ id: 'unlisted' })
    await changed.promise
    expect((await adapter.listModels('a')).map(model => model.id)).toEqual(['agent'])
    await adapter.dispose()
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, entries: {} })
  })
})
