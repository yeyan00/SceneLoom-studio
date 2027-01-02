import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { startTestServer } from '../helpers/server.mjs';
import { createForestFixture } from '../fixtures/generate.mjs';
import { lasLabelSet } from '../../shared/label-sets.mjs';
import { evaluatePoint } from '../../shared/edits.mjs';
import { edit } from '../../src/pointcloud/worker.js';
import { pointProperties } from '../../shared/point-properties.mjs';

async function wait(service, route) {
  for (let i = 0; i < 300; i++) {
    const job = await service.api(route);
    if (!['queued', 'preparing', 'running'].includes(job.status)) { assert.equal(job.status, 'succeeded', job.error); return job; }
    await new Promise(r => setTimeout(r, 30));
  }
  throw new Error('Task timed out: ' + route);
}
test('CSF full source labels, custom ground class, replay, manual overwrite, save, package and LAS export', async () => {
  const service = await startTestServer();
  try {
    const source = await createForestFixture(path.join(service.home, 'forest'));
    const original = await readFile(path.join(source, 'octree.bin'));
    const { dataset: ds } = await service.api('/open', { path: source });
    const base = '/datasets/' + ds.id;
    const labelSet = { ...lasLabelSet(), id: 'custom-ground', name: 'Ground 42' };
    labelSet.classes = labelSet.classes.map(c => c.id === 2 ? { ...c, id: 42 } : c);
    const input = { sourceRevision: ds.revision, operations: [], scope: null, labelSet, groundCategory: 42, nonGroundCategory: null, parameters: { resolution: 1, threshold: .5, rigidness: 2, smoothSlope: true } };
    await assert.rejects(service.api(base + '/csf', { ...input, groundCategory: 2 }));
    const created = await service.api(base + '/csf', input);
    const route = base + '/csf/' + created.id;
    const result = await wait(service, route + '/result');
    assert.equal(result.summary.eligiblePoints, ds.metadata.points);
    assert.ok(result.summary.groundPoints > 800, JSON.stringify(result.summary));
    assert.ok(result.summary.nonGroundPoints > 200);
    assert.equal((await service.api(base + '/session')).operations.length, 0);
    await assert.rejects(service.api(route + '/apply', { ...input, parameters: { ...input.parameters, threshold: 1 } }));
    const { command } = await service.api(route + '/apply', input);
    assert.equal(command.category, 42);
    assert.equal(command.pointLabels.labelCount, 2);
    const labels = {};
    for (const [node, count] of [['r', 861], ['r0', ds.metadata.points - 861]]) {
      const a = command.pointLabels;
      const response = await fetch(`${service.url}/api${base}/point-labels/${a.assetId}/${node}?hash=${a.manifestHash}&labels=2&count=${count}`);
      assert.equal(response.status, 200);
      labels[node] = new Uint32Array(await response.arrayBuffer());
    }
    assert.ok([...labels.r].filter(v => v === 1).length > 800);
    assert.ok([...labels.r0].every(v => v === 2));
    const identity = { index: 0, pointLabels: { [command.pointLabels.assetId]: labels.r } };
    assert.equal(evaluatePoint(0, 0, 10, 2, [command], identity).category, 42);
    const manual = { id: 'manual', type: 'classify', category: 6, invert: false, selection: { kind: 'screen', matrix: [0.01,0,0,0, 0,0.01,0,0, 0,0,0.01,0, 0,0,0,1], polygon: [[-1,-1],[1,-1],[1,1],[-1,1]] } };
    assert.equal(evaluatePoint(0, 0, 10, 2, [command, manual], identity).category, 6);
    assert.equal(evaluatePoint(0, 0, 10, 2, [], identity).category, 2);
    const worker = edit(new Float32Array([0,0,10]), new Uint8Array([2]), [command, manual], null, null, {}, { pointLabels: { [command.pointLabels.assetId]: new Uint32Array([1]) } });
    assert.equal(worker.effective[0], 6);
    const record = original.subarray(0, 13);
    assert.equal(pointProperties(record.buffer.slice(record.byteOffset, record.byteOffset + 13), ds.metadata, [command], identity).category, 42);
    const state = { ...ds.session, sourceRevision: ds.revision, labelSet, classes: labelSet.classes, operations: [command, manual], cursor: 1 };
    await service.api(base + '/save', { ...state, baseToken:ds.editToken });
    const reopened = (await service.api('/open', { path: ds.projectPath })).dataset;
    assert.equal(reopened.session.cursor, 1); assert.equal(reopened.session.operations.length, 2);
    const file = path.join(service.home, 'csf.las');
    const exported = await service.api(base + '/export', { ...state, file });
    await wait(service, '/jobs/' + exported.id);
    const las = await readFile(file), at = las.readUInt32LE(96), stride = las.readUInt16LE(105);
    assert.equal(las.readBigUInt64LE(247), BigInt(ds.metadata.points));
    assert.equal(las[at + 16], 42);
    assert.equal(las[at + 861 * stride + 16], 5);
    const file2 = path.join(service.home, 'manual.las');
    const export2 = await service.api(base + '/export', { ...state, cursor: 2, file: file2 });
    await wait(service, '/jobs/' + export2.id);
    const las2 = await readFile(file2); assert.equal(las2[las2.readUInt32LE(96) + 16], 6);
    const measurement = { id: 'csf-volume', type: 'volume', name: 'Ground', visible: true, points: [[-1,-1,0],[21,-1,0],[21,11,0],[-1,11,0]], base: 0, cellSize: 2, hiddenClasses: [42] };
    const volume = await service.api(base + '/measure-volume', { measurement, sourceRevision: ds.revision, operations: [command] });
    assert.equal(volume.result.scannedPoints, ds.metadata.points);
    const noCsf = await service.api(base + '/measure-volume', { measurement, sourceRevision: ds.revision, operations: [] });
    assert.ok(volume.result.sampledArea < noCsf.result.sampledArea, 'volume ignored effective ground class');
    const lazFile = path.join(service.home, 'csf.laz');
    const lazJob = await service.api(base + '/export', { ...state, file: lazFile });
    await wait(service, '/jobs/' + lazJob.id);
    let converted = await service.api('/convert', { source: lazFile });
    if (converted.id) converted = await wait(service, '/jobs/' + converted.id);
    const lazDs = converted.dataset;
    assert.ok(lazDs);
    const { scanPotree } = await import('../../server/potree-reader.mjs');
    const counts = new Map();
    await scanPotree(lazDs.folder, lazDs.metadata, (x,y,z,c) => counts.set(c, (counts.get(c)||0)+1));
    assert.equal(counts.get(42), result.summary.groundPoints);
    const pack = await service.api('/packages', { projects: [ds.projectPath], destination: path.join(service.home, 'packed'), collision: 'rename' });
    const packed = await wait(service, '/packages/' + pack.id);
    const copied = (await service.api('/open', { path: packed.items[0].entry })).dataset;
    assert.equal(copied.session.operations[0].pointLabels.assetId, command.pointLabels.assetId);
    // Input filtering uses effective classes after CSF and yields zero labels elsewhere.
    const nextInput = { ...input, operations: [command], categories: [5], nonGroundCategory: 1 };
    const next = await service.api(base + '/csf', nextInput);
    const nextResult = await wait(service, base + '/csf/' + next.id + '/result');
    assert.equal(nextResult.summary.eligiblePoints, labels.r0.length);
    const { command: binary } = await service.api(base + '/csf/' + next.id + '/apply', nextInput);
    assert.equal(binary.nonGroundCategory, 1);
    const binFile = path.join(service.home, 'binary.las');
    const binJob = await service.api(base + '/export', { ...state, operations: [command, binary], cursor: 2, file: binFile });
    await wait(service, '/jobs/' + binJob.id);
    const binLas = await readFile(binFile), binAt = binLas.readUInt32LE(96), binStride = binLas.readUInt16LE(105);
    for (let i = 0; i < labels.r.length; i++) assert.equal(binLas[binAt + i * binStride + 16], labels.r[i] === 1 ? 42 : 2, 'input filter changed an excluded point');
    const canopyCategories = Array.from({ length: labels.r0.length }, (_, i) => binLas[binAt + (861 + i) * binStride + 16]);
    assert.equal(canopyCategories.filter(c => c === 42).length, nextResult.summary.groundPoints);
    assert.equal(canopyCategories.filter(c => c === 1).length, nextResult.summary.nonGroundPoints);
    const scoped = await service.api(base + '/csf', { ...input, scope: { center: [5,5,15], half: [2,2,20], angle: 0 } });
    const local = await wait(service, base + '/csf/' + scoped.id + '/result');
    assert.ok(local.summary.eligiblePoints < ds.metadata.points);
    const cancelled = await service.api(base + '/csf', input);
    assert.equal((await service.api(base + '/csf/' + cancelled.id + '/cancel', {})).status, 'cancelled');
    await assert.rejects(service.api(base + '/csf/' + cancelled.id + '/apply', input));
    assert.deepEqual(await readFile(path.join(source, 'octree.bin')), original);
    // Source changes invalidate ready results before application.
    await writeFile(path.join(copied.folder, 'metadata.json'), JSON.stringify({ ...ds.metadata, name: 'changed' }));
    await assert.rejects(service.api(route + '/apply', input), /源点云/);
  } finally { await service.close(); }
});

