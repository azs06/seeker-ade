/**
 * The last offer of each agent, stored under the Harness home so a new process
 * can show models before its first background listing ends.
 * @module @deepseek-ai/dsh-llm-acp/catalog-cache
 */
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'
import type { AgentOffer } from './catalog.ts'
import type { AgentRoute } from './index.ts'

const CACHE_VERSION = 1

const select = z.object({
  configId: z.string().exactOptional(),
  current: z.string(),
  choices: z.array(z.object({ id: z.string(), name: z.string(), description: z.string().exactOptional() })),
})

const entry = z.object({
  signature: z.string(),
  options: z.object({
    model: select.exactOptional(), effort: select.exactOptional(), mode: select.exactOptional(), ultracode: select.exactOptional(),
  }),
  models: z.array(z.tuple([z.string(), z.object({ effort: select.exactOptional(), ultracode: select.exactOptional() })])),
  configured: z.object({ model: z.string().exactOptional(), effort: z.string().exactOptional() }),
  images: z.boolean(),
  commands: z.array(z.object({
    name: z.string(), description: z.string(), input: z.object({ hint: z.string() }).nullable().exactOptional(),
  })),
})

/** Entries stay unparsed here, so one malformed entry does not discard the others. */
const cacheFile = z.object({ version: z.literal(CACHE_VERSION), entries: z.record(z.string(), z.unknown()) })

/** Identifies the program a route starts. The environment is left out because it can hold credentials. */
function signatureOf(route: AgentRoute): string {
  return JSON.stringify([route.command, route.args])
}

function readEntries(path: string): Record<string, unknown> {
  let content: unknown
  try {
    content = JSON.parse(readFileSync(path, 'utf8'))
  } catch (_missingOrInvalidCache) {
    // No file yet, or one that is not JSON: the background listing supplies every offer.
    return {}
  }
  return cacheFile.safeParse(content).data?.entries ?? {}
}

/**
 * Read the stored offers that belong to the configured routes.
 * @param path - cache file; a missing or malformed file has no offers.
 * @param routes - configured routes by provider.
 * @returns valid offers whose route still starts the same command.
 */
export function readCatalogCache(path: string, routes: ReadonlyMap<string, AgentRoute>): ReadonlyMap<string, AgentOffer> {
  const entries = readEntries(path)
  const offers = new Map<string, AgentOffer>()
  for (const [provider, route] of routes) {
    const { data } = entry.safeParse(entries[provider])
    if (data === undefined || data.signature !== signatureOf(route)) continue
    const { options, models, configured, images, commands } = data
    offers.set(provider, { options, models: new Map(models), configured, images, commands })
  }
  return offers
}

/**
 * Replace the stored offers.
 * @param path - cache file; its directory is created.
 * @param routes - configured routes by provider.
 * @param offerOf - reads the known offer of one provider.
 * @returns resolves once the file is written.
 */
export async function writeCatalogCache(
  path: string, routes: ReadonlyMap<string, AgentRoute>, offerOf: (provider: string) => AgentOffer | undefined,
): Promise<void> {
  const entries = Object.fromEntries([...routes].flatMap(([provider, route]) => {
    const offer = offerOf(provider)
    return offer === undefined ? [] : [[provider, { signature: signatureOf(route), ...offer, models: [...offer.models] }]]
  }))
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify({ version: CACHE_VERSION, entries }), 'utf8')
}
