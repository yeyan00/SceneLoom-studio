import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {startTestServer} from '../helpers/server.mjs';
import {createForestFixture} from '../fixtures/generate.mjs';
import {scanPotree} from '../../server/potree-reader.mjs';
import {edit} from '../../src/pointcloud/worker.js';

async function completed(service,{id}){
  for(let i=0;i<600;i++){
    const job=await service.api('/jobs/'+id);
    if(job.status==='succeeded')return job;
    if(!['running','queued'].includes(job.status))throw Error(job.error||job.status);
    await delay(50);
  }
  throw Error('job timeout: '+id);
}

test('seeded visibility cycles: independent per-point oracle, incremental replay, recovered branches, LAS and LAZ',async t=>{
  const service=await startTestServer({requestTimeout:60000});
  t.after(()=>service.close());
  const source=await createForestFixture(path.join(service.home,'cycles'));
  const bytes=await readFile(path.join(source,'octree.bin'));
  const open=async()=> (await service.api('/open',{path:source})).dataset;
  const ds=await open(),route='/datasets/'+ds.id;
  const original=Array.from({length:bytes.length/13},(_,i)=>({
    x:bytes.readInt32LE(13*i)/100,y:bytes.readInt32LE(13*i+4)/100,z:bytes.readInt32LE(13*i+8)/100,
    c:bytes[13*i+12],deleted:false,changes:0,
  }));
  const xyz=Float32Array.from(original.flatMap(p=>[p.x,p.y,p.z])),categories=Uint8Array.from(original,p=>p.c);
  const ops=[];
  const expected=structuredClone(original);
  let seed=0x51c17,protectedHits=0,base=null,offset=0;
  const pick=n=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return Math.floor(seed*n/4294967296);};
  const box=(x,y,w,h)=>({center:[x,y,15],half:[w,h,25],angle:0});
  let baseToken=ds.editToken;
  const snapshot=(operations,cursor=operations.length)=>({baseToken,operations,cursor,sourceRevision:ds.revision});
  const verify=(state,label)=>{
    for(const [i,p] of expected.entries()){
      assert.equal(state.effective[i],p.c,`${label} class ${i}`);
      assert.equal(!!state.deleted[i],p.deleted,`${label} deleted ${i}`);
    }
  };
  for(let n=1;n<=3000;n++){
    const cx=pick(21),cy=pick(11),w=pick(7)+1.25,h=pick(4)+1.25;
    // Confine deletes to the central plot so other points survive all 3000 steps.
    const brush=n%3===0,side=n%2===0,section=n%5===0,local=n%7===0||n%701===0;
    const invert=pick(4)===0, isolated=pick(9)===0,sourceClass=pick(8);
    const hiddenClasses=isolated?Array.from({length:256},(_,i)=>i).filter(i=>i!==sourceClass):[...new Set([pick(8),pick(8),pick(8)])];
    const radius=pick(35)+12.31;
    // 10 pixels per unit; horizontal swept disk in either XY or XZ.
    const projection=side?[1/16,0,0,0,0,0,1/32,0,0,1/16,0,0,-1,-1,0,1]:[1/16,0,0,0,0,1/16,0,0,0,0,1/32,0,-1,-1,0,1];
    const center=side?cy+15:cy;
    const selection=brush?{kind:'brush',version:1,viewport:[320,320],matrix:projection,
      samples:[[(cx-w)*10,320-center*10,radius],[(cx+w)*10,320-center*10,radius]]}:
      {kind:'region',version:1,region:box(cx,cy,w,h)};
    const op={id:'round'+n,selection,invert,hiddenClasses};
    if(local)op.scope=box(10,5,6.25,4.25);
    if(section)op.rangeSelection={kind:'section',version:1,section:{version:1,matrix:[1/16,0,0,0,0,1/16,0,0,0,0,1/32,0,-1,-1,0,1],a:[-1,-.6875],b:[1,-.6875],width:4.5/16,aspect:1,scale:16,displacement:0}};
    if(n%701===0)op.type='delete';
    else Object.assign(op,{type:'classify',category:pick(8)});
    ops.push(op);
    // Independent geometry and chronology; no selection or replay helpers here.
    for(const p of expected){
      if(p.deleted||local&&(Math.abs(p.x-10)>6.25||Math.abs(p.y-5)>4.25)||section&&Math.abs(p.y-5)>2.25)continue;
      const hit=brush?Math.hypot(Math.max(0,Math.abs(p.x-cx)-w),(side?p.z:p.y)-center)*10<=radius:
        Math.abs(p.x-cx)<=w&&Math.abs(p.y-cy)<=h;
      if(hit===invert)continue;
      if(hiddenClasses.includes(p.c)){protectedHits++;continue;}
      if(op.type==='classify'){if(p.c!==op.category)p.changes++;p.c=op.category;}
      if(op.type==='delete')p.deleted=true;
    }
    if(n%50===0){
      base=edit(xyz,categories,ops.slice(offset),null,base);
      verify(base,'incremental '+n);offset=ops.length;
    }
    if(n%500===0){
      const abandoned={...op,id:'abandoned'+n,hiddenClasses:[],type:'delete'};
      await service.api(route+'/session',snapshot([...ops,abandoned],ops.length));
      const recovered=await open();assert.equal(recovered.recovered,true);
      assert.equal(recovered.session.cursor,ops.length);assert.equal(recovered.session.operations.at(-1).id,abandoned.id);
      baseToken=recovered.editToken;
      await service.api(route+'/save',snapshot(ops));
      const reopened=await open();assert.ok(!reopened.recovered);baseToken=reopened.editToken;
      assert.deepEqual(reopened.session.operations,ops);
      verify(edit(xyz,categories,reopened.session.operations),'cold '+n);
    }
  }
  const survivors=expected.filter(p=>!p.deleted),maxChanges=Math.max(...survivors.map(p=>p.changes));
  t.diagnostic(JSON.stringify({protectedHits,maxChanges,survivors:survivors.length}));
  assert.ok(maxChanges>100&&protectedHits&&survivors.length<expected.length);
  const key=(x,y,z,c)=>[Math.round(x*100),Math.round(y*100),Math.round(z*100),c].join('/');
  const wanted=survivors.map(p=>key(p.x,p.y,p.z,p.c)).sort();
  const saved=(await open()).session;
  for(const ext of ['las','laz']){
    const file=path.join(service.home,'cycles.'+ext);
    const exported=await completed(service,await service.api(route+'/export',{...snapshot(saved.operations,saved.cursor),file}));
    assert.equal(exported.result.points,survivors.length);
    const actual=[];
    if(ext==='las'){
      const las=await readFile(file);
      const stride=las.readUInt16LE(105);
      for(let i=las.readUInt32LE(96);i<las.length;i+=stride)actual.push(key(las.readInt32LE(i)/100,las.readInt32LE(i+4)/100,las.readInt32LE(i+8)/100,las[i+16]));
    }else{
      const {dataset}=await completed(service,await service.api('/convert',{source:file}));
      const meta=dataset.metadata;
      await scanPotree(dataset.folder,meta,(x,y,z,c)=>{
        const xyz=[x,y,z].map((v,k)=>v+meta.offset[k]-ds.metadata.offset[k]);
        // Converter truncates to the source scale. Match exactly in XY and attributes.
        const point=survivors.find(p=>Math.abs(p.x-xyz[0])<.001&&Math.abs(p.y-xyz[1])<.001&&Math.abs(p.z-xyz[2])<=.01001);
        assert.ok(point);actual.push(key(point.x,point.y,point.z,c));
      });
    }
    assert.deepEqual(actual.sort(),wanted);
  }
  assert.deepEqual(await readFile(path.join(source,'octree.bin')),bytes);
});