test('CSF respects deleted input, metre/foot conversion and rejects geographic or impossible buffers', async () => {
  const service = await startTestServer();
  try {
    const source = await createForestFixture(path.join(service.home, 'metric'));
    const metadata = JSON.parse(await readFile(path.join(source, 'metadata.json'), 'utf8'));
    const { dataset: ds } = await service.api('/open', { path: source });
    const input = { sourceRevision: ds.revision, operations: [], labelSet: lasLabelSet(), groundCategory: 2, parameters: { resolution: 1, threshold: .5, smoothSlope: true } };
    const start = await service.api('/datasets/' + ds.id + '/csf', input);
    const metric = await wait(service, '/datasets/' + ds.id + '/csf/' + start.id + '/result');
    const feetSource = await createForestFixture(path.join(service.home, 'feet'));
    await writeFile(path.join(feetSource, 'metadata.json'), JSON.stringify({ ...metadata, scale: metadata.scale.map(v => v / .3048) }));
    const feetDs = (await service.api('/open', { path: feetSource })).dataset;
    const feetStart = await service.api('/datasets/' + feetDs.id + '/csf', { ...input, sourceRevision: feetDs.revision, parameters: { ...input.parameters, metersPerUnit: .3048 } });
    const feet = await wait(service, '/datasets/' + feetDs.id + '/csf/' + feetStart.id + '/result');
    assert.equal(feet.summary.groundPoints, metric.summary.groundPoints);
    const deletion = { id: 'delete', type: 'delete', invert: false, selection: { kind: 'screen', matrix: [.01,0,0,0,0,.01,0,0,0,0,.01,0,0,0,0,1], polygon: [[-1,-1],[1,-1],[1,1],[-1,1]] } };
    const empty = await service.api('/datasets/' + ds.id + '/csf', { ...input, operations: [deletion] });
    let failed;
    for (let i = 0; i < 100; i++) { failed = await service.api('/datasets/' + ds.id + '/csf/' + empty.id); if (failed.status !== 'running') break; await new Promise(r => setTimeout(r, 20)); }
    assert.equal(failed.status, 'failed'); assert.match(failed.error, /eligible/);
    await writeFile(path.join(source, 'metadata.json'), JSON.stringify({ ...metadata, projection: 'EPSG:4326' }));
    const geographic = (await service.api('/open', { path: source })).dataset;
    await assert.rejects(service.api('/datasets/' + geographic.id + '/csf', { ...input, sourceRevision: geographic.revision }), /平面/);
    const hugeJob = await service.api('/datasets/' + feetDs.id + '/csf', { ...input, sourceRevision: feetDs.revision, parameters: { ...input.parameters, resolution: .05, tileBuffer: 100 } });
    for (let i = 0; i < 100; i++) { failed = await service.api('/datasets/' + feetDs.id + '/csf/' + hugeJob.id); if (failed.status !== 'running') break; await new Promise(r => setTimeout(r, 20)); }
    assert.equal(failed.status, 'failed'); assert.match(failed.error, /buffer exceeds cloth budget/);
  } finally { await service.close(); }
});
