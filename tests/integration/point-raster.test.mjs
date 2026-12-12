import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {startTestServer} from '../helpers/server.mjs';
import {rasterParameters,rasterGrid} from '../../shared/point-raster.mjs';
import {engineTask} from '../../server/engine/client.mjs';
import {predicate} from '../helpers/point-query.mjs';
import {tiffImage} from '../helpers/tiff.mjs';

async function wait(service,id){for(let i=0;i<500;i++){const job=await service.api('/jobs/'+id);if(!['running','cancelling'].includes(job.status))return job;await new Promise(resolve=>setTimeout(resolve,15));}throw Error('Raster timeout');}
function tags(bytes){assert.equal(bytes.toString('ascii',0,2),'II');assert.equal(bytes.readUInt16LE(2),43);const at=Number(bytes.readBigUInt64LE(8)),count=Number(bytes.readBigUInt64LE(at)),out=new Map(),sizes={3:2,4:4,12:8,16:8,2:1};for(let i=0;i<count;i++){const p=at+8+i*20,id=bytes.readUInt16LE(p),type=bytes.readUInt16LE(p+2),n=Number(bytes.readBigUInt64LE(p+4)),length=n*sizes[type],offset=length<=8?p+12:Number(bytes.readBigUInt64LE(p+12));out.set(id,{type,n,bytes:bytes.subarray(offset,offset+length)});}return out;}
async function fixture(folder){
  await fs.mkdir(folder);const points=[[-1.1,-.1,2,2],[-1.1,-.1,4,2],[0,0,10,5],[256,0,20,5],[-1.1,-.1,6,2]],raw=Buffer.alloc(points.length*13);
  points.forEach((p,i)=>{for(let k=0;k<3;k++)raw.writeInt32LE(Math.round(p[k]*10),i*13+k*4);raw[i*13+12]=p[3];});
  const metadata={version:'2.0',encoding:'UNCOMPRESSED',points:5,scale:[.1,.1,.1],offset:[0,0,100],boundingBox:{min:[-2,-1,100],max:[257,1,130]},hierarchy:{firstChunkSize:44},attributes:[{name:'position',type:'int32',size:12,numElements:3},{name:'classification',type:'uint8',size:1,numElements:1}]};
  const h=Buffer.alloc(44);h[0]=0;h[1]=1;h.writeUInt32LE(2,2);h.writeBigUInt64LE(26n,14);h[22]=1;h.writeUInt32LE(3,24);h.writeBigUInt64LE(26n,28);h.writeBigUInt64LE(39n,36);
  await fs.writeFile(path.join(folder,'metadata.json'),JSON.stringify(metadata));await fs.writeFile(path.join(folder,'hierarchy.bin'),h);await fs.writeFile(path.join(folder,'octree.bin'),raw);return metadata;
}
test('bounded rasterization shares global negative-coordinate cells across LODs, writes BigTIFF/NoData/geotransform, previews, source edits, cancellation and exclusive exports',async()=>{
  const service=await startTestServer();
  try{
    const folder=path.join(service.home,'cloud'),metadata=await fixture(folder),ds=(await service.api('/open',{path:folder})).dataset,base='/datasets/'+ds.id;
    const parameters={resolution:1,bounds:[-2,-1,257,1],field:{id:'coordinate.Z',type:'double',element:2},products:['min','max','mean','stddev','count','density'],memoryMiB:64,crs:''},input={sourceRevision:ds.revision,operations:[],query:{version:1,invert:false},parameters};
    const run=async value=>{const created=await service.api(base+'/raster',value),job=await wait(service,created.id);assert.equal(job.status,'succeeded',job.error);return job;};
    const first=await run(input);assert.equal(first.result.points,5);assert.equal(first.result.nodes,2);assert.equal(first.result.sourceScans,1);assert.equal(first.result.validCells,3);assert.equal(first.result.occupiedTiles,2);assert.equal(first.result.crs,'');
    const page=await service.api(base+'/raster/'+first.id+'/tiles?offset=0');assert.equal(page.rows.length,2);assert.deepEqual(page.rows.map(row=>row.tile),[0,1]);
    const preview=await fetch(service.url+'/api'+base+'/raster/'+first.id+'/preview?tile=0'),bytes=Buffer.from(await preview.arrayBuffer());assert.equal(bytes.length,16384);assert.ok(Math.abs(bytes.readFloatLE(0)-(102+110)/2)<1e-6);
    const tiffResponse=await fetch(service.url+'/api'+base+'/raster/'+first.id+'/file?product=mean'),image=Buffer.from(await tiffResponse.arrayBuffer()),fields=tags(image),integer=id=>fields.get(id).type===3?fields.get(id).bytes.readUInt16LE(0):fields.get(id).bytes.readUInt32LE(0);assert.equal(integer(256),260);assert.equal(integer(257),3);assert.equal(integer(259),5);assert.equal(fields.get(42113).bytes.toString().replace(/\0/g,''),'nan');
    assert.equal(fields.get(33550).bytes.readDoubleLE(0),1);assert.equal(fields.get(33922).bytes.readDoubleLE(24),-2);assert.equal(fields.get(33922).bytes.readDoubleLE(32),2);assert.equal(fields.get(34735).n,8);
    for(const [product,expected]of [['min',102],['max',106],['mean',104],['stddev',Math.sqrt(8/3)],['count',3],['density',3]]){
      const content=Buffer.from(await(await fetch(service.url+'/api'+base+'/raster/'+first.id+'/file?product='+product)).arrayBuffer()),decoded=tiffImage(content),firstTile=decoded.tile(0);
      assert.equal(firstTile.length,256*256*8);assert.ok(Math.abs(firstTile.readDoubleLE(2*256*8)-expected)<1e-12,product);assert.ok(Number.isNaN(firstTile.readDoubleLE(0)));assert.equal(decoded.tile(1).readDoubleLE((256+2)*8),product==='stddev'?0:['count','density'].includes(product)?1:120);
    }
    const output=path.join(service.home,'export'),exported=await service.api(base+'/raster/'+first.id+'/export',{directory:output});assert.equal((await wait(service,exported.id)).status,'succeeded');assert.ok((await fs.stat(path.join(output,'results','density.tif'))).size>0);await assert.rejects(service.api(base+'/raster/'+first.id+'/export',{directory:output}),/存在/);
    const filtered=await run({...input,categories:[2],operations:[{id:'remove',type:'delete',invert:false,selection:predicate('coordinate.Z','double','eq',106)}],parameters:{...parameters,crs:'EPSG:32650'}});assert.equal(filtered.result.points,2);assert.equal(filtered.result.validCells,1);
    const projected=Buffer.from(await(await fetch(service.url+'/api'+base+'/raster/'+filtered.id+'/file?product=min')).arrayBuffer()),keys=tags(projected).get(34735).bytes;assert.equal(keys.readUInt16LE(keys.length-2),32650);
    await assert.rejects(service.api(base+'/raster',{...input,parameters:{...parameters,crs:'EPSG:4326'}}),/CRS/);await assert.rejects(service.api(base+'/raster',{...input,sourceCrs:'EPSG:4978'}),/线性/);
    const cancelled=await service.api(base+'/raster',input);await service.api('/jobs/'+cancelled.id+'/cancel',{});assert.equal((await wait(service,cancelled.id)).status,'cancelled');
    const nativeDirectory=path.join(service.home,'native'),native=await engineTask('pointcloud.raster',{input:{folder,metadata,operations:[]},parameters:{...rasterParameters(parameters,metadata),products:['mean'],epsg:0},output:{directory:nativeDirectory}},{stateDir:path.join(service.home,'native-state')}).promise;
    assert.equal(native.points,5);await assert.rejects(fs.access(path.join(nativeDirectory,'.raster')));
    assert.throws(()=>rasterGrid(metadata,1e-12),/超限/);
    const section={version:1,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],a:[-2,-.1],b:[1,-.1],width:.05,aspect:1,scale:1,displacement:0};
    const scoped=await run({...input,query:{version:1,invert:false,rangeSelection:{kind:'section',version:1,section}}});assert.equal(scoped.result.points,3);
    const emptyCreated=await service.api(base+'/raster',{...input,categories:[255]}),empty=await wait(service,emptyCreated.id);assert.equal(empty.status,'failed');assert.match(empty.error,/No valid points/);
    const cancelledDirectory=path.join(service.home,'cancelled-export'),copy=await service.api(base+'/raster/'+first.id+'/export',{directory:cancelledDirectory});await service.api('/jobs/'+copy.id+'/cancel',{});assert.equal((await wait(service,copy.id)).status,'cancelled');
    for(let i=0;i<100&&(await fs.readdir(service.home)).some(n=>n.startsWith('.sceneloom-raster-'));i++)await new Promise(resolve=>setTimeout(resolve,15));await assert.rejects(fs.access(cancelledDirectory));assert.ok(!(await fs.readdir(service.home)).some(n=>n.startsWith('.sceneloom-raster-')));
  }finally{await service.close();}
});
test('external raster runs merge repeated cells across run boundaries and honor cell area density',async()=>{
  const service=await startTestServer();
  try{
    const folder=path.join(service.home,'many');await fs.mkdir(folder);const count=710000,stride=12,raw=Buffer.alloc(count*stride);for(let i=0;i<count;i++){raw.writeInt32LE(-1,i*stride);raw.writeInt32LE(-1,i*stride+4);raw.writeInt32LE(i%2?4:2,i*stride+8);}
    const metadata={version:'2.0',encoding:'UNCOMPRESSED',points:count,scale:[1,1,1],offset:[0,0,0],boundingBox:{min:[-1,-1,0],max:[0,0,10]},hierarchy:{firstChunkSize:22},attributes:[{name:'position',type:'int32',size:12,numElements:3}]},h=Buffer.alloc(22);h[0]=1;h.writeUInt32LE(count,2);h.writeBigUInt64LE(BigInt(raw.length),14);
    await fs.writeFile(path.join(folder,'metadata.json'),JSON.stringify(metadata));await fs.writeFile(path.join(folder,'hierarchy.bin'),h);await fs.writeFile(path.join(folder,'octree.bin'),raw);
    const parameters=rasterParameters({resolution:2,products:['mean','density','stddev'],memoryMiB:64,crs:''},metadata),directory=path.join(service.home,'merged');
    const result=await engineTask('pointcloud.raster',{input:{folder,metadata,operations:[]},parameters:{...parameters,epsg:0},output:{directory}},{stateDir:path.join(service.home,'native')}).promise;assert.equal(result.points,count);assert.equal(result.validCells,1);
    for(const [product,expected]of [['mean',3],['density',count/4],['stddev',1]]){const image=tiffImage(await fs.readFile(path.join(directory,product+'.tif')));assert.ok(Math.abs(image.tile(0).readDoubleLE(256*8)-expected)<1e-10,product);}
    await assert.rejects(fs.access(path.join(directory,'.raster')));
  }finally{await service.close();}
});
