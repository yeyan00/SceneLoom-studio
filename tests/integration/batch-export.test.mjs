import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {startTestServer} from '../helpers/server.mjs';
import {createForestFixture} from '../fixtures/generate.mjs';
import {predicate,queryFixture} from '../helpers/point-query.mjs';

async function wait(service,id){for(let i=0;i<500;i++){const job=await service.api('/jobs/'+id);if(!['running','cancelling'].includes(job.status)){assert.equal(job.status,'succeeded',job.error);return job.result;}await new Promise(resolve=>setTimeout(resolve,15));}throw Error('Batch export timed out');}
test('single-scan class/section batches preserve effective fields, half-open boundaries, empty slices, overlap and exclusive directory publication',async()=>{
  const service=await startTestServer();
  try{
    const source=await createForestFixture(path.join(service.home,'forest')),ds=(await service.api('/open',{path:source})).dataset,base='/datasets/'+ds.id;
    const operations=[{id:'class',type:'classify',category:42,invert:false,selection:predicate('classification','uint8','eq',2)}];
    const input={sourceRevision:ds.revision,operations,cursor:1,batch:{groupBy:'classification',format:'las',prefix:'地形'}};
    const run=async value=>wait(service,(await service.api(base+'/batch-export',value)).id);
    const classified=await run({...input,directory:path.join(service.home,'classes')});assert.equal(classified.sourceScans,1);assert.equal(classified.outputs.length,2);assert.equal(classified.outputs.reduce((sum,item)=>sum+item.points,0),ds.metadata.points);
    for(const item of classified.outputs){const bytes=await fs.readFile(path.join(classified.directory,item.file)),count=Number(bytes.readBigUInt64LE(247)),at=bytes.readUInt32LE(96),stride=bytes.readUInt16LE(105);assert.equal(count,item.points);for(let i=0;i<count;i++)assert.equal(bytes[at+i*stride+16],item.file.includes('_42.')?42:5);}
    const section={version:1,matrix:[.1,0,0,0,0,.1,0,0,0,0,1,0,0,0,0,1],a:[0,0],b:[2,0],width:.1,aspect:1,scale:10,displacement:0};
    const batch={groupBy:'sections',format:'csv',prefix:'slice',start:0,end:12,step:1,width:1};
    const slices=await run({...input,section,batch,directory:path.join(service.home,'slices')});assert.equal(slices.sourceScans,1);assert.equal(slices.outputs.length,13);assert.equal(slices.assignedPoints,ds.metadata.points);assert.ok(slices.outputs.filter(item=>item.skipped).length>=2);
    const raw=await fs.readFile(path.join(source,'octree.bin')),expected=new Array(13).fill(0);for(let at=0;at<raw.length;at+=13){const y=raw.readInt32LE(at+4)*.01;expected[Math.floor(y+.5)]++;}
    assert.deepEqual(slices.outputs.map(item=>item.points),expected);
    const overlap=await run({...input,section,batch:{...batch,width:2},directory:path.join(service.home,'overlap')});assert.equal(overlap.overlap,true);assert.ok(overlap.assignedPoints>ds.metadata.points);
    const manifest=JSON.parse(await fs.readFile(path.join(slices.directory,'manifest.json'),'utf8'));assert.equal(manifest.batch.count,13);assert.equal(manifest.sourceRevision,ds.revision);
    await assert.rejects(service.api(base+'/batch-export',{...input,directory:path.join(service.home,'classes')}),/存在/);
    await assert.rejects(service.api(base+'/batch-export',{...input,directory:path.join(service.home,'bad'),batch:{...batch,step:0},section}),/范围/);
    const cancelledDirectory=path.join(service.home,'cancelled'),cancelled=await service.api(base+'/batch-export',{...input,directory:cancelledDirectory});
    await service.api('/jobs/'+cancelled.id+'/cancel',{});
    for(let i=0;i<500;i++){const state=await service.api('/jobs/'+cancelled.id);if(state.status==='cancelled')break;assert.equal(state.status,'cancelling');await new Promise(resolve=>setTimeout(resolve,15));}
    assert.equal((await service.api('/jobs/'+cancelled.id)).status,'cancelled');await assert.rejects(fs.access(cancelledDirectory));
    for(let i=0;i<100&&(await fs.readdir(service.home)).some(name=>name.startsWith('.sceneloom-batch-'));i++)await new Promise(resolve=>setTimeout(resolve,15));
    assert.ok(!(await fs.readdir(service.home)).some(name=>name.startsWith('.sceneloom-batch-')));
  }finally{await service.close();}
});

