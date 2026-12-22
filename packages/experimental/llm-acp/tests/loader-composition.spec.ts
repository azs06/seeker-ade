/** The plugin mounted by the Loader from a profile row serves agent turns and withdraws its routes on removal. */

import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import * as LlmAcp from '../src/index.ts'
import { AGENT_MODEL } from '../src/config.ts'

type SessionId = NonNullable<GenerateOptions['sessionId']>

const fakeAgent = fileURLToPath(new URL('./fake-acp-agent.ts', import.meta.url))
let ctx: Context | undefined
let directory: string | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
  if (directory !== undefined) await rm(directory, { recursive: true, force: true })
  directory = undefined
})

/** Boot llm, subprocess, and an `llm-acp` row from cordis.yml, with stub Session services. */
async function boot(agents: readonly Record<string, unknown>[]): Promise<Context> {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'dsh-llm-acp-')))
  const file = join(directory, 'cordis.yml')
  await writeFile(file, [
    '- name: cordis:llm', '- name: cordis:subprocess',
    '- id: llm-acp', '  name: cordis:acp', '  config:', `    ${JSON.stringify({ agents })}`,
  ].join('\n') + '\n')
  const root = new Context()
  ctx = root
  const cwd = directory
  for (const key of ['agents', 'workingDirectory']) root.provide(key)
  root.set('agents', { get: (id: string) => ({ id, session: { id } }) } as never)
  root.set('workingDirectory', { get: () => cwd } as never)
  root.baseUrl = pathToFileURL(directory).href + '/'
  await root.plugin(Loader)
  root.loader.builtins.include = Include
  Object.assign(root.loader.builtins, { llm: LlmRuntime, subprocess: LocalSubprocess, acp: LlmAcp })
  await root.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(file).href } })
  await root.loader.await()
  for (const entry of root.loader.entries()) await entry.fiber?.await()
  return root
}

const route = (provider: string) => ({ provider, name: `Agent ${provider}`, command: process.execPath, args: [fakeAgent] })

describe('llm-acp through Loader', () => {
  it('answers a Session turn through the subprocess service and withdraws its routes on removal', async () => {
    const root = await boot([route('one'), route('two')])
    expect(root.llm.listProviders().map(provider => provider.id)).toEqual(expect.arrayContaining(['one', 'two']))
    const chunks: StreamChunk[] = []
    for await (const chunk of root.llm.stream({
      provider: 'one',
      model: AGENT_MODEL,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      sessionId: brandString<SessionId>('loader-session'),
    })) chunks.push(chunk)
    const text = chunks.flatMap(chunk => (chunk.type === 'block-end' && chunk.block.type === 'text' ? [chunk.block.text] : []))
    expect(text.join('')).toContain(`cwd ${directory!}`)
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })

    const entry = [...root.loader.entries()].find(item => item.options.id === 'llm-acp')
    if (entry?.fiber === undefined) throw new Error('the llm-acp row did not activate')
    const fiber = entry.fiber
    root.loader.remove(entry.id)
    await fiber.await()
    expect(root.llm.listProviders().map(provider => provider.id)).not.toContain('one')
    expect(root.llm.listProviders().map(provider => provider.id)).not.toContain('two')
  })

  it('fails a row with duplicate providers at load', async () => {
    await expect(boot([route('same'), route('same')])).rejects.toThrow(/same/)
  })
})
