import { spawnSync } from "node:child_process";
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { auditNativeDependencies } from './audit-native-deps.mjs';
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prepareConverter } from './prepare-converter.mjs';
import { buildEngine } from './build-engine.mjs';
import { readBranding } from './branding.mjs';
const branding = await readBranding();
const root = fileURLToPath(new URL("../", import.meta.url));
if (process.platform !== "win32" || process.arch !== "x64")
  throw new Error("This portable target currently requires Windows x64");
const env = { ...process.env };
const localCargo = path.join(root, "build/toolchains/cargo"),
  localRustup = path.join(root, "build/toolchains/rustup");
try {
  await fs.access(path.join(localCargo, "bin/cargo.exe"));
  env.CARGO_HOME = localCargo;
  env.RUSTUP_HOME = localRustup;
  env.PATH = path.join(localCargo, "bin") + path.delimiter + env.PATH;
} catch {}
// Rust panic locations can otherwise include the full checkout and Cargo home.
const remapRoots = new Map([
  [path.resolve(root), '/sceneloom'],
  [env.CARGO_HOME || path.join(env.USERPROFILE, '.cargo'), '/cargo'],
  [env.RUSTUP_HOME || path.join(env.USERPROFILE, '.rustup'), '/rustup'],
]);
const flags = env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ?? (env.RUSTFLAGS || '').split(/\s+/).filter(Boolean);
for (const [from, to] of remapRoots) flags.push(`--remap-path-prefix=${from}=${to}`);
env.CARGO_ENCODED_RUSTFLAGS = flags.join('\x1f');
env.CARGO_BUILD_TARGET = 'x86_64-pc-windows-msvc';
function run(file, args, options = {}) {
  const r = spawnSync(file, args, {
    cwd: root,
    env,
    stdio: "inherit",
    windowsHide: true,
    ...options,
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${file} failed: ${r.status}`);
}
const version = JSON.parse(
  await fs.readFile(path.join(root, "package.json"), "utf8"),
).version;
const portableName = `${branding.packagePrefix}-${version}-win-x64`;
const output = path.join(
  root,
  "release",
  portableName,
);
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const running = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command',
  `$portableRoot = '${output.replaceAll("'", "''")}\\'; Get-CimInstance Win32_Process | Where-Object { ($_.ExecutablePath -and $_.ExecutablePath.StartsWith($portableRoot, [StringComparison]::OrdinalIgnoreCase)) -or ($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -and $_.CommandLine.Contains($portableRoot)) } | Select-Object ProcessId, Name | ConvertTo-Json -Compress`,
], { encoding: 'utf8', windowsHide: true });
if (running.error || running.status !== 0) throw new Error('Cannot verify whether the portable application is running');
if (running.stdout.trim()) throw new Error(`Portable application or its backend is running. Close it before rebuilding: ${running.stdout.trim()}`);
if (process.argv.includes('--check')) {
  console.log(`Portable output available: ${output}`);
  process.exit(0);
}
run(process.execPath, ['scripts/check-i18n.mjs']);
if (!process.env.POTREE_CONVERTER) await prepareConverter();
const engineBuild = await buildEngine();
const algorithms = path.join(engineBuild.runtime, 'algorithms');
await fs.access(path.join(algorithms, 'pointcloud.convert/bin/PotreeConverter.exe'));
for (const id of await fs.readdir(algorithms)) await auditNativeDependencies(path.join(algorithms, id, 'bin'));
run(process.execPath, ["node_modules/vite/bin/vite.js", "build"]);
await fs.mkdir(output, { recursive: true });
const app = path.join(output, "app");
if (path.relative(output, path.resolve(app)) !== "app")
  throw new Error("Invalid app staging path");
await fs.rm(app, { recursive: true, force: true });
for (const directory of ["server", "shared", "dist"])
  await fs.cp(path.join(root, directory), path.join(app, directory), {
    recursive: true,
  });
for (const name of ['runtime', 'licenses']) await fs.rm(path.join(output, name), { recursive: true, force: true });
await fs.mkdir(path.join(output, "runtime"), { recursive: true });
await fs.writeFile(
  path.join(app, "package.json"),
  JSON.stringify({ type: "module", private: true }),
);
await fs.copyFile(process.execPath, path.join(output, "runtime/node.exe"));
const nodeLicense = path.join(path.dirname(process.execPath), "LICENSE");
try {
  await fs.copyFile(nodeLicense, path.join(output, "runtime/NODE-LICENSE.txt"));
} catch {
  throw new Error("Node.js LICENSE not found next to node.exe");
}
await fs.cp(path.join(root, "public/licenses"), path.join(output, "licenses"), {
  recursive: true,
});
for (const directory of ["engine", "algorithms"]) {
  await fs.rm(path.join(output, directory), { recursive: true, force: true });
  await fs.cp(path.join(engineBuild.runtime, directory), path.join(output, directory), { recursive: true });
}
await fs.copyFile(path.join(output, 'engine/CSF-APACHE-2.0.txt'), path.join(output, 'licenses/CSF-APACHE-2.0.txt'));
await fs.copyFile(path.join(root, 'third_party/POTREE-LICENSE.txt'), path.join(output, 'licenses/POTREE-LICENSE.txt'));
const notices = [];
const packages = JSON.parse(await fs.readFile(path.join(root, 'package-lock.json'), 'utf8')).packages;
for (const [relative, pkg] of Object.entries(packages)) {
  if (!relative || pkg.dev || pkg.optional) continue;
  const folder = path.join(root, relative);
  const name = relative.split('node_modules/').at(-1);
  const files = (await fs.readdir(folder)).filter(f => /^(licen[cs]e|notice|copying)(?:$|[.-])/i.test(f));
  notices.push(`${name} ${pkg.version} (${pkg.license})\nhttps://www.npmjs.com/package/${name}/v/${pkg.version}`);
  for (const file of files) notices.push(await fs.readFile(path.join(folder, file), 'utf8'));
}
await fs.writeFile(path.join(output, 'licenses/JAVASCRIPT-NOTICES.txt'), notices.join('\n\n'));
await fs.mkdir(path.join(output, "tools/plugins"), { recursive: true });
run(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', 'build', '--no-bundle', '--target', env.CARGO_BUILD_TARGET, '--config', JSON.stringify({ productName: branding.title })]);
await fs.copyFile(path.join(root, 'src-tauri/target', env.CARGO_BUILD_TARGET, 'release/sceneloom-studio.exe'), path.join(output, branding.executable));
await fs.writeFile(path.join(output, 'README.txt'),
  (await fs.readFile(path.join(root, 'docs/portable.txt'), 'utf8'))
    .replaceAll('SceneLoom Studio', branding.title).replaceAll('SceneLoom.exe', branding.executable));
await fs.writeFile(
  path.join(output, "build-info.json"),
  JSON.stringify(
    {
      version,
      branding,
      target: "windows-x64",
      shell: "tauri",
      node: process.version,
      built: new Date().toISOString(),
    },
    null,
    2,
  ),
);
console.log(`Portable folder: ${output}`);
if (process.argv.includes('--zip')) {
  // Create an archive from program files only, never from persistent user data.
  const zip = output + ".zip";
  const items = [
    branding.executable,
    "app",
    "runtime",
    "licenses",
    "engine",
    "algorithms",
    "README.txt",
    "build-info.json",
  ];
  const tar = path.join(process.env.SystemRoot, 'System32/tar.exe');
  run(tar, ['-a', '-cf', zip, '-C', output, '--', ...items]);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(zip)) hash.update(chunk);
  await fs.writeFile(zip + '.sha256', `${hash.digest('hex')}  ${path.basename(zip)}\n`);
  console.log(`Portable archive: ${zip}`);
}
