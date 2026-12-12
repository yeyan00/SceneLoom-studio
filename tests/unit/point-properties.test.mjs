import test from "node:test";
import assert from "node:assert/strict";
import { pointProperties } from "../../shared/point-properties.mjs";

test("point query retains source precision and extra attributes while replaying effective categories and deletion", () => {
  const attributes = [
    ["position", "int32", 12, 3], ["classification", "uint8", 1, 1],
    ["sampleID", "uint32", 4, 1], ["gps-time", "double", 8, 1],
    ["intensity", "uint16", 2, 1], ["custom", "uint64", 8, 1],
    ["rgb", "uint16", 6, 3],
  ].map(([name,type,size,numElements])=>({name,type,size,numElements}));
  const metadata = { attributes, scale: [.01,.01,.01], offset: [1000000,2000000,100] };
  const buffer = new ArrayBuffer(41), view = new DataView(buffer);
  [10,20,30].forEach((v,i)=>view.setInt32(i*4,v,true));view.setUint8(12,2);
  view.setUint32(13,30000001,true);view.setFloat64(17,1000000000.125,true);
  view.setUint16(25,60000,true);view.setBigUint64(27,9007199254740995n,true);
  [65535,256,0].forEach((v,i)=>view.setUint16(35+i*2,v,true));
  const selection={kind:"screen",matrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],polygon:[[-1,-1],[1,-1],[1,1],[-1,1]]};
  const operations=[
    {type:"classify",category:5,selection,invert:false},
  ];
  const result=pointProperties(buffer,metadata,operations);
  assert.deepEqual(result.coordinates,[1000000.1,2000000.2,100.3]);
  assert.equal(result.originalCategory,2);assert.equal(result.category,5);
  assert.equal(result.attributes.find(a=>a.name==="gps-time").value,1000000000.125);
  assert.equal(result.attributes.find(a=>a.name==="custom").value,"9007199254740995");
  assert.deepEqual(result.attributes.find(a=>a.name==="rgb").value,[65535,256,0]);
  assert.equal(pointProperties(buffer,metadata,[...operations,{type:"delete",selection,invert:false}]).deleted,true);
});
