import {promises as fs,createReadStream,createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {rasterParameters} from '../shared/point-raster.mjs';
import {validatePointQuery} from '../shared/point-scope.mjs';
import {validateOperation} from '../shared/edits.mjs';
import {validateClassFilter} from '../shared/render-style.mjs';
import {nativeOperations} from './classification-assets.mjs';
import {nativeMasks} from './point-masks.mjs';
import {engineTask,verifySource} from './engine/client.mjs';

export function rasterEpsg(crs){
  if(!crs)return 0;const match=/^EPSG:(\d+)$/i.exec(crs),n=match?Number(match[1]):0;
  if([3857,3395].includes(n)||(n>=32601&&n<=32660)||(n>=32701&&n<=32760))return n;
  throw Error('首期栅格 CRS 支持 EPSG:3857、3395、WGS84 UTM 或留空');
}
export function createPointRasters({jobs,stateDir,publicJob}){
  const owned=new Map(),exports=new Set();let tail=Promise.resolve();
  const get=(ds,id)=>{const job=owned.get(id);if(!job||job.datasetId!==ds.id||job.status!=='succeeded')throw Error('栅格结果尚不可用');return job;};
  return {
    async start(ds,input){
      await verifySource(ds);if(input.sourceRevision!==ds.revision||!Array.isArray(input.operations))throw Error('编辑版本或历史无效');
      const operations=structuredClone(input.operations);operations.forEach(validateOperation);
      const query=structuredClone(input.query||{version:1,invert:false});validatePointQuery(query);
      const parameters=rasterParameters(input.parameters,ds.meta),epsg=rasterEpsg(parameters.crs),categories=input.categories?.length?structuredClone(input.categories):null;if(categories)validateClassFilter(categories);
      const sourceCrs=String(input.sourceCrs||ds.meta.projection||ds.meta.crs||ds.meta.srs||'');
      if(/EPSG\s*:?\s*(4326|4490|4269|4978)\b|\+proj=(longlat|latlong|geocent)\b|^\s*(GEOGCS|GEOGCRS|GEODCRS|GEOCCS)\s*\[/i.test(sourceCrs))throw Error('栅格化需要平面线性坐标');
      if(categories){const filter={kind:'predicate',version:1,match:'all',conditions:[{field:'classification',type:'uint8',op:'in',value:categories}]};query.rangeSelection=query.rangeSelection?{kind:'intersection',children:[query.rangeSelection,filter]}:filter;validatePointQuery(query);}
      const captured={sourceRevision:ds.revision,operations,query,parameters,sourceCrs},replay=await nativeOperations(ds,operations),nativeQuery=await nativeMasks(ds,query);
      const base=path.join(stateDir,'rasters');await fs.mkdir(base,{recursive:true});const directory=await fs.mkdtemp(path.join(base,'job-'));
      const job={id:randomUUID(),datasetId:ds.id,directory,captured,status:'running',toolId:'builtin.raster',title:'点云栅格化',source:ds.folder,startedAt:Date.now(),log:''};jobs.set(job.id,job);owned.set(job.id,job);
      const predecessor=tail;let release;tail=new Promise(resolve=>release=resolve);let task;job.engineTask={cancel:async()=>{job.status='cancelling';await task?.cancel();}};
      job.completion=(async()=>{try{
        await predecessor;if(job.status==='cancelling')return;await verifySource(ds);
        task=engineTask('pointcloud.raster',{input:{folder:ds.folder,metadata:ds.meta,operations:replay,query:nativeQuery},parameters:{...parameters,epsg},output:{directory}},{stateDir,onEvent:event=>{if(event.type==='progress')job.progress=event;}});
        const result=await task.promise;if(job.status==='cancelling')return;await verifySource(ds);if(job.status==='cancelling')return;
        job.result={...result,sourceRevision:ds.revision,operationSignature:createHash('sha256').update(JSON.stringify(operations)).digest('hex'),query,parameters};
        await fs.writeFile(path.join(directory,'manifest.json'),JSON.stringify(job.result,null,2));if(job.status!=='cancelling')job.status='succeeded';
      }catch(error){if(job.status!=='cancelling'){job.status='failed';job.error=error.message;}}
      finally{if(job.status==='cancelling')job.status='cancelled';if(job.status!=='succeeded')await fs.rm(directory,{recursive:true,force:true});job.finishedAt=Date.now();release();}})();
      return publicJob(job);
    },
    async page(ds,id,offset){
      const job=get(ds,id);if(!Number.isSafeInteger(offset)||offset<0||offset>job.result.occupiedTiles)throw Error('无效的栅格分页');
      const length=Math.min(50,job.result.occupiedTiles-offset),buffer=Buffer.alloc(length*24),file=await fs.open(path.join(job.directory,'tiles.bin'),'r');try{if((await file.read(buffer,0,buffer.length,offset*24)).bytesRead!==buffer.length)throw Error('Truncated raster page');}finally{await file.close();}
      return {offset,total:job.result.occupiedTiles,rows:Array.from({length},(_,i)=>({tile:Number(buffer.readBigUInt64LE(i*24)),min:Number.isFinite(buffer.readDoubleLE(i*24+8))?buffer.readDoubleLE(i*24+8):null,max:Number.isFinite(buffer.readDoubleLE(i*24+16))?buffer.readDoubleLE(i*24+16):null}))};
    },
    async preview(ds,id,tile){
      const job=get(ds,id),grid=job.result.grid;if(!Number.isSafeInteger(tile)||tile<0||tile>=grid.tiles)throw Error('无效的栅格分页');
      return fs.readFile(path.join(job.directory,'preview',tile+'.f32'));
    },
    file(ds,id,product){const job=get(ds,id);if(!job.result.products.some(p=>p.product===product))throw Error('栅格成果不存在');return path.join(job.directory,product+'.tif');},
    async export(ds,id,destination){
      const source=get(ds,id);if(typeof destination!=='string'||!path.isAbsolute(destination))throw Error('请选择新的绝对输出目录');const directory=path.resolve(destination);await fs.access(path.dirname(directory));
      await fs.lstat(directory).then(()=>{throw Error('目标已存在，请选择新的输出目录');},e=>{if(e.code!=='ENOENT')throw e;});
      const staging=await fs.mkdtemp(path.join(path.dirname(directory),'.sceneloom-raster-')),controller=new AbortController();
      const job={id:randomUUID(),status:'running',title:'导出栅格成果',toolId:'builtin.raster-export',source:ds.folder,startedAt:Date.now(),log:'',engineTask:{cancel:async()=>controller.abort()}};jobs.set(job.id,job);exports.add(job);
      job.completion=(async()=>{let reserved=false,published=false;try{
        for(const name of ['manifest.json',...source.result.products.map(p=>p.file)]){await pipeline(createReadStream(path.join(source.directory,name)),createWriteStream(path.join(staging,name),{flags:'wx'}),{signal:controller.signal});}
        controller.signal.throwIfAborted();await fs.mkdir(directory);reserved=true;controller.signal.throwIfAborted();await fs.rename(staging,path.join(directory,'results'));published=true;
        if(controller.signal.aborted){await fs.rm(path.join(directory,'results'),{recursive:true,force:true});published=false;controller.signal.throwIfAborted();}
        job.result={directory:path.join(directory,'results'),products:source.result.products};job.status='succeeded';
      }catch(error){job.status=controller.signal.aborted?'cancelled':'failed';if(job.status==='failed')job.error=error.message;}
      finally{await fs.rm(staging,{recursive:true,force:true});if(reserved&&!published)await fs.rmdir(directory).catch(()=>{});job.finishedAt=Date.now();exports.delete(job);}})();return publicJob(job);
    },
    async close(){for(const job of [...owned.values(),...exports])if(job.status==='running'){job.status='cancelling';await job.engineTask.cancel();}await Promise.allSettled([...owned.values(),...exports].map(job=>job.completion));for(const job of owned.values())await fs.rm(job.directory,{recursive:true,force:true});},
  };
}
