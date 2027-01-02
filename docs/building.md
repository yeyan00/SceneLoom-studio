# Building from source

Use PowerShell at the repository root. The portable build targets Windows x64. Install Git, Node.js 24 x64 with npm, Visual Studio with Desktop development with C++, CMake 3.24 or later, a Windows SDK, stable Rust for `x86_64-pc-windows-msvc` and WebView2. Use an up-to-date MSVC toolset with C++23 support for PotreeConverter. The Node installation must include `LICENSE` beside `node.exe`.

## Prepare the application

1. Run `npm.cmd ci` to install the locked JavaScript dependencies.
2. [Build PotreeConverter](potree-converter-build.md) for LAS/LAZ import and portable packaging. Existing uncompressed Potree data can be opened without the converter.
3. Run `npm.cmd run build:engine`. The first build downloads the pinned CSF, LASzip, JSON and libtiff sources. Allow access to GitHub and OSGeo. Set `CMAKE` to the path of `cmake.exe` if automatic discovery fails.
4. Run `npm.cmd run dev` and open the local address printed by the server. Use absolute local paths in the browser. For a production frontend, run `npm.cmd run build` followed by `npm.cmd run preview`.

## Verification

Stop the development server before packaging. After building the engine and frontend:

```powershell
npm.cmd run test:i18n
npm.cmd test
npm.cmd run test:converter
npm.cmd run test:e2e
```

`npm.cmd test` runs unit and integration tests. Browser checks require Chrome and the Playwright CLI (`npm.cmd install -g @playwright/cli`). If the runner cannot locate it, set `PLAYWRIGHT_CLI_JS` to the absolute path of `playwright-cli.js`. The default checks generate fixtures locally. The Gaussian checks need working WebGPU. Run `node scripts/capture-readme.mjs --en` after a frontend build to refresh the English screenshots.

## Windows ZIP

```powershell
npm.cmd run build:portable -- --zip
node tests/desktop/build-preflight-check.mjs
node tests/desktop/startup-check.mjs
node tests/desktop/drop-open-check.mjs
npm.cmd run test:desktop:close
npm.cmd run test:desktop:undo-close
npm.cmd run test:desktop:recovery
node tests/desktop/portable-check.mjs --zip
```

The build stages a folder, ZIP and SHA-256 file under `release/`. Omit `--zip` to build just the folder. Close any running copy from that folder before rebuilding. The desktop test extracts the archive to a separate location, launches WebView2 and exercises the bundled service, converter and processing tools. Test reports go to `test-results/`.

## Local service clients

Starting with v0.1.4, keep the `dataset.editToken` returned by `/api/open` with the snapshot you opened. Send it as `baseToken` on POST requests to `/api/datasets/:id/save`, `/session` and `/discard`. Serialize writes per dataset and use the `editToken` from each successful response for the next write. HTTP 409 with `code: "EDIT_CONFLICT"` means a missing or stale token. Preserve the local edits for review before reopening. Automatically retrying with a freshly fetched token can overwrite another window's work.
