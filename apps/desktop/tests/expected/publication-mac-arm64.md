
## Confirm before publication

Check the following information, then click **Review deployments**, select <code>desktop-test</code>, and click **Approve and deploy**. Click **Reject** when anything is wrong.

| Item | Publication |
| --- | --- |
| Environment | <code>test</code> |
| Version | <code>1.0.0</code> |
| Channel marker inside the package | <code>nightly</code> |
| Target channels | <code>nightly</code> |
| Rollout percentage | Everyone (not set) |
| Platform | <code>mac-arm64</code> |
| Test release ID | <code>aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</code><br>Random prefix of the test download path, which makes the URL harder to guess; consecutive upgrade tests must use the same value. |
| Download URL preview | <a href="https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bin/mac-arm64/deepseek-harness-1.0.0-mac-arm64.dmg">https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bin/mac-arm64/deepseek-harness-1.0.0-mac-arm64.dmg</a><br>The URL after publication; it may not work before approval. |
| Update YAML | <a href="https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/feeds/mac-arm64/nightly-mac.yml">https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/feeds/mac-arm64/nightly-mac.yml</a><br>This publication updates the file; before approval it may not exist or may still name the previous version. |
| Package source | <a href="https&#58;//github.com/owner/repo/actions/runs/10/attempts/2">Package run #10 · attempt 2</a><br>Source: <code>main @ bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb</code><br>Packaging machine: <code>fixture-runner</code> |
| Signing and notarization | DMG verified<br>application inside the ZIP verified |
| Git tag | Not created (test environment) |

### After approval

1. Verify the artifacts and publication targets again; stop when they differ from the approved digest.
2. Lock each selected channel separately, upload missing files, and skip existing files with the same content; stop on a content conflict.
3. Update the YAML files above and save a separate publication record for each channel.

**This run publishes only to test and does not change production.**

<details>
<summary>Technical details and file list</summary>

COS bucket: <code>fixture-1250000000</code>

The release ID comes from the manifest of the package. Packaging uses the form field `test_release_id`, or `DOWNLOAD_TEST_RELEASE_ID` from `presets/test.env` on the machine when the field is empty. Publication does not choose it again.

Approval digest SHA-256: <code>cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc</code>

4 files. Sizes and SHA-256 values describe the bytes uploaded, including the updated YAML.

| File | Size | SHA-256 |
| --- | --- | --- |
| <a href="https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bin/mac-arm64/deepseek-harness-1.0.0-mac-arm64.dmg">deepseek-harness-1.0.0-mac-arm64.dmg</a> | 11 bytes | <code>eac5da462cb16554774d722fa4093739ffc9ade2f4c6e8ee54041e71908f1408</code> |
| <a href="https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bin/mac-arm64/deepseek-harness-1.0.0-mac-arm64.zip">deepseek-harness-1.0.0-mac-arm64.zip</a> | 23 bytes | <code>7039e7b3e00d39fbfb2948ba31b6216ac9ffff01b4117a1cec08025255d9ad10</code> |
| <a href="https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bin/mac-arm64/deepseek-harness-1.0.0-mac-arm64.zip.blockmap">deepseek-harness-1.0.0-mac-arm64.zip.blockmap</a> | 16 bytes | <code>4fd6c7d73e713d7f54f173dfc845d046d267f9e62c80a92670b0696131bfb74a</code> |
| <a href="https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/feeds/mac-arm64/nightly-mac.yml">nightly-mac.yml</a> | 276 bytes | <code>86180a8b9207744d8300e993040f28ad8812f16cf30367b2f04f5dcfadb87452</code> |

</details>

In a public repository, the download paths and the test release ID in this summary are public too. A random prefix does not replace access control.
