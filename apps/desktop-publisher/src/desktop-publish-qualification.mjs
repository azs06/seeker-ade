/** Explain why retained debugging packages cannot enter either publication environment. */

/**
 * Return rebuilding instructions for debugging packages.
 * @param {string} qualification Recorded package qualification.
 * @returns {string | undefined} Diagnostic, or undefined for a non-debugging qualification.
 */
export function desktopPublishQualificationError(qualification) {
  const remedy = qualification === 'unsigned'
    ? 'This package is unsigned. Rerun the Windows packaging workflow with signing=signed. '
    : qualification === 'unnotarized'
      ? 'This package skipped notarization (unnotarized). Rerun the macOS packaging workflow with skip notarization off, and complete notarization and stapling. '
      : undefined
  return remedy && `desktop publish: ${remedy}The current artifacts are for internal debugging only: they cannot be published to test or production or used for automatic updates. After packaging succeeds, publish with the new run ID / attempt; rerunning this publication job has no effect.`
}
