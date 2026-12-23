# CUA helper checks for the Windows Desktop automatic update

Update from the same installed A snapshot to B, and compare two cases: the helper has not started, and the helper is running a CUA operation. Each run answers three questions: whether the installer succeeded, whether the automatically restarted Desktop and the helper on disk belong to B, and which helper process served the first CUA request.

| A → B scenario | Experiment status | Installer exit | Desktop / helper on disk after restart | Service path / SHA-256 of the first CUA request |
| --- | --- | --- | --- | --- |
| Helper not started (CUA off in A, turned on after B restarts) | Not run | — | — | — |
| CUA on, never called (A started the helper automatically) | Not run | — | — | — |
| CUA operation in progress | Not run | — | — | — |

The Host process of A must hold a Job handle for the shared service, so that the kernel ends A's shared service as soon as A's Host exits. When A's helper lacks this logic, the shared service stays alive and idle after the Host exits, for 600000 ms by default, and the installer cannot back up the directory during that time; use such an A only for the [failure control](#old-helper-control). The installer neither checks for nor ends the helper.

## Behavior checked against the source

| Step | Implementation and evidence |
| --- | --- |
| Account row at the bottom left | The update button reaches `openUpdatePrompt()` in the main process through `updates.open()` and the `updatesOpen` IPC. Selecting an available version starts the download; restart is confirmed separately once it is ready. Record the two clicks separately. [Button](../../../packages/client/ui-settings-general/src/client/DesktopUpdateIndicator.tsx) · [Update entry](../../../packages/client/ui-settings-general/src/client/desktop-update-source.ts) · [preload](../src/preload-app.ts) · [Main process](../src/main.ts) |
| Installation handoff | The Host checks for active tasks before confirmation, then locks and checks again after it. Installation requires the Host to exit with code 0 within the 10-second graceful-shutdown limit after sending `shutdown-complete`. When preparation finishes, `quitAndInstall(true, true)` requests a silent installation and restart. [Host exit](../src/host-process.ts) · [Update coordinator](../src/update-coordinator.ts) |
| File replacement | NSIS checks for the Desktop executable by full path. A same-path update first extracts B to `<installation directory>.new-*` on the same volume, then moves the existing directory to `.old-*` and promotes B to the final path. Directory operations retry a limited number of times on Windows errors 5, 32, and 33; a failed promotion tries to restore the old directory. The installer neither checks for nor ends helper processes. [Installer](../scripts/installer.nsh) · [Directory replacement and recovery](../scripts/installer-directories.nsh) |
| Helper identity | The bundled x64 helper is at the `$relativeHelper` path in the PowerShell below. The Host computes the SHA-256 of the actual executable and starts the `--serve` connector with that digest as `--runtime-key`; on native Windows it also passes its own PID as `--host-pid`. The connector opens or creates a named kill-on-close Job, distinguished by user, session, and digest, and duplicates one handle into the Host process. It then reuses `--shared-server` or starts it through explicit breakaway, outside the connector's child-process Job; the service joins the same named Job when it starts, and it executes CUA requests. Pipes are distinguished by user, Windows session, and digest, and the connector verifies the server PID and the digest of its image file. [Packaged path](../scripts/verify-windows-cua-helper.ts) · [ASAR unpacking](../scripts/windows-asar-unpack.mjs) · [Path resolution](../../../packages/computer-use/cua-windows/src/native-build.ts) · [Service identity](../../../packages/computer-use/cua-windows/native/entry/SharedRuntime.cs) |
| Helper exit | The provider releases the Agent connection and closes the connector's stdin, and when necessary terminates its process scope and waits for it to exit. The shared service belongs to the named Job above, not to the Host's execution Job. The kernel closes the handle held by the Host when the Host exits or is terminated; when the last handle closes, the kernel ends the service and releases its executable's file stream, even when the service is stuck in native cleanup. While the Host is running, a service with no connections exits after its idle countdown; `connectTimeoutMs` defaults to 600000 ms. Observe separately when the Host, the connector, and the service exit. [Connector cleanup](../../../packages/computer-use/cua-windows/src/native-runtime.ts) · [Service lifetime](../../../packages/computer-use/cua-windows/native/entry/NativeServer.cs) · [Job lifetime](../../../packages/computer-use/cua-windows/native/entry/SharedJob.cs) · [Provider configuration](../../../packages/computer-use/cua-windows/src/index.ts) |

## Prepare a restorable installation of A

