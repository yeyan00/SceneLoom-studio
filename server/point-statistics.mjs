import {promises as fs} from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {statisticsParameters} from '../shared/point-statistics.mjs';
import {validatePointQuery} from '../shared/point-scope.mjs';
import {validateOperation} from '../shared/edits.mjs';
import {nativeOperations} from './classification-assets.mjs';
import {nativeMasks} from './point-masks.mjs';
import {engineTask,verifySource} from './engine/client.mjs';

export function createPointStatistics({jobs,stateDir,publicJob}){
  const owned=new Map();
  const capture=(ds,input)=>{
    if(input.sourceRevision!==ds.revision||!Array.isArray(input.operations))throw Error('编辑版本或历史无效');
    const operations=structuredClone(input.operations);operations.forEach(validateOperation);
    const query=structuredClone(input.query||{version:1,invert:false});validatePointQuery(query);
    return {sourceRevision:ds.revision,operations,query,parameters:statisticsParameters(input.parameters,ds.meta)};
  };
  const get=(ds,id)=>{const job=owned.get(id);if(!job||job.datasetId!==ds.id||job.status!=='succeeded')throw Error('统计结果尚不可用');return job;};
  return {
    async start(ds,input){
      await verifySource(ds);const captured=capture(ds,input),key=createHash('sha256').update(JSON.stringify(captured)).digest('hex');
      const replay=await nativeOperations(ds,captured.operations),query=await nativeMasks(ds,captured.query);
      const old=[...owned.values()].find(job=>job.datasetId===ds.id&&job.key===key&&job.status==='succeeded');if(old)return {...publicJob(old),cached:true};
      const base=path.join(stateDir,'statistics');await fs.mkdir(base,{recursive:true});const directory=await fs.mkdtemp(path.join(base,'job-'));
      const job={id:randomUUID(),datasetId:ds.id,key,captured,directory,status:'running',toolId:'builtin.statistics',title:'全量属性统计',source:ds.folder,startedAt:Date.now(),log:''};owned.set(job.id,job);jobs.set(job.id,job);
      const task=engineTask('pointcloud.statistics',{input:{folder:ds.folder,metadata:ds.meta,operations:replay,query},parameters:captured.parameters,output:{directory}},{stateDir,onEvent:event=>{if(event.type==='progress')job.progress=event;}});job.engineTask=task;
      job.completion=(async()=>{try{
        const result=await task.promise;if(job.status==='cancelling')return;await verifySource(ds);
        if(job.status==='cancelling')return;
        job.result={...result,sourceRevision:ds.revision,operationSignature:createHash('sha256').update(JSON.stringify(captured.operations)).digest('hex'),query:captured.query,snapshotKey:key};job.status='succeeded';
      }catch(error){if(job.status!=='cancelling'){job.status='failed';job.error=error.message;}}
      finally{if(job.status==='cancelling')job.status='cancelled';if(job.status!=='succeeded')await fs.rm(directory,{recursive:true,force:true});job.finishedAt=Date.now();}})();
      return publicJob(job);
    },
    async csv(ds,id,res){
      const job=get(ds,id),result=job.result,escape=value=>'"'+String(value??'').replaceAll('"','""')+'"';
      res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="point-statistics.csv"','Cache-Control':'no-store'});
      const write=async line=>{if(res.destroyed)throw Error('Download closed');if(!res.write(line+'\r\n'))await new Promise((resolve,reject)=>{const done=()=>{res.off('drain',done);res.off('close',closed);resolve();},closed=()=>{res.off('drain',done);reject(Error('Download closed'));};res.once('drain',done);res.once('close',closed);});};
      try{
        await write('\uFEFFsection,key,value');for(const key of ['sourceRevision','operationSignature','validPoints','deletedPoints'])await write(['summary',key,result[key]].map(escape).join(','));
        await write(['summary','field',result.field.id].map(escape).join(','));await write(['summary','type',result.field.type].map(escape).join(','));await write(['summary','query',JSON.stringify(result.query)].map(escape).join(','));
        for(const [key,value]of Object.entries(result.numeric))await write(['numeric',key,value].map(escape).join(','));
        for(const [key,value]of Object.entries(result.classes))await write(['classification',key,value].map(escape).join(','));
        await write('histogram,lower,upper,upperInclusive,count');for(const bin of result.histogram)await write(['histogram',bin.lower,bin.upper,bin.upperInclusive,bin.count].map(escape).join(','));
        res.end();
      }catch(error){res.destroy(error);}
    },
    async close(){for(const job of owned.values())if(job.status==='running'){job.status='cancelling';await job.engineTask.cancel();}await Promise.allSettled([...owned.values()].map(job=>job.completion));for(const job of owned.values())await fs.rm(job.directory,{recursive:true,force:true});},
  };
}
