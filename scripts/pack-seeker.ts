/**
 * Pack the `seeker-ade` npm package: a launcher over the published
 * `@deepseek-ai/dsh` that carries this fork's own plugins.
 *
 * The package depends on `@deepseek-ai/dsh` at this checkout's version, so
 * npm installs the released DeepSeek Harness packages for the user's
 * platform. It bundles, under its own `node_modules`, the built packages that
 * the release does not contain or that this fork changes: `dsh-llm-acp`,
 * `dsh-ui-brand-seeker`, `dsh-ui-model-picker-seeker`, `dsh-network-access`,
 * and the packages in `REPLACED`. Their manifests lose their dependency
 * fields; the launcher's `dependencies` list their runtime dependencies so
 * that npm installs one shared copy beside `@deepseek-ai/dsh`. The overlays are copied from
 * `apps/cli/config/examples/` with the bundled plugins named by path, and each
 * row in `REPLACED` disabled in favor of a row that loads the bundled copy.
 *
 * Usage: `pnpm run seeker:pack [--out <dir>]`, after `pnpm seeker build`.
 * Writes `<out>/package/` and `<out>/seeker-ade-<version>.tgz`; `<out>`
 * defaults to `dist-seeker/`. Fails when a bundled package has no built
 * `lib/`, or when an overlay no longer contains a line this script rewrites.
 * Before raising the DeepSeek Harness version, compare each package in
 * `REPLACED` with its release: it runs beside released packages.
 */
import { stripTypeScriptTypes } from 'node:module'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'

/** Version of the `seeker-ade` npm package, independent of the DeepSeek Harness version it runs. */
const SEEKER_VERSION = '0.2.0'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Bundled packages that run in place of a released one, by the id of the row they replace. */
const REPLACED = {
  // The released controller has no `documentsSubdirectory` setting.
  'workspace-controller': 'packages/api/workspace-controller',
  // The released Hero has no `conversation.hero.headline` Slot for the Seeker ADE greeting.
  'ui-conversation': 'packages/client/ui-conversation',
  // The released command list refreshes once per command an agent registers, which logs React error 185.
  'ui-commands': 'packages/client/ui-commands',
}

/** Workspace packages bundled into `seeker-ade`, by package directory. */
const BUNDLED = [
  'packages/experimental/llm-acp',
  'packages/experimental/ui-brand-seeker',
  'packages/experimental/ui-model-picker-seeker',
  'packages/experimental/network-access',
  ...Object.values(REPLACED),
]

