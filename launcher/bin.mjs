#!/usr/bin/env node
/**
 * `seeker-ade`: start the DeepSeek Harness Web UI from the installed
 * `@deepseek-ai/dsh` with the Seeker ADE overlay, keeping data in `~/.seeker`.
 *
 * Usage: `seeker-ade [--deepseek] [--lan[=<address>]] [--tailscale[=<port>]]
 * [--patch <file>]... [dsh web arguments]`.
 * `--deepseek` adds the overlay that brings back DeepSeek Harness's own agent.
 * `--lan` and `--tailscale` open the Web UI to other devices (`network.mjs`).
 * Every `--patch` argument is moved ahead of the others, because `dsh` reads
 * its own flags only up to the first one it does not know. `DSH_HOME`, when
 * set, replaces `~/.seeker`. The exit code is the child's; a child stopped by
 * a signal exits 1.
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { prepareProviders } from '@deepseek-ai/dsh-agent-settings/providers'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NetworkAccessError, openNetworkAccess } from './network.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const dshManifest = require.resolve('@deepseek-ai/dsh/package.json')
const dshBin = join(dirname(dshManifest), require(dshManifest).bin.dsh)

const patches = ['--patch', join(here, 'ade.overlay.yml')]
const rest = []
let pendingPatch = false
for (const argument of process.argv.slice(2)) {
  if (pendingPatch) {
    patches.push('--patch', argument)
    pendingPatch = false
  } else if (argument === '--patch') {
    pendingPatch = true
  } else if (argument.startsWith('--patch=')) {
    patches.push(argument)
  } else if (argument === '--deepseek') {
    patches.push('--patch', join(here, 'ade-deepseek.overlay.yml'))
  } else {
    rest.push(argument)
  }
}
// A trailing `--patch` without a path goes to the Web app, which rejects it as an unknown option.
if (pendingPatch) rest.push('--patch')

// `npx seeker-ade` exports its own settings as `npm_*` variables, such as
// `npm_config_package`; agents started with `npx` would inherit them and run
// the wrong package, so the Harness starts without them.
const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('npm_') && name !== 'INIT_CWD'))
const home = process.env.DSH_HOME
const env = { ...inherited, DSH_HOME: home !== undefined && home.trim().length > 0 ? home : join(homedir(), '.seeker') }
// The settings panel owns this layer. Explicit command-line patches still win.
const providers = prepareProviders(env.DSH_HOME, join(here, 'ade.overlay.yml'))
patches.splice(2, 0, '--patch', providers)
const access = await openNetworkAccess(rest).catch((error) => {
  if (!(error instanceof NetworkAccessError)) throw error
  console.error(`seeker-ade: ${error.message}`)
  process.exit(1)
})
const child = spawn(process.execPath, [dshBin, 'web', ...patches, ...access.args], { stdio: 'inherit', env: { ...env, ...access.env } })
// Ctrl+C reaches the child through the terminal's process group; SIGTERM is addressed to this process alone.
process.once('SIGTERM', () => child.kill('SIGTERM'))
child.on('exit', (code) => {
  void access.close()
  process.exitCode = code ?? 1
})
