import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auditNativeDependencies, peImports } from '../../scripts/audit-native-deps.mjs';

function pe(imports, delayed = []) {
  const b = Buffer.alloc(4096); b.write('MZ'); b.writeUInt32LE(128, 0x3c); b.write('PE\0\0', 128);
  b.writeUInt16LE(1, 134); b.writeUInt16LE(240, 148); b.writeUInt16LE(0x20b, 152);
  const section = 392; b.writeUInt32LE(3584, section + 8); b.writeUInt32LE(4096, section + 12); b.writeUInt32LE(3584, section + 16); b.writeUInt32LE(512, section + 20);
  let names = 2048;
  for (const [index, offset, stride, list] of [[1, 512, 20, imports], [13, 1024, 32, delayed]]) {
    if (!list.length) continue;
    b.writeUInt32LE(offset - 512 + 4096, 152 + 112 + index * 8);
    for (let i = 0; i < list.length; i++) {
      const row = offset + i * stride; if (index === 13) b.writeUInt32LE(1, row);
      b.writeUInt32LE(names - 512 + 4096, row + (index === 1 ? 12 : 4)); b.write(list[i] + '\0', names); names += list[i].length + 1;
    }
  }
  return b;
}
test('PE audit covers imports and delay imports and does not exempt VC runtime DLLs', async () => {
  assert.deepEqual(peImports(pe(['KERNEL32.dll'], ['VCRUNTIME140.dll'])), ['KERNEL32.dll', 'VCRUNTIME140.dll']);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sceneloom-deps-'));
  try {
    await fs.writeFile(path.join(root, 'app.exe'), pe(['KERNEL32.dll'], ['VCRUNTIME140.dll']));
    await assert.rejects(auditNativeDependencies(root), /Missing packaged DLL: app.exe -> VCRUNTIME140.dll/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('PE audit copies and recursively validates explicit package dependencies, failing on missing transitive DLL', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sceneloom-deps-'));
  const bin = path.join(root, 'bin'), source = path.join(root, 'source');
  try {
    await fs.mkdir(bin); await fs.mkdir(source);
    await fs.writeFile(path.join(bin, 'app.exe'), pe(['CUSTOM.dll']));
    await fs.writeFile(path.join(source, 'custom.dll'), pe(['missing.dll']));
    await assert.rejects(auditNativeDependencies(bin, { sources: [source], copy: true }), /custom.dll -> missing.dll/i);
    await fs.writeFile(path.join(source, 'missing.dll'), pe(['KERNEL32.dll']));
    const report = await auditNativeDependencies(bin, { sources: [source], copy: true });
    assert.equal(report.checked.length, 3);
    assert.deepEqual(report.copied, ['missing.dll']);
    await assert.rejects(Promise.resolve().then(() => peImports(pe(['../outside.dll']))), /Invalid PE DLL name/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
