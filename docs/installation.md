# Install the Windows portable build

Use 64-bit Windows, a writable local folder and the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). The ZIP includes Node.js, the point processing engine and PotreeConverter. The Gaussian editor also requires WebGPU support.

1. Download the Windows ZIP and matching `.zip.sha256` from [Releases](https://github.com/yeyan00/SceneLoom-studio/releases/latest). GitHub's **Source code** archives are for building the application.
2. Open PowerShell in the download folder. Compare the hash printed by the first command to the first field of the second command, ignoring letter case:

   ```powershell
   Get-FileHash .\SceneLoom-Studio-0.1.4-win-x64.zip -Algorithm SHA256
   Get-Content .\SceneLoom-Studio-0.1.4-win-x64.zip.sha256
   ```

3. If the hashes match, extract all files into a new folder. Run `SceneLoom.exe` with its companion folders in place.
4. Select a language and [open a dataset](getting-started.md).

## Troubleshooting and updates

- If the local service fails to start, check that `runtime/node.exe` and `app/server/index.mjs` were extracted, then inspect `data/logs/backend.stderr.log`. Fix the issue and choose **Retry**.
- For read-only source drives, set a writable data directory in Settings before converting LAS/LAZ.
- To update, save each project, close the app and back up project folders, external datasets and the app's `data` directory. Extract the new release into a fresh folder and reopen your projects. Recent items alone are not backups.
- v0.1.4 keeps the previous project database format. Versions before v0.1.3 ignore the class exclusions attached to pending selections. Before switching back, apply or discard the selection and save. If undo restores a selection in the older app, discard it and select again before editing.
