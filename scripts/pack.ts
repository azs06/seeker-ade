/**
 * Assemble the `seeker-ade` npm package: a launcher over the released
 * `@deepseek-ai/dsh` that carries Seeker ADE's plugins.
 *
 * The package bundles, under its own `node_modules`, the built plugins and the
 * patched Harness packages. Their manifests lose their dependency fields; the
 * launcher's `dependencies` list their runtime dependencies, so npm installs
 * one shared copy beside `@deepseek-ai/dsh`. In the ADE overlay the plugins
 * are named by path, and each row of a patched package is disabled in favor of
 * a row that loads the bundled copy.
 *
 * Usage: `pnpm run pack [--out <dir>]` after `pnpm run build` writes
 * `<out>/package/` and `<out>/seeker-ade-<version>.tgz`; `<out>` defaults to
 * `dist-seeker/`. It fails when a package is not built, or when the overlay no
 * longer contains a line this script rewrites.
 */
import { stripTypeScriptTypes } from 'node:module'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { execa } from 'execa'
import { PATCHED, patchedDirectory, root } from './patched.ts'

/** Seeker ADE's own plugins by package directory below `packages/`. */
export const PLUGINS = ['llm-acp', 'ui-brand-seeker', 'ui-model-picker-seeker', 'network-access', 'agent-settings']

/** Manifest fields read from a package. */
interface Manifest {
  name: string
  version: string
  engines?: Record<string, string>
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  [field: string]: unknown
}

/**
 * Read one package manifest.
 * @param directory - package directory.
 * @returns the parsed manifest.
 */
function manifest(directory: string): Manifest {
  return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as Manifest
}

