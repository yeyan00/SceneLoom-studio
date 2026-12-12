import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { validateOperation } from '../../shared/edits.mjs';
import { engineTask, verifySource } from './client.mjs';
import { nativeOperations } from '../classification-assets.mjs';
import {validatePointQuery} from '../../shared/point-scope.mjs';
import {validateSection} from '../../shared/sections.mjs';
import {nativeMasks} from '../point-masks.mjs';
import {thinningParameters} from '../../shared/point-thinning.mjs';

async function publishNew(source, target) {
  try { await fs.link(source, target); }
  catch (error) {
    if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'ENOSYS'].includes(error.code)) throw error;
    await fs.copyFile(source, target, constants.COPYFILE_EXCL);
  }
}

export function createPointExports({ jobs, stateDir, logger, publicJob }) {
  return async function start(ds, input) {
    if (input.sourceRevision !== ds.revision) throw new Error('源点云版本不匹配，请重新打开');
    if (!Array.isArray(input.operations) || !Number.isInteger(input.cursor) || input.cursor < 0 || input.cursor > input.operations.length)
      throw new Error('编辑历史无效');
    const operations = structuredClone(input.operations.slice(0, input.cursor));
    operations.forEach(validateOperation);

    if (typeof input.file !== 'string' || !path.isAbsolute(input.file) || !/\.(las|laz|csv)$/i.test(input.file))
      throw new Error('请选择新的 LAS / LAZ / CSV 绝对输出路径');
    const query=input.query?structuredClone(input.query):null,section=input.section?structuredClone(input.section):null;
    if(query)validatePointQuery(query);
    if(section)validateSection(section);
    const thinning=thinningParameters(input.thinning);
    const file = path.resolve(input.file);
    const reportFile = file + '.sceneloom-export.json';
    await fs.access(path.dirname(file));
    for (const target of [file, reportFile]) {
      try { await fs.lstat(target); throw new Error('目标已存在，请选择新文件名'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if ([...jobs.values()].some(j => j.output === file && ['running', 'cancelling'].includes(j.status)))
      throw new Error('该输出文件已有任务运行中');
    await verifySource(ds);
    const job = {
      id: randomUUID(), status: 'running', log: '', toolId: 'builtin.export', title: '导出编辑点云',
      source: ds.folder, output: file, startedAt: Date.now(),
    };
    // A private sibling staging directory keeps final publication on the same volume.
    const staging = await fs.mkdtemp(path.join(path.dirname(file), '.sceneloom-export-'));
    const partial = path.join(staging, path.basename(file));
    jobs.set(job.id, job);
    const task = engineTask('pointcloud.export', {
      input: { folder: ds.folder, metadata: ds.meta, operations: await nativeOperations(ds,operations),query:await nativeMasks(ds,query) },
      parameters: { format: path.extname(file).slice(1).toLowerCase(),section,thinning },
      output: { file: partial },
    }, {
      stateDir,
      onEvent: event => {
        if (event.type === 'progress') job.progress = event;
        if (event.type === 'log') job.log = (job.log + event.message + '\n').slice(-12000);
      },
    });
    job.engineTask = task;
    job.completion = (async () => {
      let published = false, reportPublished = false;
      try {
        const result = await task.promise;
        if (job.status === 'cancelling') return;
        await verifySource(ds);
        const report = {
          ...result, file, sourceRevision: ds.revision,
          operationCount: operations.length, query, section,
          ...(result.points===0?{skipped:true,skipReason:result.thinning?.inputPoints?'empty-after-thinning':'empty-range'}:{}),
        };
        const partialReport = path.join(staging, 'report.json');
        await fs.writeFile(partialReport, JSON.stringify(report, null, 2));
        if (job.status === 'cancelling') return;
        // Atomic create-if-absent: never replace an existing destination, even after a race.
        await publishNew(partialReport, reportFile);
        reportPublished = true;
        if(result.points===0){job.result={...report,skipped:true,reportFile};job.log='没有输出点，未生成输出文件';job.status='succeeded';return;}
        await publishNew(partial, file);
        published = true;
        if (job.status === 'cancelling') {
          await fs.unlink(file);
          await fs.unlink(reportFile);
          return;
        }
        job.result = { ...report, reportFile };
        job.log = `Exported ${result.points} points\n${file}\n${reportFile}`;
        job.status = 'succeeded';
      } catch (error) {
        if (reportPublished && !published) await fs.unlink(reportFile).catch(() => {});
        if (job.status !== 'cancelling') {
          job.status = 'failed';
          job.error = error.message;
        }
      } finally {
        if (job.status === 'cancelling') job.status = 'cancelled';
        job.finishedAt = Date.now();
        await fs.rm(staging, { recursive: true, force: true });
        logger.write(job.status === 'failed' ? 'error' : 'info', 'task', `Export ${job.status}`, { jobId: job.id, error: job.error });
      }
    })();
    return publicJob(job);
  };
}
