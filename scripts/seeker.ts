/**
 * Start Seeker ADE from this checkout.
 *
 * Usage: `pnpm seeker [options]`, with the options of `npx seeker-ade`. It
 * runs the package that `pnpm run build` assembled in `dist-seeker/package/`
 * and builds it first when it is missing; after changing a plugin, run
 * `pnpm run build` again. The exit code is the launcher's; a launcher stopped
 * by a signal exits 1.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { root } from './patched.ts'

const bin = join(root, 'dist-seeker/package/bin.mjs')
if (!existsSync(bin)) await import('./build.ts')
const child = spawn(process.execPath, [bin, ...process.argv.slice(2)], { stdio: 'inherit' })
// Ctrl+C reaches the child through the terminal's process group; SIGTERM is addressed to this process alone.
process.once('SIGTERM', () => child.kill('SIGTERM'))
child.on('exit', (code) => { process.exitCode = code ?? 1 })
