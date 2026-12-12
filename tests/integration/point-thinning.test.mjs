import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {startTestServer} from '../helpers/server.mjs';
import {queryFixture,predicate} from '../helpers/point-query.mjs';
import {engineTask} from '../../server/engine/client.mjs';

async function wait(service,id){for(let i=0;i<1000;i++){const job=await service.api('/jobs/'+id);if(!['running','cancelling'].includes(job.status))return job;await new Promise(resolve=>setTimeout(resolve,15));}throw Error('Thinning timed out');}
async function fixture(folder,positions){
  await fs.mkdir(folder);const {metadata,raw}=queryFixture();metadata.scale=[.1,.1,.1];metadata.offset=[1000000,2000000,50];
  const records=positions.map((p,i)=>{const bytes=Buffer.from(new Uint8Array(raw));p.slice(0,3).forEach((v,k)=>bytes.writeInt32LE(Math.round(v*10),k*4));bytes[12]=p[3]??2;bytes.writeBigUInt64LE(9007199254740995n+BigInt(i),25);return bytes;});
  Object.assign(metadata,{version:'2.0',encoding:'UNCOMPRESSED',points:records.length,boundingBox:{min:[999990,1999990,40],max:[1000010,2000010,60]},hierarchy:{firstChunkSize:44}});
  const split=Math.floor(records.length/2),h=Buffer.alloc(44);h[0]=0;h[1]=1;h.writeUInt32LE(split,2);h.writeBigUInt64LE(BigInt(split*41),14);h[22]=1;h.writeUInt32LE(records.length-split,24);h.writeBigUInt64LE(BigInt(split*41),28);h.writeBigUInt64LE(BigInt((records.length-split)*41),36);
  await fs.writeFile(path.join(folder,'metadata.json'),JSON.stringify(metadata));await fs.writeFile(path.join(folder,'hierarchy.bin'),h);await fs.writeFile(path.join(folder,'octree.bin'),Buffer.concat(records));return metadata;
}
async function csv(file){const [header,...rows]=(await fs.readFile(file,'utf8')).replace(/^\uFEFF/,'').trim().split('\r\n').map(line=>line.replaceAll('"','').split(','));return rows.map(row=>Object.fromEntries(header.map((name,k)=>[name,row[k]])));}
function retained(node,index,seed,ratio){
  const bytes=Buffer.alloc(12);bytes.writeBigUInt64LE(BigInt(index));bytes.writeUInt32LE(seed,8);const u64=v=>BigInt.asUintN(64,v);let h=14695981039346656037n;
  for(const b of Buffer.concat([Buffer.from(node+'\0'),bytes]))h=u64((h^BigInt(b))*1099511628211n);
  h=u64((h^(h>>30n))*0xbf58476d1ce4e5b9n);h=u64((h^(h>>27n))*0x94d049bb133111ebn);h^=h>>31n;return Number(h>>11n)/2**53<ratio;
}
test('thinning freezes source identities, selects global cross-LOD voxel representatives, preserves exact attributes/edits and handles groups, empty/cancel/conflict',async()=>{
  const service=await startTestServer();
  try{
    const folder=path.join(service.home,'cloud');await fixture(folder,[[.1,.5,.5],[.5,.5,.5],[-.5,.5,.5],[.5,.5,.5],[.6,.5,.5,5],[1,.5,.5],[.4,.5,.5]]);
    const ds=(await service.api('/open',{path:folder})).dataset,base='/datasets/'+ds.id,input={sourceRevision:ds.revision,operations:[],cursor:0};let serial=0;
    const run=async extra=>{const file=path.join(service.home,'out'+serial+++'.csv'),created=await service.api(base+'/export',{...input,file,...extra}),job=await wait(service,created.id);assert.equal(job.status,'succeeded',job.error);return {file,result:job.result};};
    const voxel={version:1,method:'voxel',size:1,origin:[0,0,0],memoryMiB:64},first=await run({thinning:voxel}),rows=await csv(first.file);
    assert.equal(first.result.points,3);assert.equal(first.result.nodes,2);assert.deepEqual(rows.map(row=>row.serial),['9007199254740997','9007199254740996','9007199254741000']);assert.equal(rows[1].X,'1000000.5');assert.equal(rows[1]['gps-time'],'1000000000.125');assert.equal(rows[1].sampleID,'30000001');assert.equal(rows[1].missing,'');
    assert.deepEqual(first.result.thinning.parameters,voxel);assert.equal(first.result.thinning.inputPoints,7);await assert.rejects(fs.access(path.join(path.dirname(first.file),'.thinning')));
    const operations=[{id:'class',type:'classify',category:42,invert:false,selection:predicate('serial','uint64','eq','9007199254740998')},{id:'delete',type:'delete',invert:false,selection:predicate('serial','uint64','eq','9007199254740996')}];
    const edited=await run({operations,cursor:2,thinning:voxel,query:{version:1,invert:false,selection:predicate('classification','uint8','eq',42)}});assert.equal(edited.result.points,1);assert.equal((await csv(edited.file))[0].serial,'9007199254740998');assert.equal((await csv(edited.file))[0].classification,'42');
    const alternate=await run({thinning:{...voxel,origin:[.5,0,0]}});assert.notDeepEqual((await csv(alternate.file)).map(row=>row.serial),rows.map(row=>row.serial));
    const random={version:1,method:'random',ratio:.5,seed:42},a=await run({thinning:random}),b=await run({thinning:random}),c=await run({thinning:{...random,seed:43}});assert.equal(await fs.readFile(a.file,'utf8'),await fs.readFile(b.file,'utf8'));assert.notEqual(await fs.readFile(a.file,'utf8'),await fs.readFile(c.file,'utf8'));
    assert.deepEqual((await csv(a.file)).map(row=>row.serial),Array.from({length:7},(_,i)=>i).filter(i=>retained(i<3?'r':'r0',i<3?i:i-3,42,.5)).map(i=>(9007199254740995n+BigInt(i)).toString()));
    const zero=await run({thinning:{...random,ratio:0}});assert.equal(zero.result.skipReason,'empty-after-thinning');await assert.rejects(fs.access(zero.file));const full=await run({thinning:{...random,ratio:1}});assert.equal(full.result.points,7);
    const las=await run({file:path.join(service.home,'thin.las'),thinning:voxel}),bytes=await fs.readFile(path.join(service.home,'thin.las')),at=bytes.readUInt32LE(96),stride=bytes.readUInt16LE(105);assert.equal(las.result.points,3);assert.equal(bytes.readInt32LE(at),-5);assert.equal(bytes.readInt32LE(at+stride),5);assert.equal(bytes.readBigUInt64LE(at+stride+40),9007199254740996n);
    assert.equal((await run({file:path.join(service.home,'thin.laz'),thinning:voxel})).result.points,3);
    const grouped=await wait(service,(await service.api(base+'/batch-export',{...input,directory:path.join(service.home,'batch'),batch:{groupBy:'classification',format:'csv',prefix:'class'},thinning:voxel})).id);assert.equal(grouped.status,'succeeded',grouped.error);assert.equal(grouped.result.sourceScans,1);assert.deepEqual(grouped.result.outputs.map(row=>row.points),[3,1]);
    const batchRandom=await wait(service,(await service.api(base+'/batch-export',{...input,directory:path.join(service.home,'batch-random'),batch:{groupBy:'classification',format:'csv',prefix:'class'},thinning:random})).id);assert.equal(batchRandom.status,'succeeded',batchRandom.error);let groupedRows=[];for(const row of batchRandom.result.outputs)if(!row.skipped)groupedRows.push(...await csv(path.join(batchRandom.result.directory,row.file)));assert.deepEqual(groupedRows.map(row=>row.serial).sort(),(await csv(a.file)).map(row=>row.serial).sort());
    const section={version:1,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],a:[-2,0],b:[2,0],width:1,aspect:1,scale:1,displacement:0},slices=await wait(service,(await service.api(base+'/batch-export',{...input,section,directory:path.join(service.home,'slices'),batch:{groupBy:'sections',format:'csv',prefix:'slice',start:0,end:1,step:1,width:2},thinning:voxel})).id);assert.equal(slices.status,'succeeded',slices.error);assert.deepEqual(slices.result.outputs.map(row=>row.points),[3,3]);assert.equal(slices.result.thinning.retainedPoints,6);
    for(const invalid of [{...voxel,size:0},{...random,seed:-1},{...random,ratio:2},{version:2,method:'none'}])await assert.rejects(run({thinning:invalid}),/抽稀/);
    await assert.rejects(run({file:first.file,thinning:voxel}),/存在/);
    const invalidGridFile=path.join(service.home,'invalid-grid.csv'),invalidGrid=await service.api(base+'/export',{...input,file:invalidGridFile,thinning:{...voxel,size:1e-15}});assert.equal((await wait(service,invalidGrid.id)).status,'failed');await assert.rejects(fs.access(invalidGridFile));
    const cancelledFile=path.join(service.home,'cancel.csv'),job=await service.api(base+'/export',{...input,file:cancelledFile,thinning:voxel});await service.api('/jobs/'+job.id+'/cancel',{});assert.equal((await wait(service,job.id)).status,'cancelled');await assert.rejects(fs.access(cancelledFile));
    for(let i=0;i<100&&(await fs.readdir(service.home)).some(n=>n.startsWith('.sceneloom-'));i++)await new Promise(resolve=>setTimeout(resolve,15));assert.ok(!(await fs.readdir(service.home)).some(n=>n.startsWith('.sceneloom-')));
  }finally{await service.close();}
});
test('voxel external runs merge globally and produce identical representatives with different memory budgets',async()=>{
  const service=await startTestServer();
  try{
    const folder=path.join(service.home,'many');await fs.mkdir(folder);const count=300000,raw=Buffer.alloc(count*12);for(let i=0;i<count;i++){raw.writeInt32LE(i%2?-5:-4,i*12);raw.writeInt32LE(5,i*12+4);raw.writeInt32LE(5,i*12+8);}
    const metadata={version:'2.0',encoding:'UNCOMPRESSED',points:count,scale:[.1,.1,.1],offset:[0,0,0],boundingBox:{min:[-1,0,0],max:[0,1,1]},hierarchy:{firstChunkSize:22},attributes:[{name:'position',type:'int32',size:12,numElements:3}]},h=Buffer.alloc(22);h[0]=1;h.writeUInt32LE(count,2);h.writeBigUInt64LE(BigInt(raw.length),14);
    await fs.writeFile(path.join(folder,'metadata.json'),JSON.stringify(metadata));await fs.writeFile(path.join(folder,'hierarchy.bin'),h);await fs.writeFile(path.join(folder,'octree.bin'),raw);
    const outputs=[];for(const memoryMiB of [64,128]){const file=path.join(service.home,memoryMiB+'.csv'),result=await engineTask('pointcloud.export',{input:{folder,metadata,operations:[]},parameters:{format:'csv',thinning:{version:1,method:'voxel',size:1,origin:[0,0,0],memoryMiB}},output:{file}},{stateDir:path.join(service.home,'native')}).promise;assert.equal(result.points,1);assert.equal(result.thinning.inputPoints,count);assert.equal(result.scannedPoints,count);assert.ok(result.thinning.sortRuns>1);outputs.push(await fs.readFile(file,'utf8'));await assert.rejects(fs.access(path.join(service.home,'.thinning')));}
    assert.equal(outputs[0],outputs[1]);assert.match(outputs[0],/-0.5,0.5,0.5/);
    const cancelledFile=path.join(service.home,'cancel-merge.csv');let task,mergeSeen=false;task=engineTask('pointcloud.export',{input:{folder,metadata,operations:[]},parameters:{format:'csv',thinning:{version:1,method:'voxel',size:1,origin:[0,0,0],memoryMiB:64}},output:{file:cancelledFile}},{stateDir:path.join(service.home,'native'),onEvent:event=>{if(event.phase==='merge-voxels'){mergeSeen=true;task.cancel();}}});await assert.rejects(task.promise,/cancelled/i);assert.ok(mergeSeen);await assert.rejects(fs.access(cancelledFile));await assert.rejects(fs.access(path.join(service.home,'.thinning')));
  }finally{await service.close();}
});