/** Versions in the `catalog` of `pnpm-workspace.yaml`. */
const catalog = new Map([...readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8').matchAll(/^ {2}'(@deepseek-ai\/[^']+)': '?([^'\n]+)'?$/gm)]
  .map(match => [match[1], match[2]] as const))

/**
 * Turn a dependency specifier into the range npm installs.
 * @param name - dependency package name.
 * @param specifier - specifier from a manifest.
 * @returns the published range.
 */
function publishedRange(name: string, specifier: string): string {
  if (specifier !== 'catalog:') return specifier
  const range = catalog.get(name)
  if (range === undefined) throw new Error(`pack: ${name} is not in the catalog of pnpm-workspace.yaml`)
  return range
}

/**
 * Replace one exact text, failing when it is absent.
 * @param text - text to change.
 * @param from - text to replace; must occur exactly once.
 * @param to - replacement text.
 * @returns the changed text.
 */
function rewrite(text: string, from: string, to: string): string {
  if (text.split(from).length !== 2) throw new Error(`pack: text not found exactly once: ${from}`)
  return text.replace(from, to)
}

/**
 * Copy the runtime files of a built package, without source maps or declarations.
 * @param from - package directory.
 * @param to - destination directory.
 */
function copyRuntime(from: string, to: string): void {
  if (!existsSync(join(from, 'lib/index.js'))) throw new Error(`pack: ${from} is not built; run pnpm run build first`)
  for (const part of ['lib', 'locale', 'LICENSE']) {
    if (!existsSync(join(from, part))) continue
    cpSync(join(from, part), join(to, part), {
      recursive: true,
      filter: source => statSync(source).isDirectory() ? !source.endsWith(`${sep}lib${sep}types`) : !/\.map$|\.d\.[cm]?ts$/.test(source),
    })
  }
}

/**
 * Write the package directory.
 * @param out - output directory; `<out>/package` is replaced.
 * @returns the package directory.
 */
export function assemble(out = join(root, 'dist-seeker')): string {
  const staging = join(out, 'package')
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })

  const plugins = PLUGINS.map(name => join(root, 'packages', name))
  const patched = Object.entries(PATCHED).map(([id, name]) => ({ id, directory: patchedDirectory(name) }))
  const sources = [...plugins, ...patched.map(({ directory }) => directory)]
  const names = new Set(sources.map(source => manifest(source).name))
  const dependencies: Record<string, string> = { '@deepseek-ai/dsh': publishedRange('@deepseek-ai/dsh', 'catalog:') }
  for (const source of sources) {
    const { dependencies: runtime = {}, peerDependencies = {}, ...rest } = manifest(source)
    const target = join(staging, 'node_modules', rest.name)
    copyRuntime(source, target)
    const kept = Object.fromEntries(Object.entries(rest).filter(([field]) => !['private', 'devDependencies', 'peerDependenciesMeta', 'scripts'].includes(field)))
    writeFileSync(join(target, 'package.json'), JSON.stringify(kept, undefined, 2) + '\n')
    for (const [name, specifier] of Object.entries({ ...peerDependencies, ...runtime })) {
      if (!names.has(name)) dependencies[name] = publishedRange(name, specifier)
    }
    dependencies[rest.name] = rest.version
  }

  let ade = readFileSync(join(root, 'overlays/ade.overlay.yml'), 'utf8')
  for (const plugin of plugins) {
    const { name } = manifest(plugin)
    ade = rewrite(ade, `name: '${name}'`, `name: './node_modules/${name}/lib/index.js'`)
  }
  ade = rewrite(ade, '- id: workspace-controller\n  config:\n    documentsSubdirectory: seeker-ade\n', '')
  for (const { id, directory } of patched) {
    ade += [
      `- id: ${id}`,
      '  disabled: true',
      '- insert:',
      `    - id: seeker-${id}`,
      `      name: './node_modules/${manifest(directory).name}/lib/index.js'`,
      ...id === 'workspace-controller' ? ['      config:', '        documentsSubdirectory: seeker-ade'] : [],
      '',
    ].join('\n')
  }
  writeFileSync(join(staging, 'ade.overlay.yml'), ade)
  cpSync(join(root, 'overlays/ade-deepseek.overlay.yml'), join(staging, 'ade-deepseek.overlay.yml'))
  cpSync(join(root, 'launcher/bin.mjs'), join(staging, 'bin.mjs'))
  // Node.js does not run TypeScript below node_modules.
  const addresses = 'packages/network-access/src/addresses.ts'
  writeFileSync(join(staging, 'addresses.mjs'), stripTypeScriptTypes(readFileSync(join(root, addresses), 'utf8')))
  writeFileSync(join(staging, 'network.mjs'), stripTypeScriptTypes(
    rewrite(readFileSync(join(root, 'launcher/network.ts'), 'utf8'), `from '../${addresses}'`, "from './addresses.mjs'")))
  cpSync(join(root, 'launcher/README.md'), join(staging, 'README.md'))
  cpSync(join(root, 'LICENSE'), join(staging, 'LICENSE'))

  const { version, engines } = manifest(root)
  writeFileSync(join(staging, 'package.json'), JSON.stringify({
    name: 'seeker-ade',
    version,
    description: 'Seeker ADE: a Web UI for ACP coding agents such as Claude Code, Codex, pi, and opencode. Built on DeepSeek Harness, not affiliated with DeepSeek.',
    license: 'MIT',
    repository: { type: 'git', url: 'git+https://github.com/azs06/seeker-ade.git' },
    type: 'module',
    bin: { 'seeker-ade': 'bin.mjs' },
    engines,
    files: ['bin.mjs', 'network.mjs', 'addresses.mjs', 'ade.overlay.yml', 'ade-deepseek.overlay.yml', 'README.md', 'LICENSE'],
    dependencies: Object.fromEntries(Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b))),
    bundleDependencies: [...names].sort(),
  }, undefined, 2) + '\n')
  return staging
}

if (import.meta.main) {
  const flag = process.argv.indexOf('--out')
  const out = resolve(flag === -1 ? join(root, 'dist-seeker') : process.argv[flag + 1] ?? '')
  const { stdout } = await execa('npm', ['pack', '--silent', '--pack-destination', out], { cwd: assemble(out) })
  console.log(`pack: wrote ${join(out, stdout.trim().split('\n').at(-1) ?? '')}`)
}
