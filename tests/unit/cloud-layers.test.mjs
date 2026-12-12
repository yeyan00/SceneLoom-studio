import test from 'node:test';
import assert from 'node:assert/strict';
import {cloudTranslation,pointLayerReference,validateLayerDisplay,referenceDisplayKey} from '../../shared/cloud-layers.mjs';
import {collectionForFile,validateCollection} from '../../server/project-collection.mjs';
import path from 'node:path';
test('cloud layers retain source offsets, validate display settings and persist portable collection references',()=>{
  assert.deepEqual(cloudTranslation({offset:[1935460.125,583689,-49]},[1935462.125,583686,-50]),[-2,3,1]);
  assert.throws(()=>cloudTranslation({offset:[0,NaN,0]},[0,0,0]));
  const item={projectPath:path.resolve('a.sceneloom.json'),visible:false,referenceGain:.4},reference=pointLayerReference(item),collection=collectionForFile(path.resolve('group.sceneloom.json'),[reference]);
  assert.equal(collection.resources[0].visible,false);assert.equal(collection.resources[0].referenceGain,.4);assert.equal(collection.resources[0].path,'a.sceneloom.json');assert.notEqual(referenceDisplayKey(reference),referenceDisplayKey({...reference,visible:true}));
  assert.throws(()=>validateLayerDisplay({...reference,visible:1}));assert.throws(()=>validateLayerDisplay({...reference,referenceGain:0}));assert.throws(()=>validateCollection({...collection,resources:[{...reference,referenceGain:Infinity}]}));
  validateCollection({format:'SceneLoom',version:2,resources:[{type:'pointcloud',path:'legacy.sceneloom.json'}]});
});
