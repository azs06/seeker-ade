/** Render the verified publication plan for GitHub's native deployment reviewers. */
import { load } from 'js-yaml'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { desktopWebsiteInstallerUrl } from '@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs'
import type { DesktopRetainedSource } from '@deepseek-ai/dsh-desktop-publisher/desktop-release-store.ts'
import type { desktopDeploymentEnvironment } from '@deepseek-ai/dsh-desktop-publisher/desktop-publish-route.ts'
import type { DesktopUploadPlan } from './desktop-upload-plan.ts'

function text(value: string): string {
  return value.replace(/[&<>"'|`\r\n\\*_\[\]()!~:]/gu, character => `&#${character.charCodeAt(0)};`)
}

function code(value: string): string { return `<code>${text(value)}</code>` }
function row(label: string, value: string): string { return `| ${label} | ${value} |` }
function link(url: string, label = url): string { return `<a href="${text(url)}">${text(label)}</a>` }

/**
 * Render Chinese approval details after package, destination and signature verification succeeds.
 * @param source Verified retained packaging identity; a test plan requires its validated release ID.
 * @param plans Validated per-channel upload plans; YAML contents are the bytes that will be uploaded.
 * @param approval Digest bound to the approved manifest and upload plans.
 * File SHA-256 hex supports `shasum -a 256` on downloads; upload reconciliation separately uses SHA-512 base64.
 * @param uploadWebsite Whether the selected operation also replaces the production website installer.
 * @param environment Deployment environment selected by the preparation job.
 * @param bucketOverride Bucket name used when website-only publication has no channel upload plan.
 * @returns GitHub-flavored Markdown with final URLs and upload-byte fingerprints, without credentials or local paths.
 */
export async function desktopPublicationSummary(
  source: DesktopRetainedSource,
  plans: readonly { readonly channel: 'nightly' | 'stable' | 'develop'; readonly plan: DesktopUploadPlan }[],
  approval: string,
  uploadWebsite: boolean,
  environment: ReturnType<typeof desktopDeploymentEnvironment>,
  bucketOverride?: string,
): Promise<string> {
  const first = plans[0]?.plan
  const environmentName = first?.environment ?? source.preset
  const target = first?.target ?? source.target
  const version = first?.version ?? source.version
  const bucket = first?.bucket ?? bucketOverride ?? ''
  const targetChannels = plans.map(entry => entry.channel)
  const files: string[] = []
  const installers: string[] = []
  const feeds: string[] = []
  const percentageRows: string[] = []
  const signingResult = target === 'win-x64' ? 'EXE signature verified' : 'DMG verified<br>application inside the ZIP verified'
  const installerExtension = { 'mac-arm64': '.dmg', 'mac-x64': '.dmg', 'win-x64': '.exe', 'linux-x64': '.AppImage' }[target]
  for (const { channel, plan } of plans) {
    const origin = new URL(plan.publicUrl).origin
    const url = (key: string) => `${origin}/${key.split('/').map(encodeURIComponent).join('/')}`
    for (const file of plan.artifacts) {
      const hash = createHash('sha256')
      let size = 0
      const bytes = file.contents === undefined ? createReadStream(file.path) : [Buffer.from(file.contents)]
      for await (const chunk of bytes) { size += chunk.length; hash.update(chunk) }
      files.push(row(link(url(file.key), file.filename), `${size} bytes | ${code(hash.digest('hex'))}`))
      if (!file.channelMetadata && file.filename.endsWith(installerExtension)) installers.push(link(url(file.key)))
      if (file.channelMetadata) {
        feeds.push(link(url(file.key)))
        const metadata = z.object({ stagingPercentage: z.number().optional() }).parse(load(file.contents!))
        const label = plans.length > 1 ? `Rollout percentage (${channel})` : 'Rollout percentage'
        percentageRows.push(row(label, metadata.stagingPercentage === undefined ? 'Everyone (not set)' : `${metadata.stagingPercentage}%`))
      }
    }
  }
  const runUrl = `https://github.com/${source.repository}/actions/runs/${source.runId}/attempts/${source.attempt}`
  const automatic = environment === 'desktop-production-nightly'
  const tag = plans.length > 0 && environmentName === 'production'
    ? code(`desktop-v${version}`)
    : environmentName === 'test' ? 'Not created (test environment)' : 'Not created (website installers only)'
  return [
    '', '## Confirm before publication', '',
    automatic ? `${code(environment)} publishes automatically after the checks pass.`
      : `Check the following information, then click **Review deployments**, select ${code(environment)}, and click **Approve and deploy**. Click **Reject** when anything is wrong.`, '',
    '| Item | Publication |', '| --- | --- |',
    row('Environment', code(environmentName)),
    row('Version', code(version)),
    row('Channel marker inside the package', code(source.channel)),
    row('Target channels', targetChannels.length > 0 ? targetChannels.map(channel => code(channel)).join(', ') : 'No automatic-update channel (website installers only)'),
    ...percentageRows,
    row('Platform', code(target)),
    ...(environmentName === 'test' ? [row('Test release ID', `${code(source.testReleaseId!)}<br>Random prefix of the test download path, which makes the URL harder to guess; consecutive upgrade tests must use the same value.`)] : []),
    ...(plans.length > 0 ? [
      row('Download URL preview', `${installers.join('<br>')}<br>The URL after publication; it may not work before approval.`),
      row('Update YAML', `${feeds.join('<br>')}<br>This publication updates the file; before approval it may not exist or may still name the previous version.`),
    ] : []),
    row('Package source', `${link(runUrl, `Package run #${source.runId} · attempt ${source.attempt}`)}<br>Source: ${code(`${source.sourceRef} @ ${source.commit}`)}<br>Packaging machine: ${code(source.runnerName)}`),
    target === 'linux-x64' ? row('AppImage integrity', 'Size and SHA-512 verified') : row('Signing and notarization', signingResult),
    ...(uploadWebsite && environmentName === 'production' ? [row('Fixed website installer',
      `${link(desktopWebsiteInstallerUrl(target))}<br>Becomes version ${code(version)}. The existing installer is replaced, without downgrade protection. A later job uploads it and refreshes the cache, and may need a separate approval.`)] : []),
    row('Git tag', tag), '', automatic ? '### Automatic publication steps' : '### After approval', '',
    ...(plans.length > 0 ? [
      '1. Verify the artifacts and publication targets again; stop when they differ from the approved digest.',
      '2. Lock each selected channel separately, upload missing files, and skip existing files with the same content; stop on a content conflict.',
      '3. Update the YAML files above and save a separate publication record for each channel.',
      ...(environmentName === 'production' ? ['4. Create the Git tag above on the packaged commit; when that fails, record that the package is published and its tag is still missing.'] : []),
    ] : [
      '1. Skip automatic-update channels. A later website job verifies the SHA-512 of the production installer, replaces the fixed website download, and refreshes the cache.',
    ]), '',
    ...(environmentName === 'test' ? ['**This run publishes only to test and does not change production.**', ''] : []),
    '<details>', '<summary>Technical details and file list</summary>', '',
    `COS bucket: ${code(bucket)}`, '',
    ...(environmentName === 'test' ? [
      'The release ID comes from the manifest of the package. Packaging uses the form field `test_release_id`, or `DOWNLOAD_TEST_RELEASE_ID` from `presets/test.env` on the machine when the field is empty. Publication does not choose it again.', '',
    ] : []),
    `Approval digest SHA-256: ${code(approval)}`, '',
    ...(files.length > 0 ? [
      `${files.length} files. Sizes and SHA-256 values describe the bytes uploaded, including the updated YAML.`, '',
      '| File | Size | SHA-256 |', '| --- | --- | --- |', ...files, '',
    ] : ['No automatic-update channel was selected, so there are no channel files to upload.', '']),
    '</details>', '',
    'In a public repository, the download paths and the test release ID in this summary are public too. A random prefix does not replace access control.', '',
  ].join('\n')
}
