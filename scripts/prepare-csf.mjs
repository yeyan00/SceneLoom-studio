// Materialize the pinned, unmodified Apache-2.0 upstream snapshot in build/.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
export const csfCommit = 'd5952dade8011136a40544d78d970c8c959a10ba';
export async function prepareCsf(root) {
  const directory = path.join(root, 'build/upstream-csf', csfCommit);
  const names = ['Cloth.cpp', 'Cloth.h', 'Particle.cpp', 'Particle.h', 'Vec3.h', 'Rasterization.cpp', 'Rasterization.h', 'c2cdist.cpp', 'c2cdist.h', 'point_cloud.h'];
  const provenance = { repository: 'https://github.com/jianboqi/CSF', commit: csfCommit, files: {} };
  await fs.mkdir(directory, { recursive: true });
  for (const name of [...names.map(n => 'src/' + n), 'LICENSE.txt']) {
    const target = path.join(directory, name); let bytes;
    try { bytes = await fs.readFile(target); } catch {
      const response = await fetch(`https://raw.githubusercontent.com/jianboqi/CSF/${csfCommit}/${name}`, { signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw new Error(`Cannot download Apache CSF ${name}: ${response.status}`);
      bytes = Buffer.from(await response.arrayBuffer());
      const text = bytes.toString('utf8');
      if (!text.includes(name === 'LICENSE.txt' ? 'Apache License' : 'Licensed under the Apache License, Version 2.0')) throw new Error(`Unexpected CSF license: ${name}`);
      await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, bytes);
    }
    provenance.files[name] = createHash('sha256').update(bytes).digest('hex');
  }
  // Compare against checked-in hashes on subsequent builds.
  const manifest = path.join(root, 'engine/csf-upstream.json');
  const expected = JSON.parse(await fs.readFile(manifest, 'utf8'));
  if (JSON.stringify(expected) !== JSON.stringify(provenance)) throw new Error('Apache CSF snapshot hash mismatch');
  return { directory, provenance };
}
