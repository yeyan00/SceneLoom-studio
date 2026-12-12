import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareCsf } from './prepare-csf.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
function run(command, args) {
  const r = spawnSync(command, args, { cwd: root, stdio: 'inherit', windowsHide: true });
  if (r.error || r.status !== 0) throw new Error(r.error?.message || `${command} exited ${r.status}`);
}
export async function buildEngine() {
  const csf = await prepareCsf(root);
  let cmake = process.env.CMAKE || 'cmake';
  if (process.platform === 'win32' && !process.env.CMAKE) {
    const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft Visual Studio/Installer/vswhere.exe');
    const r = spawnSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], { encoding: 'utf8', windowsHide: true });
    if (r.status === 0 && r.stdout.trim()) cmake = path.join(r.stdout.trim(), 'Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe');
    else {
      const vsroot = path.join(process.env.ProgramFiles || 'C:/Program Files', 'Microsoft Visual Studio');
      for (const version of (await fs.readdir(vsroot).catch(() => [])).sort().reverse()) {
        for (const edition of await fs.readdir(path.join(vsroot, version)).catch(() => [])) {
          const candidate = path.join(vsroot, version, edition, 'Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe');
          if (await fs.access(candidate).then(() => true, () => false)) { cmake = candidate; break; }
        }
        if (cmake !== 'cmake') break;
      }
    }
  }
  const build = path.join(root, 'build/engine');
  run(cmake, ['-S', 'engine', '-B', build, '-DCMAKE_BUILD_TYPE=Release',
    `-DCSF_SOURCE_DIR=${csf.directory}`,
    ...(process.platform === 'win32' ? ['-A', process.arch === 'arm64' ? 'ARM64' : 'x64'] : [])]);
  run(cmake, ['--build', build, '--config', 'Release', '--parallel', '8']);
  const runtime = path.join(root, 'build/engine-runtime');
  // Rebuild the generated packages so removed algorithms cannot be shipped.
  for (const name of ['engine', 'algorithms']) await fs.rm(path.join(runtime, name), { recursive: true, force: true });
  const suffix = process.platform === 'win32' ? '.exe' : '';
  async function find(directory, name) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.name === '_deps') continue;
      const file = path.join(directory, entry.name);
      if (entry.isFile() && entry.name === name) return file;
      if (entry.isDirectory()) { const result = await find(file, name); if (result) return result; }
    }
  }
  const binaries = {};
  for (const name of ['SceneLoom-Engine', 'SceneLoom-PointCloud', 'SceneLoom-Raster']) {
    binaries[name] = await find(build, name + suffix);
    if (!binaries[name]) throw new Error(`Missing built binary: ${name}`);
  }
  await fs.mkdir(path.join(runtime, 'engine'), { recursive: true });
  await fs.copyFile(binaries['SceneLoom-Engine'], path.join(runtime, 'engine', 'SceneLoom-Engine' + suffix));
  await fs.copyFile(path.join(build, '_deps/json-src/LICENSE.MIT'), path.join(runtime, 'engine/JSON-LICENSE.txt'));
  await fs.copyFile(path.join(csf.directory, 'LICENSE.txt'), path.join(runtime, 'engine/CSF-APACHE-2.0.txt'));
  if (process.platform === 'win32') {
    const { auditNativeDependencies } = await import('./audit-native-deps.mjs');
    await auditNativeDependencies(path.join(runtime, 'engine'));
  }
  const deps = [];
  async function libraries(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await libraries(file);
      else if (/laszip.*\.(dll|dylib|so(?:\..*)?)$/i.test(entry.name)) deps.push(file);
    }
  }
  await libraries(path.join(build, '_deps/laszip-build'));
  for (const id of ['pointcloud.export', 'pointcloud.convert', 'pointcloud.csf', 'pointcloud.denoise', 'pointcloud.statistics', 'pointcloud.raster']) {
    const directory = path.join(runtime, 'algorithms', id);
    await fs.mkdir(path.join(directory, 'bin'), { recursive: true });
    await fs.copyFile(path.join(root, 'engine/packages', id + '.json'), path.join(directory, 'algorithm.json'));
    if (id === 'pointcloud.convert') {
      const converter = process.env.POTREE_CONVERTER || path.join(root, 'tools/PotreeConverter_2.1.5_x64_windows/PotreeConverter.exe');
      try { await fs.access(converter); } catch { continue; }
      const { prepareConverter } = await import('./prepare-converter.mjs');
      if (!process.env.POTREE_CONVERTER) await prepareConverter();
      await fs.copyFile(converter, path.join(directory, 'bin/PotreeConverter.exe'));
      for (const entry of await fs.readdir(path.dirname(converter), { withFileTypes: true })) {
        if (/\.dll$/i.test(entry.name) || entry.name === 'licenses')
          await fs.cp(path.join(path.dirname(converter), entry.name), path.join(directory, 'bin', entry.name), { recursive: true });
      }
    } else {
      const binary=id==='pointcloud.raster'?'SceneLoom-Raster':'SceneLoom-PointCloud';
      await fs.copyFile(binaries[binary], path.join(directory, 'bin', binary + suffix));
      for (const lib of deps) await fs.copyFile(lib, path.join(directory, 'bin', path.basename(lib)));
      await fs.mkdir(path.join(directory, 'licenses'), { recursive: true });
      for (const [source, name] of [['_deps/laszip-src/COPYING', 'LASZIP-COPYING.txt'], ['_deps/json-src/LICENSE.MIT', 'JSON-LICENSE.txt']])
        await fs.copyFile(path.join(build, source), path.join(directory, 'licenses', name));
      await fs.copyFile(path.join(root, 'public/licenses/CSF-NOTICE.txt'), path.join(directory, 'licenses/CSF-NOTICE.txt'));
      await fs.copyFile(path.join(csf.directory, 'LICENSE.txt'), path.join(directory, 'licenses/CSF-APACHE-2.0.txt'));
      if(id==='pointcloud.raster')await fs.copyFile(path.join(build,'_deps/tiff-src/LICENSE.md'),path.join(directory,'licenses/LIBTIFF-LICENSE.md'));
    }
  }
  console.log(`Engine runtime: ${runtime}`);
  return { runtime };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildEngine();
