import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { projectRoot, startTestServer } from '../helpers/server.mjs';
import { createPotreeFixture } from '../fixtures/generate.mjs';
import { lasLabelSet } from '../../shared/label-sets.mjs';

const binary = path.join(projectRoot, 'build/engine-runtime/algorithms/pointcloud.csf/bin/SceneLoom-PointCloud' + (process.platform === 'win32' ? '.exe' : ''));
async function run(folder, parameters, suffix, options = {}) {
  const resultFile = path.join(folder, `result-${suffix}.json`), requestFile = path.join(folder, `request-${suffix}.json`);
  const output = path.join(folder, `output-${suffix}`), cancelFile = path.join(folder, `cancel-${suffix}`);
  const request = { protocolVersion: 1, algorithm: 'pointcloud.csf', input: { folder, operations: options.operations || [], categories: options.categories || null, scope: options.scope || null }, parameters, output: { directory: output }, resultFile, cancelFile };
  await fs.writeFile(requestFile, JSON.stringify(request));
  const child = spawn(binary, ['--request', requestFile], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '', cancelling;
  const events = [];
  child.stderr.on('data', b => { stderr += b; });
  let partial = '';
  child.stdout.on('data', b => {
    stdout += b; partial += b;
    const lines = partial.split('\n'); partial = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line); events.push(event);
      if (options.cancel && event.phase === 'tiles' && !cancelling) cancelling = fs.writeFile(cancelFile, 'cancel');
    }
  });
  const timer = setTimeout(() => child.kill(), 60000);
  const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); }).finally(() => clearTimeout(timer));
  await cancelling;
  if (options.failure || options.cancel) {
    assert.notEqual(code, 0, stdout + stderr);
    assert.match(stdout, options.failure || /Task cancelled/);
    await assert.rejects(fs.access(resultFile));
    await assert.rejects(fs.access(path.join(output, 'csf-work')));
    return;
  }
  assert.equal(code, 0, stdout + stderr);
  const result = JSON.parse(await fs.readFile(resultFile, 'utf8'));
  await assert.rejects(fs.access(path.join(output, 'csf-work')));
  const labels = new Map();
  for (const node of result.nodes) {
    const bytes = await fs.readFile(path.join(output, node.labels));
    assert.equal(bytes.length, node.pointCount * 4);
    labels.set(node.nodeKey, Array.from({ length: node.pointCount }, (_, i) => bytes.readUInt32LE(i * 4)));
  }
  return { result, labels, events };
}
async function flatFixture(folder) {
  await createPotreeFixture(folder);
  const bytes = await fs.readFile(path.join(folder, 'octree.bin'));
  for (let i = 0; i < bytes.length / 19; i++) {
    const canopy = i % 2 === 1;
    bytes.writeInt32LE(canopy ? 1000 : 100, i * 19 + 8);
    bytes[i * 19 + 12] = i % 17 === 0 ? 3 : canopy ? 5 : 2;
  }
  await fs.writeFile(path.join(folder, 'octree.bin'), bytes);
  return bytes;
}