1. Use an unlocked, restorable Windows x64 VM, a dedicated account, or a development machine approved for testing. When you reuse an account that already has Desktop, exit the application first, and save a restorable copy of the installation directory, the HKCU installation and protocol registrations, shortcuts, Electron userData, DSH_HOME, and the update cache. Record the Windows build, session ID, actual paths, and update channel. Restore and verify the original version after the test. [Installed-upgrade test conventions](README.md#verification-installed)
2. Take two complete Windows x64 NSIS packages with valid signatures, the same application identity, test publisher, and channel, and Desktop version B > A. In a clean reference installation of each, record the Desktop version, build ID, installer SHA-256, and SHA-256 of the installed helper. Call the helper digests of A and B HA and HB. HA ≠ HB is required. To construct a sample, change the assembly version resource of the helper before B is signed, package it through the normal process, and compute the digest from the bytes finally shipped in the package. [Windows packaging](../packaging/README.md) · [Signing requirements](../windows-signing/README.md)
3. Prepare a feed private to the guest, such as a static server bound to `127.0.0.1` in the guest. Serve A first, then switch to B. Provide the metadata and real B installer for the actual channel, and verify the file size, SHA-512, and publisher check; keep the HTTP request log. If you edit `resources\app-update.yml` of the test A, do so and record the change before the first update check. Both groups use the ordinary update flow.
4. In A, turn on the built-in Computer Use and leave `helperPath` unset. Prepare a test window with ordinary privileges and recognizable text, create a marker Session, and record one setting. Shut the guest down completely, then save the A snapshot. On a development machine, exit A, save the test data and cache, and before each run reinstall A and restore this baseline. If a helper already appears when the workspace starts, record a natural-idle group, and list the zero-process control with CUA off in A separately.

## Start capturing before you open A

Use a new evidence directory outside the installation directory for each group. In the guest, start a separate Process Monitor capture with process and file-system events enabled and a backing file on disk. Keep the complete PML first, and filter by PID, path, and time afterward. Capturing only the Desktop process tree misses the shared service, which starts through explicit breakaway. Record the tool's time zone and align all events in UTC.

In PowerShell in the guest, set `$desktopExe` to the absolute path of the registered A executable and `$caseDir` to the absolute path of this group's evidence directory. Start A from the same shell, so that every main-process start can write its own [update journal](../src/update-journal.ts). First confirm that the starting hash of the installed helper is HA.

```powershell
$installRoot = Split-Path -Parent $desktopExe
$relativeHelper = 'resources\app.asar.unpacked\dsh\node_modules\@deepseek-ai\dsh-cua-windows\native\bin\win-x64\dsh-cua-windows.exe'
$diskHelper = Join-Path $installRoot $relativeHelper
$env:DSH_DESKTOP_UPDATE_JOURNAL_DIR = Join-Path $caseDir 'journal'
Get-FileHash -Algorithm SHA256 -LiteralPath $diskHelper
Start-Process -FilePath $desktopExe
```

Save the following snapshot at four points: **before the bottom-left click, before the final confirmation, after B starts, and during the first CUA call**. Capture process-creation events continuously and separately. When a PID first appears, save its creation time, path, command-line key, and the hash of the file at that path; when reading the path or hash fails, record why. After the directory is promoted, the same path may name a new file, so do not use the hash on disk at that time as the image digest of an older PID.

```powershell
$observed = [DateTime]::UtcNow.ToString('o')
$helpers = @(Get-CimInstance Win32_Process -Filter "Name='dsh-cua-windows.exe'" -ErrorAction Stop)
[pscustomobject]@{ UTC = $observed; Count = $helpers.Count }
foreach ($helper in $helpers) {
    $helper | Select-Object ProcessId, ParentProcessId, CreationDate, SessionId, ExecutablePath, CommandLine
    if ($helper.ExecutablePath) {
        Get-FileHash -Algorithm SHA256 -LiteralPath $helper.ExecutablePath
    }
}
```

## Run A → B from the bottom left

| Point | Control group | CUA activity group |
| --- | --- | --- |
| A workspace ready | Confirm A and HA. Leave CUA on; until installation is confirmed, do not call it and do not open a page that probes the helper. | Confirm A and HA in the same way. Authorize CUA in the installed Desktop, read the test Notepad, and get the marker text first. Then use one bounded `cua_run_code` program to run `await win.getAccessibilityTree()` repeatedly on the selected window, and keep the tool record. |
| Bottom-left click | Offer the same B to both groups. When the available update appears at the bottom left, save a snapshot that shows zero processes in both helper roles, and record the click time in UTC. | While reading is in progress, the tester clicks the same update item. Immediately before the click, record the two PIDs of A's `--serve` and `--shared-server`, with the path, key, and hash of each. |
| Confirm installation | In the ready state, confirm zero processes again and click **Install and Restart**. Use the continuous process trace to check for a short-lived start between the two snapshots. | Before the final confirmation, check both roles and the tool call again, then select **Stop tasks and update**. Use the call periods in the Session and the read and write events on the matching pipe to confirm that real work was running at both clicks. If reading had finished or was only waiting for authorization, record this run as "timing missed" and repeat it from the A snapshot. |
| Installation handoff | Keep observing until NSIS exits, Desktop restarts automatically, and the first CUA call completes. | Also record when A's last read finished or was interrupted; when A's Host, connector, and shared service each exited; whether the shared service ended after the Host exited and before the directory backup; and which process remained alive across the directory backup, the promotion, or the start of B. Keep the original state; do not stop the helper manually or run the installer again during this time. |

Collect the JSONL journals of both versions by PID, including `download-requested`, the target version and state changes, `install-confirmed`, `quit-requested`, the `version` field recorded by `started`, and `workspace-ready` or failure events. If Explorer starts B, set a user-level journal directory in the interactive test account, broadcast the environment change, and restore it after the test. Keep the feed requests, UI times, and error details. Use Process Create and Process Exit in the PML to align the PID, path, command line, time, and Exit Status of the old Desktop, the Host, both helpers, and the NSIS process and its workers that actually started. You can also start a separate observer before the click that takes a process handle as soon as the target installer from this run's updater cache appears, waits for it to exit, and reads ExitCode. If preparation failed and no installer creation event exists, record "not started"; if the capture missed it, record "unknown".

Collect `directory-failure-*.log` and `extract-failure-*.log` written by this run under `%LOCALAPPDATA%\<updater cache of this package>\installer-logs\`, and `dsh-cua-windows.log` beside the helper when it exists. Place the failed operation, source path, target, system return value, and recovery result on the same timeline. To attribute a failure to the helper, connect the specific file or handle in use to an A service that was alive at that time; installer exit code 2 or one sharing violation alone is not enough.

## Check the restart and the first real CUA call

1. Record the new PID of the automatically started Desktop, its creation time, final image path, executable ProductVersion, the version in the About panel, and the journal version for the new PID. Check for `workspace-ready`, open the marker Session, and verify the setting. When there is no automatic restart within 15 minutes of confirmation, keep the last event, the actual waiting time, and the processes still alive. List diagnosis after a manual start separately.
2. Before you start the first CUA call, run `Get-FileHash` on the installed `$diskHelper` again and compare it with HB. Separately list the copies that this run left in `.old-*` and `.new-*`, with the path and hash of each and any A PID still alive.
3. From the restarted Desktop, make the first real CUA read and require it to return the marker text in Notepad. Keep every helper event from the start of the B process, to cover early probing or reuse. Use the time of this call and the connection, read, and write events of the named pipe that carries the runtime key to find the PID of the `--shared-server` that actually served the request. Record the complete image path, creation time, SHA-256 at start, and key of the connector and the service, and compare each with the final B path and HB. If A and B services coexist, list them separately. On failure, keep the call error and the last step that was connected successfully.
4. If an A service is still present, observe until it exits, or until 60 seconds past the configured idle timeout after its last connection was released; record the actual time and path. If a B service already served the first request, list the old service and leftover directories separately. Export the PML, filtered CSV, journals, screenshots, and Session evidence of both groups, then restore the VM.

## Decide from the evidence

| Verdict | Evidence |
| --- | --- |
| Update failed | The Host explicitly refused the handoff during preparation, or the installer reported an error and B was not installed. Record the first failed step, the exit result, the final directory, and the rollback state. When B is on disk but did not restart automatically or its workspace cannot start, list it separately as "installed, but restart or start failed". |
| Partial update | The new Desktop is confirmed to be B, but the installed helper is missing, is HA, or has another unexpected digest; or HB is on disk but the first request was served from the old path or by an A service. When the path and digest are both from B and CUA itself reports an error, record "B replaced, CUA failed". |
| Complete update | The actual installer exited with 0, Desktop restarted into B automatically with a usable workspace, the installed helper is HB, and the first real read succeeded and is connected to a connector and service whose path, hash, and key all come from B and HB. Report an idle A service or leftover directories separately. |
| Insufficient evidence | HA and HB cannot be distinguished, there was no real CUA work at a key point, the installer exit was missed, the service PID cannot be connected, or the evidence conflicts. Keep the items that are confirmed and mark the rest unknown. |

Compare the two groups only when the control succeeded and the activity group hit both observation points.

<a id="old-helper-control"></a>
## Failure control: A's helper without the Job lifetime

This ran on Windows 11 x64 build 26300, in a temporary installation directory, with the production NSIS directory-replacement code and two real helpers with different hashes, where A's helper lacked the Job lifetime. The activity group first used A to read the marker text in the test window, closed the Agent connection and the connector, and then confirmed that the shared service was still alive. Backing up the directory returned Windows error 5 ten times in a row, the installer exited with code 2, and A remained on disk. In the control group, where the helper had not started, backup and promotion succeeded. In this experiment the test program started the connector.
