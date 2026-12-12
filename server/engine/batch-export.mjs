import {promises as fs} from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {batchParameters} from '../../shared/batch-export.mjs';
import {validateOperation} from '../../shared/edits.mjs';
import {validatePointQuery} from '../../shared/point-scope.mjs';
import {validateSection} from '../../shared/sections.mjs';
import {nativeOperations} from '../classification-assets.mjs';
import {nativeMasks} from '../point-masks.mjs';
import {engineTask,verifySource} from './client.mjs';
import {thinningParameters} from '../../shared/point-thinning.mjs';

export function createBatchExports({jobs,stateDir,publicJob}){
  return async(ds,input)=>{
    await verifySource(ds);
    if(input.sourceRevision!==ds.revision||!Array.isArray(input.operations)||!Number.isInteger(input.cursor)||input.cursor<0||input.cursor>input.operations.length)throw Error('编辑版本或历史无效');
    const operations=structuredClone(input.operations.slice(0,input.cursor));operations.forEach(validateOperation);
    const section=structuredClone(input.section||null),batch=batchParameters(input.batch,section),query=structuredClone(input.query||null);if(query)validatePointQuery(query);if(section)validateSection(section);
    const thinning=thinningParameters(input.thinning);
    if(!path.isAbsolute(input.directory||''))throw Error('请选择新的绝对输出目录');
    const directory=path.resolve(input.directory);await fs.access(path.dirname(directory));
    await fs.lstat(directory).then(()=>{throw Error('目标已存在，请选择新的输出目录');},e=>{if(e.code!=='ENOENT')throw e;});
    if([...jobs.values()].some(job=>job.output===directory&&['running','cancelling'].includes(job.status)))throw Error('该输出目录已有任务运行中');
    const replay=await nativeOperations(ds,operations),nativeQuery=await nativeMasks(ds,query);
    const staging=await fs.mkdtemp(path.join(path.dirname(directory),'.sceneloom-batch-'));
    const id=randomUUID(),job={id,status:'running',toolId:'builtin.batch-export',title:'批量导出点云',source:ds.folder,output:directory,startedAt:Date.now(),log:''};jobs.set(id,job);
    const task=engineTask('pointcloud.export',{input:{folder:ds.folder,metadata:ds.meta,operations:replay,query:nativeQuery},parameters:{batch,section,thinning},output:{directory:staging}},
      {stateDir,onEvent:e=>{if(e.type==='progress'){job.log=JSON.stringify(e);job.progress=e;}}});
    job.engineTask=task;
    let reserved=false,published=false;
    job.completion=task.promise.then(async result=>{
      if(job.status==='cancelling')return;
      await verifySource(ds);const report={...result,batch,query,section,sourceRevision:ds.revision,operationCount:operations.length,operationSignature:createHash('sha256').update(JSON.stringify(operations)).digest('hex'),boundaryRule:'lower-inclusive-upper-exclusive-last-inclusive'};
      await fs.writeFile(path.join(staging,'manifest.json'),JSON.stringify(report,null,2));
      // Exclusive reservation plus atomic results-subdirectory publication never
      // replaces an existing destination, including an empty external directory.
      if(job.status==='cancelling')return;
      await fs.mkdir(directory);reserved=true;
      if(job.status==='cancelling')return;
      await fs.rename(staging,path.join(directory,'results'));published=true;
      if(job.status==='cancelling'){await fs.rm(path.join(directory,'results'),{recursive:true,force:true});published=false;return;}
      job.result={...report,directory:path.join(directory,'results')};job.output=directory;job.status='succeeded';
    }).catch(e=>{if(job.status!=='cancelling'){job.error=e.message;job.status='failed';}}).finally(async()=>{
      await fs.rm(staging,{recursive:true,force:true});if(reserved&&!published)await fs.rmdir(directory).catch(()=>{});if(job.status==='cancelling')job.status='cancelled';job.finishedAt=Date.now();
    });return publicJob(job);
  };
}