test('tiled CSF covers source identities exactly once, agrees on flat terrain, filters and subdivides within budgets', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'sceneloom-csf-tiles-'));
  try {
    const original = await flatFixture(home);
    const parameters = { resolution: 1, threshold: .5, rigidness: 2, smoothSlope: false, metersPerUnit: 1 };
    const whole = await run(home, parameters, 'whole');
    assert.equal(whole.result.processing, 'whole');
    const tiled = await run(home, { ...parameters, processing: 'tiled', tileSize: 16, tileBuffer: 0, maxTilePoints: 15000 }, 'tiles');
    assert.equal(tiled.result.processing, 'tiled'); assert.ok(tiled.result.splitCount > 0);
    assert.ok(tiled.result.tileCount > 16); assert.equal(tiled.result.tileBuffer, 8);
    assert.equal(tiled.result.eligiblePoints, 100000); assert.equal(tiled.result.spoolBytes, 3200000);
    assert.ok(tiled.result.peakTilePoints <= 15000); assert.ok(tiled.result.clothNodes <= 1000000);
    assert.ok(tiled.result.preview.points.length <= 12000);
    assert.deepEqual(tiled.labels, whole.labels);
    assert.equal(tiled.result.groundPoints, 50000); assert.equal(tiled.result.nonGroundPoints, 50000);
    assert.ok(tiled.events.some(e => e.phase === 'tiles' && e.classifiedPoints === 100000));
    // Feet conversion must preserve ownership at exact core edges and internal cuts.
    const metaFile = path.join(home, 'metadata.json'), metadata = JSON.parse(await fs.readFile(metaFile, 'utf8'));
    const feetMeta = { ...metadata, scale: metadata.scale.map(v => v / .3048), boundingBox: { min: metadata.offset, max: metadata.offset.map(v => v + 64 / .3048) } };
    await fs.writeFile(metaFile, JSON.stringify(feetMeta));
    const feet = await run(home, { ...parameters, metersPerUnit: .3048, processing: 'tiled', tileSize: 16, tileBuffer: 8 }, 'feet');
    assert.deepEqual(feet.labels, whole.labels);
    await fs.writeFile(metaFile, JSON.stringify(metadata));
    const matrix = [.01,0,0,0,0,.01,0,0,0,0,.01,0,0,0,0,1];
    const deletion = { type: 'delete', selection: { kind: 'screen', matrix, polygon: [[-.1,-.1],[.15,-.1],[.15,.15],[-.1,.15]] } };
    const scope = { center: [32,32,6], half: [25,25,20], angle: .23 };
    const filteredWhole = await run(home, parameters, 'filter-whole', { categories: [2,5], operations: [deletion], scope });
    const filteredTiles = await run(home, { ...parameters, processing: 'tiled', tileSize: 16, tileBuffer: 8 }, 'filter-tiles', { categories: [2,5], operations: [deletion], scope });
    assert.deepEqual(filteredTiles.labels, filteredWhole.labels);
    assert.ok(filteredTiles.result.eligiblePoints < 100000);
    for (const labels of filteredTiles.labels.values()) assert.ok(labels.includes(0), 'excluded points keep zero labels');
    await run(home, { ...parameters, processing: 'tiled', tileSize: 16, tileBuffer: 100, maxTilePoints: 1000 }, 'dense', { failure: /halo exceeds point budget after subdivision/ });
    await run(home, { ...parameters, processing: 'tiled', tileSize: 16, tileBuffer: 8 }, 'cancel', { cancel: true });
    assert.deepEqual(await fs.readFile(path.join(home, 'octree.bin')), original);
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});

test('buffered CSF agrees with whole-area classification across sloped rolling tile seams and negative bucket coordinates', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'sceneloom-csf-seams-'));
  try {
    await flatFixture(home);
    const bytes = await fs.readFile(path.join(home, 'octree.bin'));
    for (let i = 0; i < bytes.length / 19; i++) {
      if (i % 2) bytes.copy(bytes, i * 19, (i - 1) * 19, (i - 1) * 19 + 8);
      const x = bytes.readInt32LE(i * 19) / 100, y = bytes.readInt32LE(i * 19 + 4) / 100;
      const terrain = 1 + .1 * x + .05 * y + 2 * Math.sin(x / 12) * Math.cos(y / 10);
      bytes.writeInt32LE(Math.round((terrain + (i % 2 ? 9 : 0)) * 100), i * 19 + 8);
    }
    // Scan starts inside the scene so some spool coordinates/grid keys are negative.
    const middle = Buffer.from(bytes.subarray(10000 * 19, 10001 * 19));
    bytes.copy(bytes, 10000 * 19, 0, 19); middle.copy(bytes, 0);
    await fs.writeFile(path.join(home, 'octree.bin'), bytes);
    const parameters = { resolution: 1, threshold: .5, rigidness: 1, smoothSlope: true };
    const whole = await run(home, parameters, 'whole');
    const tiled = await run(home, { ...parameters, processing: 'tiled', tileSize: 16, tileBuffer: 16 }, 'tiles');
    let mismatches = 0, boundaryMismatches = 0, boundaryPoints = 0, correct = 0;
    const originX = bytes.readInt32LE(0) / 100, originY = bytes.readInt32LE(4) / 100;
    let at = 0;
    for (const key of ['r','r0','r2','r4','r6']) {
      const a = whole.labels.get(key), b = tiled.labels.get(key);
      for (let i = 0; i < a.length; i++, at++) {
        assert.ok(b[i] === 1 || b[i] === 2);
        if (a[i] !== b[i]) mismatches++;
        if (b[i] === (at % 2 ? 2 : 1)) correct++;
        const dx = ((bytes.readInt32LE(at * 19) / 100 - originX) % 16 + 16) % 16;
        const dy = ((bytes.readInt32LE(at * 19 + 4) / 100 - originY) % 16 + 16) % 16;
        if (Math.min(dx,16-dx,dy,16-dy) <= 1) { boundaryPoints++; if (a[i] !== b[i]) boundaryMismatches++; }
      }
    }
    assert.ok(correct / at > .99, `synthetic terrain accuracy ${correct}/${at}`);
    assert.ok(mismatches / at < .005, `whole/tiled disagreement ${mismatches}/${at}`);
    assert.ok(boundaryMismatches / boundaryPoints < .005, `seam disagreement ${boundaryMismatches}/${boundaryPoints}`);
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});

