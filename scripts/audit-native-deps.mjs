// Read PE import and delay-import tables without requiring dumpbin on deployment.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const system = new Set(('kernel32 ntdll advapi32 user32 shell32 psapi ole32 oleaut32 comdlg32 comctl32 ws2_32 bcrypt crypt32 secur32 version shlwapi winmm dbghelp setupapi wintrust rpcrt4 gdi32 powrprof imm32 msvcrt ucrtbase cfgmgr32 normaliz dnsapi iphlpapi winhttp wtsapi32 netapi32 userenv hid dwmapi dwrite d3d11 dxgi dxcore opengl32 glu32').split(' ').map(n => n + '.dll'));
export function peImports(buffer) {
  if (buffer.toString('ascii', 0, 2) !== 'MZ') throw new Error('Expected Windows PE executable');
  const pe = buffer.readUInt32LE(0x3c);
  if (buffer.toString('ascii', pe, pe + 4) !== 'PE\0\0') throw new Error('Invalid PE signature');
  const sections = buffer.readUInt16LE(pe + 6), optionalSize = buffer.readUInt16LE(pe + 20), optional = pe + 24;
  const magic = buffer.readUInt16LE(optional), directories = optional + (magic === 0x20b ? 112 : magic === 0x10b ? 96 : 0);
  if (directories === optional) throw new Error('Unsupported PE optional header');
  function offset(rva) {
    for (let i = 0; i < sections; i++) {
      const s = optional + optionalSize + i * 40, size = Math.max(buffer.readUInt32LE(s + 8), buffer.readUInt32LE(s + 16)), start = buffer.readUInt32LE(s + 12);
      if (rva >= start && rva < start + size) return buffer.readUInt32LE(s + 20) + rva - start;
    }
    throw new Error('PE import RVA outside sections');
  }
  const names = new Set();
  for (const [index, stride, nameOffset] of [[1, 20, 12], [13, 32, 4]]) {
    const rva = buffer.readUInt32LE(directories + index * 8);
    if (!rva) continue;
    let at = offset(rva);
    for (let i = 0; i < 10000; i++, at += stride) {
      if (buffer.subarray(at, at + stride).every(x => x === 0)) break;
      if (index === 13 && !(buffer.readUInt32LE(at) & 1)) throw new Error('Legacy VA delay imports unsupported');
      const start = offset(buffer.readUInt32LE(at + nameOffset)), end = buffer.indexOf(0, start);
      if (end < start || end - start > 256) throw new Error('Invalid PE DLL name');
      const name = buffer.toString('ascii', start, end);
      if (path.basename(name) !== name || !/^[\w.+-]+\.dll$/i.test(name)) throw new Error('Invalid PE DLL name');
      names.add(name);
    }
  }
  return [...names];
}
export async function auditNativeDependencies(directory, { sources = [], copy = false } = {}) {
  const queue = (await fs.readdir(directory)).filter(n => /\.(exe|dll)$/i.test(n));
  const checked = new Set(), imports = [], copied = [];
  async function find(base, name) {
    const entries = await fs.readdir(base).catch(() => []);
    const found = entries.find(e => e.toLowerCase() === name.toLowerCase());
    return found ? path.join(base, found) : null;
  }
  while (queue.length) {
    const file = queue.shift(); if (checked.has(file.toLowerCase())) continue;
    checked.add(file.toLowerCase());
    for (const dependency of peImports(await fs.readFile(path.join(directory, file)))) {
      const os = system.has(dependency.toLowerCase()) || /^(api|ext)-ms-win-/i.test(dependency);
      imports.push({ file, dependency, providedBy: os ? 'Windows' : 'package' });
      if (os) continue;
      let local = await find(directory, dependency);
      if (!local && copy) {
        for (const source of sources) {
          const from = await find(source, dependency);
          if (from) { local = path.join(directory, dependency); await fs.copyFile(from, local); copied.push(dependency); break; }
        }
      }
      if (!local) throw new Error(`Missing packaged DLL: ${file} -> ${dependency}`);
      queue.push(path.basename(local));
    }
  }
  const result = { checked: [...checked], imports, copied, dynamicDependencies: [] };
  await fs.writeFile(path.join(directory, 'dependencies.json'), JSON.stringify(result, null, 2));
  return result;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await auditNativeDependencies(path.resolve(process.argv[2]));
  console.log(JSON.stringify(report, null, 2));
}
