/**
 * Tests run plugins and patched Harness packages from source. Released Harness
 * packages run as published, except their browser bundles: those are factories
 * for the page's module loader, which Node.js cannot import, so an import of
 * one resolves to the `src` that the package ships.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decoratorPlugin } from '@deepseek-ai/dsh-typert-generator/tsdown'
import { defineConfig, type Plugin } from 'vitest/config'
import { PLUGINS } from './scripts/pack.ts'
import { PATCHED, patchedDirectory, root } from './scripts/patched.ts'

const patched = new Set<string>(Object.values(PATCHED))
const own = new Map(PLUGINS.map(name => [`dsh-${name}`, join(root, 'packages', name)]))

/** Resolve imports of plugins, patched packages, and Harness browser bundles to source files. */
function sources(): Plugin {
  return {
    name: 'seeker-sources',
    enforce: 'pre',
    resolveId(specifier) {
      const [, name, subpath = ''] = /^@deepseek-ai\/(dsh-[^/]+)(\/.+)?$/.exec(specifier) ?? []
      if (name === undefined) return
      const local = own.get(name) ?? (patched.has(name) ? patchedDirectory(name) : undefined)
      const directory = local ?? join(root, 'node_modules/@deepseek-ai', name)
      if (subpath.startsWith('/src/')) return join(directory, subpath)
      const { exports } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
        exports: Record<string, { types?: string; default?: string } | string>
      }
      const target = exports[`.${subpath}`]
      if (typeof target !== 'object' || target.types?.startsWith('./lib/types/') !== true) return
      if (local === undefined && target.default !== './lib/client.js') return
      const source = join(directory, 'src', target.types.slice('./lib/types/'.length).replace(/\.d\.ts$/, ''))
      return [`${source}.ts`, `${source}.tsx`].find(existsSync)
    },
  }
}

export default defineConfig({
  plugins: [sources(), decoratorPlugin() as Plugin],
  test: {
    include: ['packages/*/tests/**/*.spec.{ts,tsx}', 'tests/**/*.spec.{ts,tsx}'],
    setupFiles: ['./tests/support/environment.ts', './tests/support/dom-environment.ts'],
    // Where Node.js has its own Web Storage, it would shadow jsdom's.
    execArgv: process.allowedNodeEnvironmentFlags.has('--webstorage') ? ['--no-webstorage'] : [],
    pool: 'forks',
    maxWorkers: 4,
    server: { deps: { inline: [/@deepseek-ai\//] } },
  },
})