test('automatic tiled CSF publishes the existing classification asset and replays it through API save and export', async () => {
  const service = await startTestServer();
  try {
    const folder = path.join(service.home, 'grid'); await flatFixture(folder);
    const { dataset: ds } = await service.api('/open', { path: folder });
    const input = { sourceRevision: ds.revision, operations: [], labelSet: lasLabelSet(), groundCategory: 2, nonGroundCategory: 1, parameters: { resolution: 1, tileSize: 16, tileBuffer: 8 } };
    const job = await service.api(`/datasets/${ds.id}/csf`, input), route = `/datasets/${ds.id}/csf/${job.id}`;
    let result;
    for (let i = 0; i < 300; i++) { result = await service.api(route + '/result'); if (result.status !== 'running') break; await new Promise(r => setTimeout(r, 30)); }
    assert.equal(result.status, 'succeeded', result.error); assert.equal(result.summary.processing, 'tiled'); assert.ok(result.summary.tileCount > 1);
    const { command } = await service.api(route + '/apply', input);
    assert.equal(command.pointLabels.labelCount, 2); assert.equal(command.algorithm.parameters.tileSize, 16);
    const state = { ...ds.session, sourceRevision: ds.revision, operations: [command], cursor: 1 };
    await service.api(`/datasets/${ds.id}/save`, { ...state, baseToken:ds.editToken });
    const reopened = (await service.api('/open', { path: ds.projectPath })).dataset;
    assert.equal(reopened.session.operations[0].pointLabels.assetId, command.pointLabels.assetId);
    const file = path.join(service.home, 'tiled.las');
    const exported = await service.api(`/datasets/${ds.id}/export`, { ...state, file });
    let status;
    for (let i = 0; i < 300; i++) { status = await service.api('/jobs/' + exported.id); if (!['queued','preparing','running'].includes(status.status)) break; await new Promise(r => setTimeout(r, 30)); }
    assert.equal(status.status, 'succeeded', status.error);
    const las = await fs.readFile(file), at = las.readUInt32LE(96), stride = las.readUInt16LE(105);
    for (let i = 0; i < 100000; i++) assert.equal(las[at + i * stride + 16], i % 2 ? 1 : 2);
  } finally { await service.close(); }
});

test('sparse kilometer-scale input tiles occupied cells without allocating the full bounding raster', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'sceneloom-csf-sparse-'));
  try {
    const metadata = { version: '2.0', encoding: 'UNCOMPRESSED', points: 4, scale: [1,1,1], offset: [0,0,0],
      boundingBox: { min: [0,0,0], max: [262144,262144,262144] }, hierarchy: { firstChunkSize: 44 },
      attributes: [{ name: 'position', type: 'int32', size: 12, numElements: 3 }, { name: 'classification', type: 'uint8', size: 1, numElements: 1 }] };
    const hierarchy = Buffer.alloc(44), bytes = Buffer.alloc(52);
    hierarchy[1] = 1; hierarchy.writeUInt32LE(2, 2); hierarchy.writeBigUInt64LE(26n, 14);
    hierarchy[22] = 1; hierarchy.writeUInt32LE(2, 24); hierarchy.writeBigUInt64LE(26n, 28); hierarchy.writeBigUInt64LE(26n, 36);
    for (let i = 0; i < 4; i++) { const xy = i % 2 ? 100000 : 0; bytes.writeInt32LE(xy, i * 13); bytes.writeInt32LE(xy, i * 13 + 4); bytes.writeInt32LE(i < 2 ? 10 : 20, i * 13 + 8); bytes[i * 13 + 12] = i < 2 ? 2 : 5; }
    await fs.writeFile(path.join(home, 'metadata.json'), JSON.stringify(metadata)); await fs.writeFile(path.join(home, 'hierarchy.bin'), hierarchy); await fs.writeFile(path.join(home, 'octree.bin'), bytes);
    const output = await run(home, { resolution: 1 }, 'sparse');
    assert.equal(output.result.processing, 'tiled'); assert.equal(output.result.tileCount, 2);
    assert.ok(output.result.clothNodes < 100); assert.equal(output.result.eligiblePoints, 4);
    assert.deepEqual(output.labels.get('r'), [1,1]); assert.deepEqual(output.labels.get('r0'), [2,2]);
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});
