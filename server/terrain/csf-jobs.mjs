import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { engineTask, verifySource } from '../engine/client.mjs';
import { nativeOperations, publishLabels, validateAssets } from '../classification-assets.mjs';
import { validateOperation } from '../../shared/edits.mjs';
import { validateRegion,validateSelection } from '../../shared/selection.mjs';
import { csfParameters, groundTargets } from '../../shared/terrain.mjs';
import { labelSetForSession } from '../../shared/label-sets.mjs';
import {nativeMasks} from '../point-masks.mjs';

function capture(ds, input) {
  if (input.sourceRevision !== ds.revision) throw new Error('源点云版本不匹配，请重新打开');
  const operations = structuredClone(input.operations);
  if (!Array.isArray(operations)) throw new Error('编辑历史无效');
  operations.forEach(validateOperation);

  const scope = input.scope || null;
  if (scope) validateRegion(scope);
  const rangeSelection=structuredClone(input.rangeSelection||null);
  if(rangeSelection)validateSelection(rangeSelection);
  const categories = input.categories ?? null;
  if (categories !== null && (!Array.isArray(categories) || !categories.length || categories.length > 256 || new Set(categories).size !== categories.length || categories.some(c => !Number.isInteger(c) || c < 0 || c > 255))) throw new Error('无效的类别过滤');
  const labelSet = input.labelSet ?? labelSetForSession(ds.session);
  const targets = groundTargets(labelSet, input.groundCategory, input.nonGroundCategory ?? null);
  // A linear unit selection cannot make longitude/latitude suitable for cloth simulation.
  const crs = String(ds.meta.projection || ds.meta.crs || '');
  if (/EPSG\s*:?\s*(4326|4490|4269|4978)\b|\+proj=(longlat|latlong|geocent)\b|^\s*(GEOGCS|GEOGCRS|GEODCRS|GEOCCS)\s*\[/i.test(crs)) throw new Error('CSF 需要平面线性坐标，请先将经纬度转换为投影坐标');
  return { sourceRevision: ds.revision, operations, scope, rangeSelection, categories, labelSet, ...targets, parameters: csfParameters(input.parameters) };
}
export function createCsfJobs(logger, stateDir) {
  const jobs = new Map();
  const publicJob = (j, detail = false) => ({ id: j.id, status: j.status, progress: j.progress, error: j.error,
    ...(j.result ? { summary: { groundPoints: j.result.groundPoints, nonGroundPoints: j.result.nonGroundPoints, eligiblePoints: j.result.eligiblePoints, clothNodes: j.result.clothNodes, elapsedMs: j.result.elapsedMs,
      processing: j.result.processing, tileCount: j.result.tileCount, splitCount: j.result.splitCount, tileSize: j.result.tileSize, tileBuffer: j.result.tileBuffer,
      peakTilePoints: j.result.peakTilePoints, peakRssBytes: j.result.peakRssBytes, spoolBytes: j.result.spoolBytes } } : {}),
    ...(detail && j.result ? { preview: j.result.preview } : {}) });
  return {
    async start(ds, input) {
      const captured = capture(ds, input);
      if ([...jobs.values()].some(j => j.status === 'running')) throw new Error('已有 CSF 任务运行中，请等待或取消');
      await verifySource(ds);
      const replay = await nativeOperations(ds, captured.operations);
      if ([...jobs.values()].some(j => j.status === 'running')) throw new Error('已有 CSF 任务运行中，请等待或取消');
      for (const [id, old] of jobs) if (old.status !== 'running' && Date.now() - old.updated > 1800000) jobs.delete(id);
      const completed = [...jobs.values()].filter(j => j.status !== 'running');
      for (const old of completed.slice(0, Math.max(0, completed.length - 7))) jobs.delete(old.id);
      const base = path.join(stateDir, 'csf-jobs');
      await fs.mkdir(base, { recursive: true });
      const staging = await fs.mkdtemp(path.join(base, 'task-'));
      if ([...jobs.values()].some(j => j.status === 'running')) { await fs.rm(staging, { recursive: true, force: true }); throw new Error('已有 CSF 任务运行中，请等待或取消'); }
      const output = path.join(staging, 'output');
      const j = { id: randomUUID(), datasetId: ds.id, status: 'running', progress: { phase: 'queued' }, captured, updated: Date.now() };
      jobs.set(j.id, j);
      j.task = engineTask('pointcloud.csf', {
        input: { folder: ds.folder, metadata: ds.meta, operations: replay, scope: captured.scope, categories: captured.categories,query:await nativeMasks(ds,{rangeSelection:captured.rangeSelection}) },
        parameters: captured.parameters, output: { directory: output },
      }, { stateDir, onEvent: e => { if (j.status === 'running' && e.type === 'progress') j.progress = e; } });
      j.completion = (async () => {
        try {
          const result = await j.task.promise;
          if (j.status !== 'running') return;
          await verifySource(ds);
          if (result.instances !== 2 || result.outputDirectory !== output || !Number.isSafeInteger(result.groundPoints) || !Number.isSafeInteger(result.nonGroundPoints) || result.groundPoints < 0 || result.nonGroundPoints < 0 || result.groundPoints + result.nonGroundPoints !== result.eligiblePoints) throw new Error('无效的 CSF 结果');
          const ref = await publishLabels(ds, result, output);
          if (j.status !== 'running') return;
          j.command = { id: randomUUID(), type: 'classifyPoints', payloadVersion: 1, category: captured.groundCategory, nonGroundCategory: captured.nonGroundCategory, pointLabels: ref,
            algorithm: { id: 'pointcloud.csf', version: 1, parameters: captured.parameters } };
          validateOperation(j.command);
          j.result = result;
          j.status = 'succeeded';
        } catch (error) {
          if (j.status === 'running') { j.status = 'failed'; j.error = error.message; logger?.write('error', 'csf', j.error, { jobId: j.id }); }
        } finally { j.updated = Date.now(); await fs.rm(staging, { recursive: true, force: true }); }
      })();
      return publicJob(j);
    },
    async handle(ds, id, action, input) {
      const j = jobs.get(id);
      if (!j || j.datasetId !== ds.id) throw new Error('CSF 任务不存在或已过期');
      if (action === 'cancel' && j.status === 'running') { j.status = 'cancelled'; await j.task.cancel(); await j.completion; }
      if (action === 'apply') {
        if (j.status !== 'succeeded' || !j.command) throw new Error('没有可应用的 CSF 结果');
        if (JSON.stringify(capture(ds, input)) !== JSON.stringify(j.captured)) throw new Error('编辑或区域已改变，请重新计算');
        await verifySource(ds);
        await validateAssets(ds, [j.command], true);
        return { command: j.command };
      }
      return publicJob(j, action === 'result');
    },
    close() { for (const j of jobs.values()) if (j.status === 'running') { j.status = 'cancelled'; j.task.cancel().catch(() => {}); } },
  };
}
