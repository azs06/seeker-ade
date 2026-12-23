
## Confirm before publication

Check the following information, then click **Review deployments**, select <code>desktop-production</code>, and click **Approve and deploy**. Click **Reject** when anything is wrong.

| Item | Publication |
| --- | --- |
| Environment | <code>production</code> |
| Version | <code>1.0.0</code> |
| Channel marker inside the package | <code>stable</code> |
| Target channels | <code>stable</code> |
| Rollout percentage | Everyone (not set) |
| Platform | <code>win-x64</code> |
| Download URL preview | <a href="https&#58;//download.example.com/dsh-desk/bin/win-x64/stable/deepseek-harness-1.0.0-win-x64.exe">https&#58;//download.example.com/dsh-desk/bin/win-x64/stable/deepseek-harness-1.0.0-win-x64.exe</a><br>The URL after publication; it may not work before approval. |
| Update YAML | <a href="https&#58;//download.example.com/dsh-desk/feeds/win-x64/stable.yml">https&#58;//download.example.com/dsh-desk/feeds/win-x64/stable.yml</a><br>This publication updates the file; before approval it may not exist or may still name the previous version. |
| Package source | <a href="https&#58;//github.com/owner/repo/actions/runs/20/attempts/3">Package run #20 · attempt 3</a><br>Source: <code>dsh-v1.0.0 @ aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</code><br>Packaging machine: <code>windows-publisher</code> |
| Signing and notarization | EXE signature verified |
| Fixed website installer | <a href="https&#58;//download.deepseek.com/desktop/dsh-latest-windows-x64.exe">https&#58;//download.deepseek.com/desktop/dsh-latest-windows-x64.exe</a><br>Becomes version <code>1.0.0</code>. The existing installer is replaced, without downgrade protection. A later job uploads it and refreshes the cache, and may need a separate approval. |
| Git tag | <code>desktop-v1.0.0</code> |

### After approval

1. Verify the artifacts and publication targets again; stop when they differ from the approved digest.
2. Lock each selected channel separately, upload missing files, and skip existing files with the same content; stop on a content conflict.
3. Update the YAML files above and save a separate publication record for each channel.
4. Create the Git tag above on the packaged commit; when that fails, record that the package is published and its tag is still missing.

<details>
<summary>Technical details and file list</summary>

COS bucket: <code>production-1234567890</code>

Approval digest SHA-256: <code>cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc</code>

2 files. Sizes and SHA-256 values describe the bytes uploaded, including the updated YAML.

| File | Size | SHA-256 |
| --- | --- | --- |
| <a href="https&#58;//download.example.com/dsh-desk/bin/win-x64/stable/deepseek-harness-1.0.0-win-x64.exe">deepseek-harness-1.0.0-win-x64.exe</a> | 15 bytes | <code>e34210a6de4f653edf588301431c3d69a633638cbf587345cc50a7fed9f38f4c</code> |
| <a href="https&#58;//download.example.com/dsh-desk/feeds/win-x64/stable.yml">stable.yml</a> | 15 bytes | <code>8850e6075dda0080c526269a4de29848c32c2a65e3d81f4a64ed8ce53d4b47c1</code> |

</details>

In a public repository, the download paths and the test release ID in this summary are public too. A random prefix does not replace access control.
