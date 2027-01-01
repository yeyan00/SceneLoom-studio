import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {startTestServer} from '../helpers/server.mjs';
import {queryFixture,predicate} from '../helpers/point-query.mjs';

async function wait(service,id) {
  for(let i=0;i<300;i++) {
    const job=await service.api('/jobs/'+id);
    if(!['running','cancelling'].includes(job.status)){assert.equal(job.status,'succeeded',job.error);return job.result;}
    await new Promise(resolve=>setTimeout(resolve,20));
  }
  throw Error('Export timed out');
}
test('range exports scan every LOD, freeze effective predicates and preserve exact CSV integers, source coordinates and empty reports',async()=>{
  const service=await startTestServer();
  try {
    const folder=path.join(service.home,'cloud');await fs.mkdir(folder);
    const {metadata,raw}=queryFixture(),records=[];
    for(let i=0;i<4;i++){const record=Buffer.from(raw.slice(0));record.writeInt32LE(123456789+i,0);record.writeBigUInt64LE(9007199254740995n+BigInt(i),25);records.push(record);}
    Object.assign(metadata,{version:'2.0',encoding:'UNCOMPRESSED',name:'Exact source',points:4,boundingBox:{min:metadata.offset,max:metadata.offset.map(v=>v+20000)},hierarchy:{firstChunkSize:44}});
    metadata.attributes[0].min=[1012345.6789,2000000.002,50.003];metadata.attributes[0].max=[1012345.6792,2000000.002,50.003];
    const hierarchy=Buffer.alloc(44);hierarchy[0]=0;hierarchy[1]=1;hierarchy.writeUInt32LE(1,2);hierarchy.writeBigUInt64LE(41n,14);
    hierarchy[22]=1;hierarchy.writeUInt32LE(3,24);hierarchy.writeBigUInt64LE(41n,28);hierarchy.writeBigUInt64LE(123n,36);
    await fs.writeFile(path.join(folder,'metadata.json'),JSON.stringify(metadata));await fs.writeFile(path.join(folder,'hierarchy.bin'),hierarchy);await fs.writeFile(path.join(folder,'octree.bin'),Buffer.concat(records));
    const ds=(await service.api('/open',{path:folder})).dataset,route='/datasets/'+ds.id+'/export';
    const operations=[{id:'classify',type:'classify',category:42,invert:false,selection:predicate('serial','uint64','ge','9007199254740996')},
      {id:'delete',type:'delete',invert:false,selection:predicate('serial','uint64','eq','9007199254740997')}];
    const section={version:1,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,-12345.6789,0,0,1],a:[-.5,0],b:[.5,0],width:.1,aspect:1,scale:10,displacement:0};
    const query={version:1,invert:false,selection:predicate('classification','uint8','eq',42),rangeSelection:{kind:'section',version:1,section},hiddenClasses:[]};
    const file=path.join(service.home,'exact.csv');
    const input={sourceRevision:ds.revision,operations,cursor:2,file,query,section};
    const job=await service.api(route,input);query.hiddenClasses.push(42);
    const result=await wait(service,job.id);assert.equal(result.points,2);assert.equal(result.scannedPoints,4);assert.equal(result.nodes,2);
    const lines=(await fs.readFile(file,'utf8')).replace(/^\uFEFF/,'').trim().split('\r\n');
    const headers=lines[0].replaceAll('"','').split(','),rows=lines.slice(1).map(line=>line.split(','));
    assert.equal(rows[0][headers.indexOf('serial')],'9007199254740996');assert.equal(rows[1][headers.indexOf('serial')],'9007199254740998');
    assert.equal(Number(rows[0][0]),1012345.679);assert.equal(rows[0][headers.indexOf('missing')],'');assert.ok(Math.abs(Number(rows[0][headers.indexOf('s')])-5.001)<1e-8);
    assert.deepEqual(result.query.hiddenClasses,[]);assert.equal(result.classes['42'],2);
    // This child stores points outside its nominal octree cell. A long edit
    // list must use the actual point extents, preserving command order.
    const brush = {kind:'brush',version:1,matrix:section.matrix,viewport:[100,100],samples:[[50,50,5]]};
    const edits = Array.from({length:18},(_,i)=>({id:'miss'+i,type:'delete',invert:false,
      selection:{...brush,samples:[[10,10,5]]}}));
    edits.push({id:'paint',type:'classify',category:42,invert:false,selection:brush}, operations[1]);
    const longJob=await service.api(route,{...input,operations:edits,cursor:edits.length,
      file:path.join(service.home,'long.csv'),query:{...query,hiddenClasses:[]}});
    const longResult=await wait(service,longJob.id);
    assert.equal(longResult.points,3);
    assert.equal(longResult.classes['42'],3);
    const exported=path.join(service.home,'range.las');
    const lasJob=await service.api(route,{...input,file:exported,query:{...query,hiddenClasses:[]}});await wait(service,lasJob.id);
    const las=await fs.readFile(exported);assert.equal(las.readBigUInt64LE(247),2n);const at=las.readUInt32LE(96),stride=las.readUInt16LE(105);assert.equal(las.readInt32LE(at),123456790);assert.equal(las.readInt32LE(at+stride),123456792);
    const lazJob=await service.api(route,{...input,file:path.join(service.home,'range.laz'),query:{...query,hiddenClasses:[]}});
    const lazResult=await wait(service,lazJob.id);assert.equal(lazResult.format,'laz');assert.equal(lazResult.points,2);
    const empty=path.join(service.home,'empty.laz'),emptyJob=await service.api(route,{...input,file:empty});
    const skipped=await wait(service,emptyJob.id);assert.equal(skipped.skipped,true);await assert.rejects(fs.access(empty));
    const report=JSON.parse(await fs.readFile(skipped.reportFile,'utf8'));assert.equal(report.skipReason,'empty-range');assert.equal(report.skipped,true);
    const inverse=await service.api(route,{...input,file:path.join(service.home,'inverse.csv'),query:{version:1,invert:true,selection:predicate('missing','double','eq',0)}});
    assert.equal((await wait(service,inverse.id)).skipped,true);
    await assert.rejects(service.api(route,{...input,file:path.join(service.home,'bad.csv'),query:{version:2,invert:false}}));
    await assert.rejects(service.api(route,input));
  }finally{await service.close();}
});
