import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { queryFixture, predicate } from '../helpers/point-query.mjs';
import { projectRoot } from '../helpers/server.mjs';
test('native predicate replay matches exact JS source, integer, extra attribute and missing-value semantics',async()=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'sceneloom-query-'));
  try{
    const {metadata,raw}=queryFixture();Object.assign(metadata,{version:'2.0',encoding:'UNCOMPRESSED',points:1,boundingBox:{min:metadata.offset,max:metadata.offset.map(v=>v+20000)},hierarchy:{firstChunkSize:22}});
    const hierarchy=Buffer.alloc(22);hierarchy[0]=1;hierarchy.writeUInt32LE(1,2);hierarchy.writeBigUInt64LE(BigInt(raw.byteLength),14);
    await fs.writeFile(path.join(home,'metadata.json'),JSON.stringify(metadata));await fs.writeFile(path.join(home,'hierarchy.bin'),hierarchy);await fs.writeFile(path.join(home,'octree.bin'),Buffer.from(raw));
    const operations=[
      {type:'classify',category:42,selection:predicate('serial','uint64','eq','9007199254740995'),invert:false},
      {type:'delete',selection:predicate('missing','double','eq',0),invert:true},
      {type:'classify',category:43,selection:predicate('coordinate.X','double','eq',1012345.6789),invert:false},
    ];
    const file=path.join(home,'out.las'),resultFile=path.join(home,'result.json'),request=path.join(home,'request.json');
    await fs.writeFile(request,JSON.stringify({protocolVersion:1,algorithm:'pointcloud.export',input:{folder:home,operations},parameters:{format:'las'},output:{file},resultFile}));
    const process=spawnSync(path.join(projectRoot,'build/engine-runtime/algorithms/pointcloud.export/bin/SceneLoom-PointCloud.exe'),['--request',request],{encoding:'utf8',windowsHide:true});
    assert.equal(process.status,0,process.stdout+process.stderr);
    const result=JSON.parse(await fs.readFile(resultFile,'utf8'));assert.equal(result.points,1);assert.equal(result.classes['43'],1);
    const las=await fs.readFile(file),at=las.readUInt32LE(96);assert.equal(las.readUInt32LE(at+36),30000001);
    const localX=123456789*.0001;
    const section={version:1,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,-localX,0,0,1],a:[-.5,0],b:[.5,0],width:.1,aspect:1,scale:10,displacement:0};
    const request2=JSON.parse(await fs.readFile(request,'utf8'));request2.output.file=path.join(home,'section.las');request2.resultFile=path.join(home,'section.json');
    request2.input.operations.push({type:'classify',category:44,invert:false,selection:{kind:'section',version:1,section,polygon:[[4,50],[6,50],[6,51],[4,51]]}});
    await fs.writeFile(request,JSON.stringify(request2));
    const second=spawnSync(path.join(projectRoot,'build/engine-runtime/algorithms/pointcloud.export/bin/SceneLoom-PointCloud.exe'),['--request',request],{encoding:'utf8',windowsHide:true});
    assert.equal(second.status,0,second.stdout+second.stderr);assert.equal(JSON.parse(await fs.readFile(request2.resultFile,'utf8')).classes['44'],1);
    request2.input.operations.push({type:'classify',category:45,invert:false,selection:{kind:'section',version:1,section,brush:{kind:'brush',version:1,matrix:[.1,0,0,0,0,0,0,0,0,1,0,0,0,0,0,1],viewport:[100,100],samples:[[75,49.85,1]]}}});
    request2.output.file=path.join(home,'brush.csv');request2.parameters.format='csv';await fs.writeFile(request,JSON.stringify(request2));
    const third=spawnSync(path.join(projectRoot,'build/engine-runtime/algorithms/pointcloud.export/bin/SceneLoom-PointCloud.exe'),['--request',request],{encoding:'utf8',windowsHide:true});
    assert.equal(third.status,0,third.stdout+third.stderr);assert.equal(JSON.parse(await fs.readFile(request2.resultFile,'utf8')).classes['45'],1);
  }finally{await fs.rm(home,{recursive:true,force:true});}
});
