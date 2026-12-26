/**
 * Build Seeker ADE's plugins and the patched DeepSeek Harness packages.
 *
 * Usage: `pnpm run build`. Each package gets `lib/index.js` for Node.js and
 * `lib/client.js` for the browser. Then `scripts/pack.ts` assembles the
 * `seeker-ade` package in `dist-seeker/package/`, which `pnpm seeker` starts.
 */
import { cpSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { decoratorPlugin } from '@deepseek-ai/dsh-typert-generator/tsdown'
import { build, type UserConfig } from 'tsdown'
import { clientBundle } from './client-bundle.ts'
import { assemble, PLUGINS } from './pack.ts'
import { PATCHED, patchedDirectory, preparePatched, root } from './patched.ts'
import { writeRemoteDescriptors } from './remote-descriptors.ts'



/**
 * Configure the Node.js half of one package. Production and peer dependencies
 * stay imports; everything else is bundled.
 * @param directory - package directory.
 * @param entry - source entries.
 * @returns the tsdown configuration.
 */
function nodeBundle(directory: string, entry: string[]): UserConfig {
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
    name: string
    dependencies?: Record<string, string>
    peerDependencies?: Record<string, string>
  }
  const installed = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })
  const external = (specifier: string): boolean => installed.some(name => specifier === name || specifier.startsWith(`${name}/`))
  return {
    name: manifest.name,
    cwd: directory,
    entry,
    outDir: 'lib',
    format: 'esm',
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
    deps: { neverBundle: external, alwaysBundle: specifier => !specifier.startsWith('node:') && !external(specifier) },
    plugins: [decoratorPlugin()],
  }
}

preparePatched()
const own = PLUGINS.map(name => join(root, 'packages', name))
const patched = Object.values(PATCHED).map(patchedDirectory)
for (const directory of own) rmSync(join(directory, 'lib'), { recursive: true, force: true })

// The workspace-controller patch leaves its Remote methods alone, so the released descriptors still describe it.
writeRemoteDescriptors(join(root, 'packages/network-access'))
writeRemoteDescriptors(join(root, 'packages/agent-settings'))
for (const file of ['typert.host.js', 'typert.remote-client.js', 'typert.remote-client.d.ts']) {
  cpSync(join(root, 'node_modules/@deepseek-ai', PATCHED['workspace-controller'], 'lib', file), join(patchedDirectory(PATCHED['workspace-controller']), 'lib', file))
}

const configs = [...own, ...patched].flatMap(directory => [
  nodeBundle(directory, [
    'src/index.ts',
    ...directory.endsWith('/llm-acp') ? ['src/ultracode.ts'] : [],
    ...directory.endsWith('/agent-settings') ? ['src/providers.ts'] : [],
  ]),
  clientBundle(directory),
])
await Promise.all(configs.map(config => build({ ...config, config: false, tsconfig: join(root, 'tsconfig.client.json'), logLevel: 'warn' })))
assemble()
