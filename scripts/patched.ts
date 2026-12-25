/**
 * DeepSeek Harness packages that Seeker ADE runs with changes of its own.
 *
 * Each `patches/<package>.patch` changes the `src` and `locale` of the npm
 * package `@deepseek-ai/<package>`. {@link preparePatched} copies the
 * installed package to `.build/<package>` and applies the patch there; builds,
 * type checks, and tests read that copy. A patch that no longer applies fails
 * the command, which is how a new Harness release reports that a change needs
 * attention. `pnpm install` runs this module; run `pnpm run prepare` after
 * editing a patch.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Repository root. */
export const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Patched packages, by the id of the Harness row that loads them. */
export const PATCHED = {
  // The released controller has no `documentsSubdirectory` setting.
  'workspace-controller': 'dsh-api-workspace-controller',
  // The released Hero has no `conversation.hero.headline` Slot for the Seeker ADE greeting; typing also re-renders less.
  'ui-conversation': 'dsh-client-ui-conversation',
  // The released command list refreshes once per command an agent registers, which logs React error 185.
  'ui-commands': 'dsh-client-ui-commands',
} as const

/**
 * Locate the patched copy of a package.
 * @param name - package name without its scope.
 * @returns the directory below `.build/`.
 */
export function patchedDirectory(name: string): string {
  return join(root, '.build', name)
}

/** Copy the installed packages to `.build/` and apply their patches. */
export function preparePatched(): void {
  for (const name of Object.values(PATCHED)) {
    const installed = join(root, 'node_modules/@deepseek-ai', name)
    const target = patchedDirectory(name)
    rmSync(target, { recursive: true, force: true })
    mkdirSync(target, { recursive: true })
    for (const part of ['src', 'locale', 'package.json', 'LICENSE']) {
      if (existsSync(join(installed, part))) cpSync(join(installed, part), join(target, part), { recursive: true })
    }
    try {
      // Outside a repository `git apply` resolves paths against `cwd`; inside one it skips ignored directories silently.
      execFileSync('git', ['apply', '--whitespace=nowarn', join(root, 'patches', `${name}.patch`)], {
        cwd: target, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(target) },
      })
    } catch (error) {
      throw new Error(`patches/${name}.patch does not apply to the installed @deepseek-ai/${name}; update the patch for this release`, { cause: error })
    }
  }
}

if (import.meta.main) preparePatched()