test('batch spools preserve every LOD, exact uint64, large integers, effective deletion and slice boundary ownership',async()=>{
  const service=await startTestServer();
  try{
    const folder=path.join(service.home,'exact');await fs.mkdir(folder);const {metadata,raw}=queryFixture();metadata.scale=[1,1,1];
    Object.assign(metadata,{version:'2.0',encoding:'UNCOMPRESSED',points:5,boundingBox:{min:metadata.offset,max:metadata.offset.map(v=>v+16)},hierarchy:{firstChunkSize:44}});
    const records=[0,1,2,3,4].map(i=>{const record=Buffer.from(new Uint8Array(raw));record.writeInt32LE(1,0);record.writeInt32LE(i,4);record.writeBigUInt64LE(9007199254740995n+BigInt(i),25);return record;});
    const h=Buffer.alloc(44);h[0]=0;h[1]=1;h.writeUInt32LE(2,2);h.writeBigUInt64LE(82n,14);h[22]=1;h.writeUInt32LE(3,24);h.writeBigUInt64LE(82n,28);h.writeBigUInt64LE(123n,36);
    await fs.writeFile(path.join(folder,'metadata.json'),JSON.stringify(metadata));await fs.writeFile(path.join(folder,'hierarchy.bin'),h);await fs.writeFile(path.join(folder,'octree.bin'),Buffer.concat(records));
    const ds=(await service.api('/open',{path:folder})).dataset,base='/datasets/'+ds.id+'/batch-export';
    const operations=[{id:'delete',type:'delete',invert:false,selection:predicate('serial','uint64','eq','9007199254740996')}];
    const input={sourceRevision:ds.revision,operations,cursor:1,batch:{groupBy:'classification',format:'csv',prefix:'exact'},directory:path.join(service.home,'grouped')};
    const result=await wait(service,(await service.api(base,input)).id);assert.equal(result.sourceNodes,2);assert.equal(result.scannedPoints,5);assert.equal(result.outputs[0].points,4);assert.equal(result.outputs[0].file,'exact_classification_2.csv');
    const csv=await fs.readFile(path.join(result.directory,result.outputs[0].file),'utf8');assert.ok(csv.includes('9007199254740999'));assert.ok(!csv.includes('9007199254740996'));assert.ok(csv.includes('30000001'));assert.ok(csv.includes('1000001'));
    const section={version:1,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],a:[0,0],b:[2,0],width:1,aspect:1,scale:1,displacement:0};
    const slices=await wait(service,(await service.api(base,{...input,operations:[],cursor:0,section,batch:{groupBy:'sections',format:'csv',prefix:'edge',start:1,end:3,step:2,width:2},directory:path.join(service.home,'boundaries')})).id);
    assert.deepEqual(slices.outputs.map(item=>item.points),[2,3]);assert.equal(slices.assignedPoints,5);
    const first=await fs.readFile(path.join(slices.directory,slices.outputs[0].file),'utf8'),second=await fs.readFile(path.join(slices.directory,slices.outputs[1].file),'utf8');
    assert.ok(!first.includes('9007199254740997'));assert.ok(second.includes('9007199254740997'));assert.ok(second.includes('9007199254740999'));
    const race=path.join(service.home,'reserved'),job=await service.api(base,{...input,directory:race});await fs.mkdir(race);await fs.writeFile(path.join(race,'keep.txt'),'external');
    for(let i=0;i<500;i++){const state=await service.api('/jobs/'+job.id);if(state.status!=='running'){assert.equal(state.status,'failed');break;}await new Promise(resolve=>setTimeout(resolve,15));}
    assert.equal(await fs.readFile(path.join(race,'keep.txt'),'utf8'),'external');await assert.rejects(fs.access(path.join(race,'results')));
  }finally{await service.close();}
});
