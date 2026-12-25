/**
 * Generate the Remote call descriptors of a plugin with DeepSeek Harness's
 * Typert generator.
 *
 * The generator accepts `@Remote` methods only when the package that declares
 * the decorator belongs to the workspace it reads, so it runs in
 * `.build/typert/` on copies of the plugin and of the Harness packages that
 * declare the decorator and extend its types.
 */
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WorkspaceTypertGenerator } from '@deepseek-ai/dsh-typert-generator'
import { root } from './patched.ts'

/**
 * Write `lib/typert.host.js` and `lib/typert.remote-client.*` of one package.
 * @param directory - package directory; its manifest exports `./typert` and `./remote`.
 */
export function writeRemoteDescriptors(directory: string): void {
  const workspace = join(root, '.build/typert')
  rmSync(workspace, { recursive: true, force: true })
  const harness = ['dsh-typert-protocol', 'dsh-typert-registry']
  const sources = { plugin: directory, ...Object.fromEntries(harness.map(name => [name, join(root, 'node_modules/@deepseek-ai', name)])) }
  const paths = (packages: string): Record<string, string[]> => Object.fromEntries(harness.flatMap(name => [
    [`@deepseek-ai/${name}`, [`${packages}/${name}/src/index.ts`]],
    [`@deepseek-ai/${name}/*`, [`${packages}/${name}/src/*.ts`]],
  ]))
  for (const [name, source] of Object.entries(sources)) {
    const target = join(workspace, 'packages', name)
    mkdirSync(target, { recursive: true })
    for (const part of ['src', 'package.json']) cpSync(join(source, part), join(target, part), { recursive: true })
    writeFileSync(join(target, 'tsconfig.host.json'), JSON.stringify({
      extends: '../../../../tsconfig.base.json',
      compilerOptions: { paths: paths('..') },
      include: ['src/*.ts'],
    }))
  }
  writeFileSync(join(workspace, 'tsconfig.host.json'), JSON.stringify({
    extends: './packages/plugin/tsconfig.host.json',
    compilerOptions: { paths: paths('./packages') },
    files: [],
    include: [],
    references: Object.keys(sources).map(name => ({ path: `./packages/${name}/tsconfig.host.json` })),
  }))

  const artifact = new WorkspaceTypertGenerator(workspace, { checkDiagnostics: false }).generateContributors(['host'])
    .find(({ packageRoot }) => packageRoot === 'packages/plugin')
  if (artifact?.remote === undefined) throw new Error(`remote-descriptors: ${directory} has no Remote methods`)
  mkdirSync(join(directory, 'lib'), { recursive: true })
  writeFileSync(join(directory, 'lib/typert.host.js'), artifact.js)
  writeFileSync(join(directory, 'lib/typert.host.d.ts'), artifact.dts)
  writeFileSync(join(directory, 'lib/typert.remote-client.js'), artifact.remote.js)
  writeFileSync(join(directory, 'lib/typert.remote-client.d.ts'), artifact.remote.dts)
}
