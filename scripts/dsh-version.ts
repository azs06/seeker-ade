/**
 * Move Seeker ADE to another DeepSeek Harness release.
 *
 * Usage: `pnpm dsh:version <version>`, for example `pnpm dsh:version
 * 0.3.0-rc.4`; npm tags such as `latest` work too. It rewrites the catalog in
 * `pnpm-workspace.yaml`. Then run `pnpm install`, which reports each file in
 * `patches/` that no longer applies, and `pnpm run check`.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execa } from 'execa'
import { root } from './patched.ts'

/** Harness packages whose manifests name the Cordis and Schemastery ranges of a release. */
const RANGE_SOURCES = ['dsh-llm', 'dsh-app-boot']

const requested = process.argv[2]
if (requested === undefined) throw new Error('usage: pnpm dsh:version <version>')
const { stdout } = await execa('npm', ['view', `@deepseek-ai/dsh@${requested}`, 'version', '--json'])
const version: unknown = JSON.parse(stdout)
if (typeof version !== 'string') throw new Error(`dsh-version: ${requested} does not name one release`)

const ranges: Record<string, string> = {}
for (const name of RANGE_SOURCES) {
  const view = await execa('npm', ['view', `@deepseek-ai/${name}@${version}`, 'dependencies', 'peerDependencies', '--json'])
  const fields = JSON.parse(view.stdout) as Record<string, Record<string, string>>
  Object.assign(ranges, ...Object.values(fields))
}

const file = join(root, 'pnpm-workspace.yaml')
const updated = readFileSync(file, 'utf8').replace(/^ {2}'(@deepseek-ai\/[^']+)': .+$/gm, (line, name: string) => {
  if (/^@deepseek-ai\/dsh(?:-|$)/.test(name)) return /: (?:true|false)$/.test(line) ? line : `  '${name}': ${version}`
  const range = ranges[name]
  if (range === undefined) throw new Error(`dsh-version: ${version} names no range for ${name}`)
  return `  '${name}': '${range}'`
})
writeFileSync(file, updated)
console.log(`dsh-version: the catalog names ${version}; run pnpm install, then pnpm run check`)
