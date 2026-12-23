/** A `tailscale` program for tests: a Node.js script that records its arguments. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { NetworkHost } from '../src/addresses.ts'

/** Script text of a `serve` that works until it is stopped. */
export const SERVING = "console.log('Available within your tailnet:'); setInterval(() => {}, 1000)"

/**
 * Write the script and describe a machine that runs it.
 * @param root - directory for the script and its `calls` record.
 * @param options.status - value of `tailscale status --json`, or script text run instead of printing one.
 * @param options.serve - script text of `tailscale serve`.
 * @param options.addresses - IPv4 addresses of the machine.
 * @param options.routed - source address of the default route.
 * @returns machine facts for the functions under test.
 */
export function machine(root: string, options: {
  status?: object | string
  serve?: string
  addresses?: string[]
  routed?: string
} = {}): NetworkHost {
  const { status = { BackendState: 'Running', Self: { DNSName: 'box.example.ts.net.' } }, serve = SERVING } = options
  const script = join(root, 'tailscale.mjs')
  writeFileSync(script, `
import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(join(root, 'calls'))}, args.join(' ') + '\\n')
if (args[0] === 'status') { ${typeof status === 'string' ? status : `console.log(${JSON.stringify(JSON.stringify(status))})`} }
else { ${serve} }
`)
  return {
    addresses: () => options.addresses ?? ['192.168.1.5'],
    routedAddress: () => Promise.resolve(options.routed),
    tailscale: [process.execPath, script],
  }
}
