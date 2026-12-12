import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {startTestServer} from '../helpers/server.mjs';
import {queryFixture,predicate} from '../helpers/point-query.mjs';
import {engineTask} from '../../server/engine/client.mjs';
import {histogramSelection} from '../../shared/point-statistics.mjs';
import {validateSelection} from '../../shared/selection.mjs';

async function wait(service,id){for(let i=0;i<500;i++){const job=await service.api('/jobs/'+id);if(!['running','cancelling'].includes(job.status))return job;await new Promise(resolve=>setTimeout(resolve,15));}throw Error('Statistics timed out');}
async function fixture(folder){
  await fs.mkdir(folder);const {metadata,raw}=queryFixture();metadata.attributes.push({name:'signed',type:'int64',size:8,numElements:1});
  Object.assign(metadata,{version:'2.0',encoding:'UNCOMPRESSED',points:5,boundingBox:{min:metadata.offset,max:metadata.offset.map(v=>v+20000)},hierarchy:{firstChunkSize:44}});
  const records=Array.from({length:5},(_,i)=>{const b=Buffer.alloc(49);Buffer.from(raw).copy(b);b.writeInt32LE(123456789+i,0);b.writeBigUInt64LE(9007199254740995n+BigInt(i),25);b.writeBigInt64LE(-9007199254740999n+BigInt(i),41);b.writeDoubleLE(1e9+i*.125,17);b.writeUInt32LE(i===4?0:30000001+i,13);if(i>1)b.writeDoubleLE(i,33);return b;});
  const h=Buffer.alloc(44);h[0]=0;h[1]=1;h.writeUInt32LE(2,2);h.writeBigUInt64LE(98n,14);h[22]=1;h.writeUInt32LE(3,24);h.writeBigUInt64LE(98n,28);h.writeBigUInt64LE(147n,36);
  await fs.writeFile(path.join(folder,'metadata.json'),JSON.stringify(metadata));await fs.writeFile(path.join(folder,'hierarchy.bin'),h);await fs.writeFile(path.join(folder,'octree.bin'),Buffer.concat(records));return metadata;
}
test('full statistics preserve precise uint64/int64 extrema and histogram selection, population variance, scope, deletion, cache, CSV and cancellation',async()=>{
  const service=await startTestServer();
  try{
    const folder=path.join(service.home,'cloud');await fixture(folder);const ds=(await service.api('/open',{path:folder})).dataset,base='/datasets/'+ds.id;
    const input={sourceRevision:ds.revision,operations:[],query:{version:1,invert:false},parameters:{field:{id:'serial',type:'uint64'},bins:3}};
    const run=async value=>{const created=await service.api(base+'/statistics',value),job=await wait(service,created.id);assert.equal(job.status,'succeeded',job.error);return job;};
    const first=await run(input),r=first.result;assert.equal(r.validPoints,5);assert.equal(r.nodes,2);assert.equal(r.sourceScans,1);assert.equal(r.numeric.min,'9007199254740995');assert.equal(r.numeric.max,'9007199254740999');assert.equal(r.numeric.stddev,Math.sqrt(2));assert.deepEqual(r.histogram.map(bin=>bin.count),[2,2,1]);
    const cached=await service.api(base+'/statistics',input);assert.equal(cached.id,first.id);assert.equal(cached.cached,true);
    const csvResponse=await fetch(service.url+'/api'+base+'/statistics/'+first.id+'/csv'),csv=await csvResponse.text();assert.equal(csvResponse.status,200);assert.ok(csv.includes('9007199254740995'));assert.ok(csv.includes('population'));
    const bin=r.histogram[0],query={version:1,invert:false,selection:histogramSelection(r.field,bin)};
    const selected=await run({...input,query});assert.equal(selected.result.validPoints,2);
    const operations=[{id:'class',type:'classify',category:42,invert:false,selection:predicate('serial','uint64','ge','9007199254740997')},{id:'delete',type:'delete',invert:false,selection:predicate('serial','uint64','eq','9007199254740998')}];
    const edited=await run({...input,operations,query:{version:1,invert:false,selection:predicate('classification','uint8','eq',42)}});assert.equal(edited.result.validPoints,2);assert.equal(edited.result.deletedPoints,1);assert.deepEqual(edited.result.classes,{'42':2});assert.equal(edited.result.numeric.min,'9007199254740997');
    const signed=await run({...input,parameters:{field:{id:'signed',type:'int64'},bins:3}});assert.equal(signed.result.numeric.min,'-9007199254740999');assert.equal(signed.result.numeric.max,'-9007199254740995');assert.equal(signed.result.numeric.stddev,Math.sqrt(2));
    const missing=await run({...input,parameters:{field:{id:'missing',type:'double'},bins:2}});assert.equal(missing.result.numeric.missing,2);assert.equal(missing.result.numeric.count,3);assert.equal(missing.result.numeric.mean,3);assert.ok(Math.abs(missing.result.numeric.stddev-Math.sqrt(2/3))<1e-15);
    const gps=await run({...input,parameters:{field:{id:'gps-time',type:'double'},bins:4}});assert.equal(gps.result.numeric.mean,1e9+.25);assert.equal(gps.result.numeric.stddev,Math.sqrt(.03125));
    const coordinate=await run({...input,parameters:{field:{id:'coordinate.X',type:'double',element:0},bins:3}});assert.equal(coordinate.result.numeric.min,1012345.6789);assert.equal(coordinate.result.numeric.max,1012345.6793);
    const section={version:1,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,-12345.6789,0,0,1],a:[0,0],b:[.00025,0],width:.1,aspect:1,scale:1,displacement:0};
    const scoped=await run({...input,query:{version:1,invert:false,rangeSelection:{kind:'section',version:1,section}}});assert.equal(scoped.result.validPoints,3);
    const hidden=await run({...input,operations,query:{version:1,invert:false,hiddenClasses:[42]}});assert.equal(hidden.result.validPoints,2);assert.equal(hidden.result.deletedPoints,0);
    const classes=await run({...input,operations,parameters:{field:{id:'classification',type:'uint8'},bins:32}});for(const bin of classes.result.histogram)validateSelection(histogramSelection(classes.result.field,bin));assert.equal(classes.result.histogram.reduce((sum,b)=>sum+b.count,0),4);
    const empty=await run({...input,query:{version:1,invert:false,selection:predicate('classification','uint8','eq',255)}});assert.equal(empty.result.validPoints,0);assert.equal(empty.result.numeric.min,null);assert.deepEqual(empty.result.histogram,[]);
    await assert.rejects(service.api(base+'/statistics',{...input,parameters:{field:{id:'nope',type:'uint8'},bins:3}}),/参数/);
    const cancelled=await service.api(base+'/statistics',{...input,parameters:{...input.parameters,bins:17}});await service.api('/jobs/'+cancelled.id+'/cancel',{});assert.equal((await wait(service,cancelled.id)).status,'cancelled');
  }finally{await service.close();}
});
test('full-width integer histogram handles extremes',async()=>{
  const service=await startTestServer();
  try{
    const folder=path.join(service.home,'merge');await fs.mkdir(folder);const count=65540,stride=32,raw=Buffer.alloc(count*stride),metadata={version:'2.0',encoding:'UNCOMPRESSED',points:count,scale:[1,1,1],offset:[0,0,0],boundingBox:{min:[0,0,0],max:[1,1,1]},hierarchy:{firstChunkSize:22},attributes:[{name:'position',type:'int32',size:12,numElements:3},{name:'sampleID',type:'uint32',size:4,numElements:1},{name:'serial',type:'uint64',size:8,numElements:1},{name:'signed',type:'int64',size:8,numElements:1}]};
    for(let i=0;i<count;i++){raw.writeUInt32LE(i===count-1?1:i,i*stride+12);raw.writeBigUInt64LE(i%2?18446744073709551615n:0n,i*stride+16);raw.writeBigInt64LE(i%2?9223372036854775807n:-9223372036854775808n,i*stride+24);}
    const h=Buffer.alloc(22);h[0]=1;h.writeUInt32LE(count,2);h.writeBigUInt64LE(BigInt(raw.length),14);await fs.writeFile(path.join(folder,'metadata.json'),JSON.stringify(metadata));await fs.writeFile(path.join(folder,'hierarchy.bin'),h);await fs.writeFile(path.join(folder,'octree.bin'),raw);
    for(const [id,type,min,max]of [['serial','uint64','0','18446744073709551615'],['signed','int64','-9223372036854775808','9223372036854775807']]){
      const directory=path.join(service.home,id),task=engineTask('pointcloud.statistics',{input:{folder,metadata,operations:[]},parameters:{field:{id,type},bins:32},output:{directory}},{stateDir:path.join(service.home,'native-state')});const result=await task.promise;
      assert.equal(result.numeric.min,min);assert.equal(result.numeric.max,max);assert.equal(result.histogram.reduce((sum,b)=>sum+b.count,0),count);assert.equal(result.histogram[0].count,count/2);assert.equal(result.histogram.at(-1).count,count/2);
    }
  }finally{await service.close();}
});