/** Manifest fields read from a workspace package. */
interface Manifest {
  name: string
  version: string
  bin?: Record<string, string>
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

const cliVersion = manifest(join(repoRoot, 'apps/cli')).version
const vendorVersions = new Map<string, string>()
for (const vendor of readdirSync(join(repoRoot, 'vendor'))) {
  const path = join(repoRoot, 'vendor', vendor, 'package.json')
  if (existsSync(path)) {
    const { name, version } = manifest(join(repoRoot, 'vendor', vendor))
    vendorVersions.set(name, version)
  }
}

/**
 * Turn a workspace dependency specifier into the published range.
 * @param name - dependency package name.
 * @param specifier - specifier from a workspace manifest.
 * @returns the range npm installs.
 */
function publishedRange(name: string, specifier: string): string {
  if (specifier === 'workspace:*') return cliVersion
  if (specifier === 'workspace:~') {
    const version = vendorVersions.get(name)
    if (version === undefined) throw new Error(`pack-seeker: no vendored version for ${name}`)
    return `~${version}`
  }
  if (specifier.startsWith('workspace:')) throw new Error(`pack-seeker: unsupported specifier ${specifier} for ${name}`)
  return specifier
}

/**
 * Replace one exact text in an overlay, failing when it is absent.
 * @param text - overlay text.
 * @param from - text to replace; must occur exactly once.
 * @param to - replacement text.
 * @returns the rewritten overlay.
 */
function rewrite(text: string, from: string, to: string): string {
  if (text.split(from).length !== 2) throw new Error(`pack-seeker: overlay text not found exactly once: ${from}`)
  return text.replace(from, to)
}

/**
 * Copy the runtime files of a built package, without source maps, declarations, or build info.
 * @param from - package directory.
 * @param to - destination directory.
 */
function copyRuntime(from: string, to: string): void {
  if (!existsSync(join(from, 'lib'))) throw new Error(`pack-seeker: ${from} has no lib/; run pnpm seeker build first`)
  for (const part of ['lib', 'locale', 'LICENSE']) {
    if (!existsSync(join(from, part))) continue
    cpSync(join(from, part), join(to, part), {
      recursive: true,
      filter: source => statSync(source).isDirectory()
        ? !source.endsWith(`${sep}lib${sep}types`)
        : !/\.(?:map|tsbuildinfo)$|\.d\.[cm]?ts$/.test(source),
    })
  }
}

const outFlag = process.argv.indexOf('--out')
const out = resolve(outFlag === -1 ? join(repoRoot, 'dist-seeker') : process.argv[outFlag + 1] ?? '')
const staging = join(out, 'package')
rmSync(staging, { recursive: true, force: true })
mkdirSync(staging, { recursive: true })

const dependencies: Record<string, string> = { '@deepseek-ai/dsh': cliVersion }
const bundled: string[] = []
for (const directory of BUNDLED) {
  const source = join(repoRoot, directory)
  const { dependencies: runtime = {}, peerDependencies = {}, ...rest } = manifest(source)
  const target = join(staging, 'node_modules', rest.name)
  copyRuntime(source, target)
  const kept = Object.fromEntries(Object.entries(rest).filter(([field]) => !['devDependencies', 'peerDependenciesMeta', 'scripts'].includes(field)))
  writeFileSync(join(target, 'package.json'), JSON.stringify(kept, undefined, 2) + '\n')
  for (const [name, specifier] of Object.entries({ ...peerDependencies, ...runtime })) {
    if (BUNDLED.some(other => manifest(join(repoRoot, other)).name === name)) continue
    dependencies[name] = publishedRange(name, specifier)
  }
  dependencies[rest.name] = rest.version
  bundled.push(rest.name)
}

const examples = join(repoRoot, 'apps/cli/config/examples')
let ade = readFileSync(join(examples, 'ade.overlay.yml'), 'utf8')
for (const name of ['llm-acp', 'ui-brand-seeker', 'ui-model-picker-seeker', 'network-access'].map(short => `@deepseek-ai/dsh-${short}`)) {
  ade = rewrite(ade, `name: '${name}'`, `name: './node_modules/${name}/lib/index.js'`)
}
ade = rewrite(ade, '- id: workspace-controller\n  config:\n    documentsSubdirectory: seeker-ade\n', '')
for (const [id, directory] of Object.entries(REPLACED)) {
  ade += [
    `- id: ${id}`,
    '  disabled: true',
    '- insert:',
    `    - id: seeker-${id}`,
    `      name: './node_modules/${manifest(join(repoRoot, directory)).name}/lib/index.js'`,
    ...id === 'workspace-controller' ? ['      config:', '        documentsSubdirectory: seeker-ade'] : [],
    '',
  ].join('\n')
}
writeFileSync(join(staging, 'ade.overlay.yml'), ade)
cpSync(join(examples, 'ade-deepseek.overlay.yml'), join(staging, 'ade-deepseek.overlay.yml'))
cpSync(join(repoRoot, 'scripts/seeker-npm/bin.mjs'), join(staging, 'bin.mjs'))
// Node.js does not run TypeScript below node_modules.
const addresses = 'packages/experimental/network-access/src/addresses.ts'
writeFileSync(join(staging, 'addresses.mjs'), stripTypeScriptTypes(readFileSync(join(repoRoot, addresses), 'utf8')))
writeFileSync(join(staging, 'network.mjs'), stripTypeScriptTypes(
  rewrite(readFileSync(join(repoRoot, 'scripts/seeker-npm/network.ts'), 'utf8'), `from '../../${addresses}'`, "from './addresses.mjs'")))
cpSync(join(repoRoot, 'scripts/seeker-npm/README.md'), join(staging, 'README.md'))
cpSync(join(repoRoot, 'LICENSE'), join(staging, 'LICENSE'))

const sorted = Object.fromEntries(Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b)))
writeFileSync(join(staging, 'package.json'), JSON.stringify({
  name: 'seeker-ade',
  version: SEEKER_VERSION,
  description: 'Seeker ADE: a Web UI for ACP coding agents such as Claude Code, Codex, pi, and opencode. A fork of DeepSeek Harness, not affiliated with DeepSeek.',
  license: 'MIT',
  repository: { type: 'git', url: 'git+https://github.com/azs06/seeker-ade.git' },
  type: 'module',
  bin: { 'seeker-ade': 'bin.mjs' },
  engines: manifest(join(repoRoot, 'apps/cli')).engines,
  files: ['bin.mjs', 'network.mjs', 'addresses.mjs', 'ade.overlay.yml', 'ade-deepseek.overlay.yml', 'README.md', 'LICENSE'],
  dependencies: sorted,
  bundleDependencies: bundled.sort(),
}, undefined, 2) + '\n')

const { stdout } = await execa('npm', ['pack', '--silent', '--pack-destination', out], { cwd: staging })
console.log(`pack-seeker: wrote ${join(out, stdout.trim().split('\n').at(-1) ?? '')}`)
