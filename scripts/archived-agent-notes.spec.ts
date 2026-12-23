import { describe, expect, it } from 'vitest'
import {
  extendArchiveManifest,
  parseArchiveManifest,
  renderArchiveManifest,
  validateArchiveArtifacts,
  validateArchiveManifestExtension,
  type ArchiveManifest,
} from './archived-agent-notes.ts'
import { isArchivedAgentNotePath } from './repo-files.ts'

const NOTE = 'process/2026-07-26-example.md'

function fixture(): Map<string, Buffer> {
  return new Map([
    [NOTE, Buffer.from('# Agent Note: Example\n\nStatus: implemented\nArchived: 2026-07-26\n\n## Problem\n\nExample.\n')],
    ['feature/2026-07-20-other.md', Buffer.from('# Historical decision\nStatus: implemented\nArchived: 2026-07-26\n')],
  ])
}

describe('archived Agent Notes', () => {
  it('recognizes archived paths with POSIX and Windows separators', () => {
    expect(isArchivedAgentNotePath('.agents/notes/archived/process/example.md')).toBe(true)
    expect(isArchivedAgentNotePath('.agents\\notes\\archived\\process\\example.md')).toBe(true)
    expect(isArchivedAgentNotePath('.agents/notes/implemented/process/example.md')).toBe(false)
  })

  it('accepts implemented notes with archive metadata, whatever their title format', () => {
    expect(validateArchiveArtifacts(fixture())).toEqual([])
  })

  it.each([
    ['Status: proposed\nArchived: 2026-07-26', /requires `Status: implemented`/],
    ['Status: implemented\n\nArchived: 2026-07-26', /immediately after the status/],
    ['Status: implemented\nArchived: 2026-02-30', /valid date/],
    ['Status: implemented\nArchived: 2026-07-25', /predates the note filename/],
  ])('rejects invalid archive metadata: %s', (metadata, error) => {
    const artifacts = fixture()
    artifacts.set(NOTE, Buffer.from(`# Historical decision\n${metadata}\n`))
    expect(validateArchiveArtifacts(artifacts).join('\n')).toMatch(error)
  })

  it.each([
    ['process/2026-07-26-example.zh.md', /expected \{kind\}\/yyyy-mm-dd-topic\.md/],
    ['process/2026-07-26-example.i18n.yaml', /expected \{kind\}\/yyyy-mm-dd-topic\.md/],
    ['process/example.md', /expected \{kind\}\/yyyy-mm-dd-topic\.md/],
    ['unknown/2026-07-26-example.md', /unknown Agent Note kind/],
  ])('rejects the misplaced artifact %s', (path, error) => {
    const artifacts = fixture()
    artifacts.set(path, artifacts.get(NOTE)!)
    expect(validateArchiveArtifacts(artifacts).join('\n')).toMatch(error)
  })

  it('extends the manifest without permitting a sealed change or removal', () => {
    const artifacts = fixture()
    const first = extendArchiveManifest({ version: 2, files: {} }, artifacts)
    expect(first.errors).toEqual([])
    expect(first.added).toHaveLength(2)

    const sealed: ArchiveManifest = { version: 2, files: first.files }
    const changed = new Map(artifacts)
    changed.set(NOTE, Buffer.from('changed'))
    expect(extendArchiveManifest(sealed, changed).errors).toEqual([`${NOTE}: sealed content hash changed`])
    changed.delete(NOTE)
    expect(extendArchiveManifest(sealed, changed).errors).toContain(`${NOTE}: sealed artifact is missing`)
  })

  it('rejects replacing manifest seals alongside changed archive content', () => {
    const baseline: ArchiveManifest = { version: 2, files: { [NOTE]: `sha256:${'a'.repeat(64)}` } }
    expect(validateArchiveManifestExtension(baseline, { version: 2, files: { [NOTE]: `sha256:${'b'.repeat(64)}` } }))
      .toEqual([`${NOTE}: sealed manifest hash changed`])
    expect(validateArchiveManifestExtension(baseline, { version: 2, files: {} }))
      .toEqual([`${NOTE}: sealed manifest entry is missing`])
  })

  it('lets version 2 drop translations and reseal English notes, but never lose one or return to version 1', () => {
    const baseline: ArchiveManifest = { version: 1, files: {
      [NOTE]: `sha256:${'a'.repeat(64)}`,
      'process/2026-07-26-example.zh.md': `sha256:${'b'.repeat(64)}`,
      'process/2026-07-26-example.i18n.yaml': `sha256:${'c'.repeat(64)}`,
    } }
    const current: ArchiveManifest = { version: 2, files: { [NOTE]: `sha256:${'d'.repeat(64)}` } }
    expect(validateArchiveManifestExtension(baseline, current)).toEqual([])
    expect(validateArchiveManifestExtension(baseline, { version: 2, files: {} }))
      .toEqual([`${NOTE}: sealed manifest entry is missing`])
    expect(validateArchiveManifestExtension(current, baseline)).toEqual(['manifest version must not decrease'])
  })

  it('round-trips the deterministic manifest schema', () => {
    const content = renderArchiveManifest({ 'process/z.md': `sha256:${'a'.repeat(64)}` })
    expect(parseArchiveManifest(content)).toEqual({
      version: 2,
      files: { 'process/z.md': `sha256:${'a'.repeat(64)}` },
    })
  })
})
