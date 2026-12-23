
## Confirm before publication

Check the following information, then click **Review deployments**, select <code>desktop-production</code>, and click **Approve and deploy**. Click **Reject** when anything is wrong.

| Item | Publication |
| --- | --- |
| Environment | <code>production</code> |
| Version | <code>1.0.0</code> |
| Channel marker inside the package | <code>stable</code> |
| Target channels | <code>stable</code>, <code>develop</code>, <code>nightly</code> |
| Rollout percentage (stable) | 20% |
| Rollout percentage (develop) | 20% |
| Rollout percentage (nightly) | 20% |
| Platform | <code>mac-arm64</code> |
| Download URL preview | <a href="https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/stable/deepseek-harness-1.0.0-mac-arm64.dmg">https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/stable/deepseek-harness-1.0.0-mac-arm64.dmg</a><br><a href="https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/develop/deepseek-harness-1.0.0-mac-arm64.dmg">https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/develop/deepseek-harness-1.0.0-mac-arm64.dmg</a><br><a href="https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/deepseek-harness-1.0.0-mac-arm64.dmg">https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/deepseek-harness-1.0.0-mac-arm64.dmg</a><br>The URL after publication; it may not work before approval. |
| Update YAML | <a href="https&#58;//download.deepseek.com/dsh-desk/feeds/mac-arm64/stable-mac.yml">https&#58;//download.deepseek.com/dsh-desk/feeds/mac-arm64/stable-mac.yml</a><br><a href="https&#58;//download.deepseek.com/dsh-desk/feeds/mac-arm64/develop-mac.yml">https&#58;//download.deepseek.com/dsh-desk/feeds/mac-arm64/develop-mac.yml</a><br><a href="https&#58;//download.deepseek.com/dsh-desk/feeds/mac-arm64/nightly-mac.yml">https&#58;//download.deepseek.com/dsh-desk/feeds/mac-arm64/nightly-mac.yml</a><br>This publication updates the file; before approval it may not exist or may still name the previous version. |
| Package source | <a href="https&#58;//github.com/owner/repo/actions/runs/11/attempts/1">Package run #11 · attempt 1</a><br>Source: <code>main @ bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb</code><br>Packaging machine: <code>fixture-runner</code> |
| Signing and notarization | DMG verified<br>application inside the ZIP verified |
| Fixed website installer | <a href="https&#58;//download.deepseek.com/desktop/dsh-latest-macos-arm64.dmg">https&#58;//download.deepseek.com/desktop/dsh-latest-macos-arm64.dmg</a><br>Becomes version <code>1.0.0</code>. The existing installer is replaced, without downgrade protection. A later job uploads it and refreshes the cache, and may need a separate approval. |
| Git tag | <code>desktop-v1.0.0</code> |

### After approval

1. Verify the artifacts and publication targets again; stop when they differ from the approved digest.
2. Lock each selected channel separately, upload missing files, and skip existing files with the same content; stop on a content conflict.
3. Update the YAML files above and save a separate publication record for each channel.
4. Create the Git tag above on the packaged commit; when that fails, record that the package is published and its tag is still missing.

<details>
<summary>Technical details and file list</summary>

COS bucket: <code>prod-1250000000</code>

Approval digest SHA-256: <code>cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc</code>

12 files. Sizes and SHA-256 values describe the bytes uploaded, including the updated YAML.

| File | Size | SHA-256 |
| --- | --- | --- |
| <a href="https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/stable/deepseek-harness-1.0.0-mac-arm64.dmg">deepseek-harness-1.0.0-mac-arm64.dmg</a> | 11 bytes | <code>eac5da462cb16554774d722fa4093739ffc9ade2f4c6e8ee54041e71908f1408</code> |
| <a href="https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/stable/deepseek-harness-1.0.0-mac-arm64.zip">deepseek-harness-1.0.0-mac-arm64.zip</a> | 17 bytes | <code>2a0b19afdfe6ba2d01a822bf194bf3a6e59fb0cf1dd907141a6f081a735bfd88</code> |
| <a href="https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/stable/deepseek-harness-1.0.0-mac-arm64.zip.blockmap">deepseek-harness-1.0.0-mac-arm64.zip.blockmap</a> | 16 bytes | <code>4fd6c7d73e713d7f54f173dfc845d046d267f9e62c80a92670b0696131bfb74a</code> |
| <a href="https&#58;//download.deepseek.com/dsh-desk/feeds/mac-arm64/stable-mac.yml">stable-mac.yml</a> | 282 bytes | <code>bb448c67a6e5c9840045500f0a551bf6394497c7e924c31f0debb789e8b5dcd2</code> |
| <a href="https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/develop/deepseek-harness-1.0.0-mac-arm64.dmg">deepseek-harness-1.0.0-mac-arm64.dmg</a> | 11 bytes | <code>eac5da462cb16554774d722fa4093739ffc9ade2f4c6e8ee54041e71908f1408</code> |
| <a href="https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/develop/deepseek-harness-1.0.0-mac-arm64.zip">deepseek-harness-1.0.0-mac-arm64.zip</a> | 17 bytes | <code>2a0b19afdfe6ba2d01a822bf194bf3a6e59fb0cf1dd907141a6f081a735bfd88</code> |
| <a href="https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/develop/deepseek-harness-1.0.0-mac-arm64.zip.blockmap">deepseek-harness-1.0.0-mac-arm64.zip.blockmap</a> | 16 bytes | <code>4fd6c7d73e713d7f54f173dfc845d046d267f9e62c80a92670b0696131bfb74a</code> |
| <a href="https&#58;//download.deepseek.com/dsh-desk/feeds/mac-arm64/develop-mac.yml">develop-mac.yml</a> | 283 bytes | <code>29314cc9813a543395bee880970432059e71e35e5a4d4ff1eb3f558063d6a378</code> |
| <a href="https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/deepseek-harness-1.0.0-mac-arm64.dmg">deepseek-harness-1.0.0-mac-arm64.dmg</a> | 11 bytes | <code>eac5da462cb16554774d722fa4093739ffc9ade2f4c6e8ee54041e71908f1408</code> |
| <a href="https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/deepseek-harness-1.0.0-mac-arm64.zip">deepseek-harness-1.0.0-mac-arm64.zip</a> | 17 bytes | <code>2a0b19afdfe6ba2d01a822bf194bf3a6e59fb0cf1dd907141a6f081a735bfd88</code> |
| <a href="https&#58;//download.deepseek.com/dsh-desk/bin/mac-arm64/deepseek-harness-1.0.0-mac-arm64.zip.blockmap">deepseek-harness-1.0.0-mac-arm64.zip.blockmap</a> | 16 bytes | <code>4fd6c7d73e713d7f54f173dfc845d046d267f9e62c80a92670b0696131bfb74a</code> |
| <a href="https&#58;//download.deepseek.com/dsh-desk/feeds/mac-arm64/nightly-mac.yml">nightly-mac.yml</a> | 275 bytes | <code>f4128d0bac098b054851a4e75df7a790243aaa45005f2c1fc32306750a7e2ed1</code> |

</details>

In a public repository, the download paths and the test release ID in this summary are public too. A random prefix does not replace access control.
