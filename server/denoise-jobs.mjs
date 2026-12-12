import {promises as fs} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {denoiseParameters} from '../shared/denoise.mjs';
import {validatePointQuery} from '../shared/point-scope.mjs';
import {validateClassFilter} from '../shared/render-style.mjs';
import {validateOperation} from '../shared/edits.mjs';
import {nativeOperations} from './classification-assets.mjs';
import {nativeMasks,publishMask} from './point-masks.mjs';
import {engineTask,verifySource} from './engine/client.mjs';

export function createDenoiseJobs({stateDir}){
  const jobs=new Map();let tail=Promise.resolve();
  const publicJob=j=>({id:j.id,status:j.status,progress:j.progress,error:j.error,summary:j.summary,selection:j.selection,cached:!!j.cached});
  const capture=(ds,input)=>{
    if(input.sourceRevision!==ds.revision||!Array.isArray(input.operations))throw Error('编辑版本或历史无效');
    const operations=structuredClone(input.operations);operations.forEach(validateOperation);

    const query=structuredClone(input.query||{version:1,invert:false});validatePointQuery(query);
    const categories=input.categories===null||input.categories===undefined?null:structuredClone(input.categories);if(categories)validateClassFilter(categories);
    const restrictNeighbors=input.restrictNeighbors!==false,parameters=denoiseParameters(input.parameters),metersPerUnit=parameters.metersPerUnit;
    const crs=String(ds.meta.projection||ds.meta.crs||'');if(/EPSG\s*:?\s*(4326|4490|4269|4978)\b|\+proj=(longlat|latlong|geocent)\b|^\s*(GEOGCS|GEOGCRS|GEODCRS|GEOCCS)\s*\[/i.test(crs))throw Error('去噪需要平面线性坐标');
    return {sourceRevision:ds.revision,operations,query,categories,restrictNeighbors,parameters,metersPerUnit};
  };
  // One neighborhood task at a time avoids multiplying each job's memory budget.
  return {
    async start(ds,input){
      await verifySource(ds);const captured=capture(ds,input),id=randomUUID(),job={id,datasetId:ds.id,status:'running',captured};jobs.set(id,job);
      const old=input.reuseJobId?jobs.get(input.reuseJobId):null;
      const cacheKey=value=>JSON.stringify({...value,parameters:{...value.parameters,alpha:0,minNeighbors:0}});
      const reuse=old&&old.datasetId===ds.id&&old.status==='succeeded'&&old.scores&&cacheKey(old.captured)===cacheKey(captured)?old:null;
      const predecessor=tail;let release;tail=new Promise(resolve=>release=resolve);
      job.promise=(async()=>{
        await predecessor;if(job.status==='cancelling')throw Error('Task cancelled');await verifySource(ds);
        const base=path.join(stateDir,'denoise');await fs.mkdir(base,{recursive:true});job.directory=await fs.mkdtemp(path.join(base,'job-'));
        job.cached=!!reuse;
        job.task=engineTask('pointcloud.denoise',{
          input:{folder:ds.folder,metadata:ds.meta,operations:await nativeOperations(ds,captured.operations),query:await nativeMasks(ds,captured.query),categories:captured.categories},
          parameters:{...captured.parameters,metersPerUnit:captured.metersPerUnit,restrictNeighbors:captured.restrictNeighbors,...(reuse?{reuse:{scores:reuse.scores,metadata:reuse.scoreMetadata}}:{})},
          output:{directory:job.directory},
        },{stateDir,onEvent:event=>{if(event.type==='progress')job.progress=event;}});
        const result=await job.task.promise;if(job.status==='cancelling')throw Error('Task cancelled');await verifySource(ds);
        const mask=await publishMask(ds,job.directory,result.nodes,result.summary);
        job.selection={kind:'pointMask',version:1,mask};job.summary=result.summary;
        job.scores=reuse?.scores||result.scores;job.scoreMetadata=reuse?.scoreMetadata||result.scoreMetadata;
        // Keep only compact score cache until server shutdown; spatial spool is gone.
        for(const file of await fs.readdir(job.directory))if(file.endsWith('.mask'))await fs.rm(path.join(job.directory,file));
        job.status='succeeded';
      })().catch(async error=>{job.error=error.message;job.status=job.status==='cancelling'||error.message==='Task cancelled'?'cancelled':'failed';if(job.directory)await fs.rm(job.directory,{recursive:true,force:true});}).finally(release);
      return publicJob(job);
    },
    async handle(ds,id,action,input){
      const job=jobs.get(id);if(!job||job.datasetId!==ds.id)throw Error('去噪任务不存在');
      if(action==='cancel'){if(job.status==='running'){job.status='cancelling';await job.task?.cancel();}return publicJob(job);}
      if(action==='accept'){
        if(job.status!=='succeeded')throw Error('去噪结果尚不可用');await verifySource(ds);
        if(JSON.stringify(capture(ds,input))!==JSON.stringify(job.captured))throw Error('输入已改变，请重新计算');
      }
      return publicJob(job);
    },
    async close(){for(const job of jobs.values())if(job.status==='running'){job.status='cancelling';await job.task?.cancel();}await Promise.allSettled([...jobs.values()].map(j=>j.promise));for(const job of jobs.values())if(job.directory)await fs.rm(job.directory,{recursive:true,force:true});},
  };
}
