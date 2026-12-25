/**
 * Error output of a Session's agent on its way to the terminal.
 * @module @deepseek-ai/dsh-llm-acp/diagnostics
 */
import type { Readable, Writable } from 'node:stream'

/**
 * How claude-agent-acp starts the line it logs for each Claude Code message it
 * does not know. These are harmless, arrive several times per turn, and can
 * quote a summary of the conversation.
 */
const UNKNOWN_MESSAGE = Buffer.from('Unexpected case: {')
const LINE_FEED = 0x0a

/**
 * Build a filter that leaves out unknown-message lines and returns all other
 * bytes unchanged. It withholds only a line start that may still become such a
 * line, so prompts and progress output appear at once and long lines take no
 * memory. Only a line feed ends a line: the hidden JSON may contain other
 * Unicode line breaks, and what follows them must stay hidden.
 * @returns `push`, which takes the next bytes and returns those to show, and `end`, which returns the bytes still withheld.
 */
export function unknownMessageFilter(): { push(chunk: Buffer): Buffer; end(): Buffer } {
  /** Matched bytes of the prefix, or how the rest of the line is treated. */
  let line: number | 'show' | 'hide' = 0
  return {
    push(chunk) {
      const shown: Buffer[] = []
      let at = 0
      while (at < chunk.length) {
        if (typeof line === 'number') {
          if (chunk[at] === UNKNOWN_MESSAGE[line]) {
            at++
            line = line + 1 === UNKNOWN_MESSAGE.length ? 'hide' : line + 1
          } else {
            shown.push(UNKNOWN_MESSAGE.subarray(0, line))
            line = 'show'
          }
          continue
        }
        const feed = chunk.indexOf(LINE_FEED, at)
        const next = feed === -1 ? chunk.length : feed + 1
        if (line === 'show') shown.push(chunk.subarray(at, next))
        if (feed !== -1) line = 0
        at = next
      }
      return Buffer.concat(shown)
    },
    end: () => UNKNOWN_MESSAGE.subarray(0, typeof line === 'number' ? line : 0),
  }
}

/**
 * Show an agent's error output without its unknown-message lines. A slow
 * terminal slows the agent down instead of filling memory.
 * The source is closed after the agent, because a process it left behind may
 * hold it open.
 * @param source - the agent's stderr.
 * @param done - settles once the agent exited and its output had time to drain.
 * @param terminal - receives the output.
 */
export function relayDiagnostics(source: Readable, done: Promise<unknown>, terminal: Writable = process.stderr): void {
  const filter = unknownMessageFilter()
  const resume = (): void => { source.resume() }
  source.on('data', (chunk: Buffer) => {
    const shown = filter.push(chunk)
    if (shown.length === 0 || terminal.write(shown)) return
    source.pause()
    terminal.once('drain', resume)
  })
  source.on('end', () => {
    const rest = filter.end()
    if (rest.length > 0) terminal.write(rest)
  })
  // Losing diagnostics must not stop the host; the exit of the agent is reported separately.
  source.on('error', () => { /* the stream closes itself */ })
  source.on('close', () => { terminal.off('drain', resume) })
  const close = (): void => { source.destroy() }
  void done.then(close, close)
}
