import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {startTestServer} from '../helpers/server.mjs';
import {edit} from '../../src/pointcloud/worker.js';
import {predicate} from '../helpers/point-query.mjs';

async function fixture(folder){
  await fs.mkdir(folder);const points=[];
  for(let z=0;z<3;z++)for(let y=0;y<9;y++)for(let x=0;x<9;x++)points.push([x*.2-1,y*.2-1,z*.2,2]);
  points.push([-.5,-.5,.2,2],[-.5,-.5,.2,2],[8,9,9,2],[-9,-8,8,2],[.5,.5,.5,7]);
  const counts=[101,points.length-101],chunks=counts.map((n,node)=>{const b=Buffer.alloc(n*13);for(let i=0;i<n;i++){const p=points[i+(node?101:0)];for(let k=0;k<3;k++)b.writeInt32LE(Math.round(p[k]*100),i*13+k*4);b[i*13+12]=p[3];}return b;});
  const hierarchy=Buffer.alloc(44);hierarchy[0]=0;hierarchy[1]=1;hierarchy.writeUInt32LE(counts[0],2);hierarchy.writeBigUInt64LE(BigInt(chunks[0].length),14);hierarchy[22]=1;hierarchy.writeUInt32LE(counts[1],24);hierarchy.writeBigUInt64LE(BigInt(chunks[0].length),28);hierarchy.writeBigUInt64LE(BigInt(chunks[1].length),36);
  const metadata={version:'2.0',encoding:'UNCOMPRESSED',name:'Denoise fixture',points:points.length,scale:[.01,.01,.01],offset:[1000000,2000000,0],boundingBox:{min:[999984,1999984,-16],max:[1000016,2000016,16]},hierarchy:{firstChunkSize:44},attributes:[{name:'position',type:'int32',size:12,numElements:3,min:[999991,1999992,0],max:[1000008,2000009,9]},{name:'classification',type:'uint8',size:1,numElements:1}]};
  await fs.writeFile(path.join(folder,'metadata.json'),JSON.stringify(metadata));await fs.writeFile(path.join(folder,'hierarchy.bin'),hierarchy);await fs.writeFile(path.join(folder,'octree.bin'),Buffer.concat(chunks));return {points,counts,chunks,metadata};
}
async function wait(service,route){for(let i=0;i<500;i++){const job=await service.api(route);if(!['running','cancelling'].includes(job.status))return job;await new Promise(resolve=>setTimeout(resolve,15));}throw Error('Denoise timeout');}
test('exact bounded SOR/radius agree with brute force across LODs, blocks, duplicates; masks survive edit, save, backup and full export',async()=>{
  const service=await startTestServer();
  try{
    const folder=path.join(service.home,'cloud'),data=await fixture(folder),ds=(await service.api('/open',{path:folder})).dataset,base='/datasets/'+ds.id;
    const input={sourceRevision:ds.revision,operations:[],query:{version:1,invert:false},categories:[2],coordinates:{kind:'local',linearUnit:'m'},parameters:{method:'sor',k:8,alpha:1,memoryMiB:64,leafPoints:64}};
    const run=async value=>{const j=await service.api(base+'/denoise',value),result=await wait(service,base+'/denoise/'+j.id+'/result');assert.equal(result.status,'succeeded',result.error);return result;};
    const first=await run(input);assert.ok(first.summary.indexBranches>1);assert.equal(first.summary.sourceScans,1);
    const candidates=async result=>{const found=[];for(let n=0;n<2;n++){const ref=result.selection.mask,response=await fetch(service.url+`/api/datasets/${ds.id}/point-masks/${ref.assetId}/${n?'r0':'r'}?hash=${ref.manifestHash}&count=${data.counts[n]}`);assert.ok([200,204].includes(response.status));const bytes=new Uint8Array(await response.arrayBuffer());for(let i=0;i<data.counts[n];i++)if(bytes[i>>>3]&(1<<(i&7)))found.push((n?101:0)+i);}return found;};
    const neighbors=data.points.map((p,i)=>({...p,index:i})).filter(p=>p[3]===2);
    const distances=neighbors.map(p=>neighbors.filter(q=>q.index!==p.index).map(q=>Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2])).sort((a,b)=>a-b).slice(0,7).reduce((a,b)=>a+b,0)/7);
    const mean=distances.reduce((a,b)=>a+b,0)/distances.length,std=Math.sqrt(distances.reduce((s,v)=>s+(v-mean)**2,0)/distances.length);
    assert.ok(Math.abs(first.summary.mean-mean)<1e-12);assert.ok(Math.abs(first.summary.stddev-std)<1e-12);
    const expected=neighbors.filter((_,i)=>distances[i]>mean+std).map(p=>p.index);assert.deepEqual(await candidates(first),expected);
    const second=await run({...input,parameters:{...input.parameters,leafPoints:128,memoryMiB:128}});assert.deepEqual(await candidates(second),expected);
    const cached=await run({...input,reuseJobId:first.id,parameters:{...input.parameters,alpha:2}});assert.equal(cached.cached,true);assert.deepEqual(await candidates(cached),neighbors.filter((_,i)=>distances[i]>mean+2*std).map(p=>p.index));
    const radius=await run({...input,parameters:{...input.parameters,method:'radius',radius:.3,minNeighbors:3}});
    assert.deepEqual(await candidates(radius),neighbors.filter(p=>neighbors.filter(q=>q.index!==p.index&&Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2])<=.3).length<3).map(p=>p.index));
    const scoped=await run({...input,query:{version:1,invert:false,selection:predicate('coordinate.X','double','lt',999999.5)},parameters:{...input.parameters,method:'radius',radius:.3,minNeighbors:3}});
    assert.equal(scoped.summary.neighborPoints,neighbors.length);assert.deepEqual(await candidates(scoped),(await candidates(radius)).filter(i=>data.points[i][0]<-.5));
    const sparse=await run({...input,categories:[7],parameters:{...input.parameters,k:8}});assert.equal(sparse.summary.insufficientNeighbors,1);assert.equal(sparse.summary.candidates,0);
    const removed=await run({...input,operations:[{id:'remove',type:'delete',invert:false,selection:predicate('coordinate.X','double','lt',999995)}]});assert.equal(removed.summary.neighborPoints,neighbors.length-1);
    await assert.rejects(service.api(base+'/denoise/'+first.id+'/accept',{...input,categories:null}),/改变/);await service.api(base+'/denoise/'+first.id+'/accept',input);
    const command={id:'noise',type:'classify',category:7,invert:false,selection:first.selection};
    const ref=first.selection.mask,response=await fetch(service.url+`/api/datasets/${ds.id}/point-masks/${ref.assetId}/r0?hash=${ref.manifestHash}&count=${data.counts[1]}`),mask=new Uint8Array(await response.arrayBuffer());
    const positions=new Float32Array(data.counts[1]*3),categories=new Uint8Array(data.counts[1]);for(let i=0;i<categories.length;i++){const p=data.points[101+i];positions.set(p.slice(0,3),i*3);categories[i]=p[3];}
    const worker=edit(positions,categories,[command],null,null,null,{pointLabels:{[ref.assetId]:mask}});assert.equal([...worker.effective].filter((v,i)=>v===7&&categories[i]!==7).length,expected.filter(i=>i>=101).length);
    const session={...ds.session,sourceRevision:ds.revision,operations:[command],cursor:1};await service.api(base+'/save',{ ...session, baseToken:ds.editToken });const backup=await service.api(base+'/backup',{directory:path.join(service.home,'backup')});const restored=(await service.api('/open',{path:backup.path})).dataset;
    assert.deepEqual(restored.session.operations[0].selection,first.selection);
    const file=path.join(service.home,'noise.csv'),job=await service.api('/datasets/'+restored.id+'/export',{file,sourceRevision:restored.revision,operations:[command],cursor:1});assert.equal((await wait(service,'/jobs/'+job.id)).status,'succeeded');
    const rows=(await fs.readFile(file,'utf8')).trim().split('\r\n').slice(1);assert.equal(rows.filter(line=>line.split(',')[3]==='7').length,expected.length+1);
    const deletedJob=await service.api(base+'/export',{file:path.join(service.home,'deleted.csv'),sourceRevision:ds.revision,operations:[{...command,type:'delete'}],cursor:1});const deletedResult=await wait(service,'/jobs/'+deletedJob.id);assert.equal(deletedResult.result.points,data.points.length-expected.length);
    const restoredMask=path.join(path.dirname(backup.path),'attributes',ref.assetId,'r0.mask');const corrupt=await fs.readFile(restoredMask);corrupt[0]^=1;await fs.writeFile(restoredMask,corrupt);
    await assert.rejects(service.api('/datasets/'+restored.id+'/export',{file:path.join(service.home,'corrupt.csv'),sourceRevision:restored.revision,operations:[command],cursor:1}),/changed/);
    const cancelled=await service.api(base+'/denoise',input);await service.api(base+'/denoise/'+cancelled.id+'/cancel',{});assert.equal((await wait(service,base+'/denoise/'+cancelled.id+'/result')).status,'cancelled');
  }finally{await service.close();}
});
