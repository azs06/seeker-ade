/** Which bytes of an agent's error output reach the terminal, and how the relay ends. */
import { PassThrough, Writable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { relayDiagnostics, unknownMessageFilter } from '../src/diagnostics.ts'

const hidden = 'Unexpected case: {"type":"system"}\n'

/** Filter one input in chunks of `size` bytes. */
function filtered(input: string | Buffer, size = Infinity): Buffer {
  const bytes = Buffer.from(input)
  const filter = unknownMessageFilter()
  const shown: Buffer[] = []
  for (let at = 0; at < bytes.length; at += size) shown.push(filter.push(bytes.subarray(at, at + size)))
  return Buffer.concat([...shown, filter.end()])
}

const never = new Promise<never>(() => { /* the agent keeps running */ })

describe('unknown-message filter', () => {
  it.each([1, 2, 7, Infinity])('hides only unknown-message lines in chunks of %s bytes', (size) => {
    expect(filtered(`a\n${hidden}\n${hidden}Unexpected case: disk full\r\nUnexpected`, size).toString())
      .toBe('a\n\nUnexpected case: disk full\r\nUnexpected')
  })

  it('hides the whole line when its JSON contains other Unicode line breaks', () => {
    expect(filtered(`Unexpected case: ${JSON.stringify({ detail: 'a\u2028b\u2029c\u0085d' })}\nnext`).toString()).toBe('next')
  })

  it('returns other bytes unchanged, including carriage returns and invalid UTF-8', () => {
    const bytes = Buffer.concat([Buffer.from('10%\r20%\rdone\n'), Buffer.from([0xff, 0xfe, 0x0a]), Buffer.from('é')])
    expect(filtered(bytes, 1).equals(bytes)).toBe(true)
  })

  it('shows text before its line ends', () => {
    expect(unknownMessageFilter().push(Buffer.from('Passphrase: ')).toString()).toBe('Passphrase: ')
  })
})

describe('diagnostics relay', () => {
  it('shows a withheld line start when the output ends', async () => {
    const [source, terminal] = [new PassThrough(), new PassThrough()]
    relayDiagnostics(source, never, terminal)
    source.end(`${hidden}Unexp`)
    await vi.waitFor(() => { expect(String(terminal.read() ?? '')).toBe('Unexp') })
  })

  it('pauses the agent while the terminal is behind', async () => {
    const source = new PassThrough()
    let release: (() => void) | undefined
    const written: string[] = []
    const terminal = new Writable({
      highWaterMark: 1,
      write(chunk: Buffer, _encoding, callback) {
        written.push(chunk.toString())
        release = callback
      },
    })
    relayDiagnostics(source, never, terminal)
    source.write('one\n')
    await vi.waitFor(() => { expect(written).toEqual(['one\n']) })
    expect(source.isPaused()).toBe(true)
    source.write('two\n')
    release?.()
    await vi.waitFor(() => { expect(written).toEqual(['one\n', 'two\n']) })
    source.destroy()
    await vi.waitFor(() => { expect(terminal.listenerCount('drain')).toBe(0) })
  })

  it('survives a read error', async () => {
    const source = new PassThrough()
    relayDiagnostics(source, never, new PassThrough())
    source.destroy(new Error('EIO'))
    await vi.waitFor(() => { expect(source.closed).toBe(true) })
  })

  it.each([
    ['exits', () => Promise.resolve()],
    ['fails to start', () => Promise.reject(new Error('ENOENT'))],
  ])('closes output that a leftover process holds open once the agent %s', async (_, done) => {
    const source = new PassThrough()
    relayDiagnostics(source, done(), new PassThrough())
    await vi.waitFor(() => { expect(source.destroyed).toBe(true) })
  })
})
