/**
 * Seeker ADE from source, with its own home so it never shares Sessions,
 * credentials, or profiles with a DeepSeek Harness installation.
 *
 * Usage:
 * - `pnpm seeker [dsh web arguments]` runs `dsh web` with the ADE overlay
 *   (`apps/cli/config/examples/ade.overlay.yml`) and forwards every argument
 *   after it, for example `pnpm seeker --port 3091 --no-open`. Each
 *   `--patch <path>` argument is moved ahead of the others, because `dsh`
 *   reads its own flags only up to the first one it does not know, so those
 *   overlays apply after the ADE overlay wherever they appear.
 *   `--lan` and `--tailscale` share the UI with other devices
 *   (`scripts/seeker-npm/share.mjs`).
 * - `pnpm seeker build` runs `build:artifacts` with the browser tab title
 *   `Seeker ADE`.
 *
 * Both commands set `DSH_HOME` to `~/.seeker` and `DSH_CLIENT_TITLE` to
 * `Seeker ADE` unless the environment already sets them. The exit code is the
 * child's; a child stopped by a signal exits 1.
 */
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { resolveShare, serveOnTailnet, ShareError } from './seeker-npm/share.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Keep a non-blank inherited value, otherwise use the Seeker default.
 * @param name - environment variable name.
 * @param fallback - value used when the variable is unset or blank.
 * @returns the value the child process receives.
 */
function inherited(name: string, fallback: string): string {
  const value = process.env[name]
  return value !== undefined && value.trim().length > 0 ? value : fallback
}

const env = {
  DSH_HOME: inherited('DSH_HOME', join(homedir(), '.seeker')),
  DSH_CLIENT_TITLE: inherited('DSH_CLIENT_TITLE', 'Seeker ADE'),
}

/**
 * Split `--patch <path>` and `--patch=<path>` arguments from the arguments for the Web app.
 * @param argv - arguments after `pnpm seeker`.
 * @returns the patch arguments and the remaining arguments, each in their original order.
 */
function splitPatches(argv: readonly string[]): { patches: string[]; rest: string[] } {
  const patches: string[] = []
  const rest: string[] = []
  let pendingPatch = false
  for (const argument of argv) {
    if (pendingPatch) {
      patches.push('--patch', argument)
      pendingPatch = false
    } else if (argument === '--patch') {
      pendingPatch = true
    } else if (argument.startsWith('--patch=')) {
      patches.push(argument)
    } else {
      rest.push(argument)
    }
  }
  // A trailing `--patch` without a path goes to the Web app, which rejects it as an unknown option.
  if (pendingPatch) rest.push('--patch')
  return { patches, rest }
}

const args = process.argv.slice(2)
const { patches, rest } = splitPatches(args)
const building = args[0] === 'build'
let share: ReturnType<typeof resolveShare> = { args: rest }
let stopSharing = (): void => {}
if (!building) {
  try {
    share = resolveShare(rest)
    if (share.tailscalePort !== undefined) stopSharing = await serveOnTailnet(share.tailscalePort)
  } catch (error) {
    if (!(error instanceof ShareError)) throw error
    console.error(`error: ${error.message}`)
    process.exit(1)
  }
}
const childArgs = building
  ? ['--import', 'tsx/esm', join(repoRoot, 'scripts', 'build.ts'), '--scope', 'artifacts', ...args.slice(1)]
  : [
    '--heapsnapshot-near-heap-limit=1', '--report-on-fatalerror', '--import', 'tsx/esm',
    join(repoRoot, 'apps', 'cli', 'src', 'bin.ts'), 'web',
    '--patch', join(repoRoot, 'apps', 'cli', 'config', 'examples', 'ade.overlay.yml'),
    ...patches,
    ...share.args,
  ]

const child = execa(process.execPath, childArgs, { cwd: repoRoot, env, stdio: 'inherit', reject: false })
// Ctrl+C reaches the child through the terminal's process group; SIGTERM is addressed to this process alone.
process.once('SIGTERM', () => child.kill('SIGTERM'))
const result = await child
stopSharing()
process.exitCode = result.exitCode ?? 1
