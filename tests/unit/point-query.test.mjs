import test from 'node:test';
import assert from 'node:assert/strict';
import { pointContext, attributeLayout } from '../../shared/point-attributes.mjs';
import { validateSelection } from '../../shared/selection.mjs';
import { evaluatePointState, selected } from '../../shared/edits.mjs';
import { edit } from '../../src/pointcloud/worker.js';
import { pointProperties } from '../../shared/point-properties.mjs';

import {queryFixture,predicate} from '../helpers/point-query.mjs';
test('predicates retain raw coordinates/doubles/64-bit integers and unknowns survive negation',()=>{
  const {metadata,raw}=queryFixture(),context=pointContext(raw,metadata),local=context.local64.map(Math.fround);
  const hit=(selection,invert=false)=>selected(...local,{selection,invert},2,context);
  assert.ok(hit(predicate('serial','uint64','eq','9007199254740995')));
  assert.ok(!hit(predicate('serial','uint64','eq','9007199254740996')));
  assert.ok(hit(predicate('gps-time','double','eq',1000000000.125)));
  assert.ok(hit(predicate('coordinate.X','double','eq',1012345.6789)));
  assert.notEqual(local[0]+metadata.offset[0],1012345.6789);
  for(const field of ['missing','absent']){
    const unknown=predicate(field,'double','ne',0);
    assert.equal(hit(unknown),false);assert.equal(hit(unknown,true),false);
    assert.equal(hit({kind:'difference',children:[predicate('classification','uint8','eq',2),unknown]}),false);
  }
  assert.throws(()=>validateSelection(predicate('serial','uint64','eq',9007199254740995)));
  assert.throws(()=>validateSelection(predicate('serial','uint64','eq','18446744073709551616')));
});
test('unified replay sees preceding category edits and worker checkpoint replay equals source inspection',()=>{
  const {metadata,raw}=queryFixture(),context=pointContext(raw,metadata),local=context.local64.map(Math.fround);
  const first={type:'classify',category:4,selection:predicate('classification','uint8','eq',2),invert:false};
  const category={type:'classify',category:5,selection:predicate('classification','uint8','eq',4),invert:false};
  const deletion={type:'delete',selection:{kind:'intersection',children:[predicate('classification','uint8','eq',5),predicate('serial','uint64','eq','9007199254740995')]},invert:false};
  const operations=[first,category,deletion],positions=new Float32Array(local),categories=new Uint8Array([2]);
  const source={raw,metadata,layout:attributeLayout(metadata)};
  const full=edit(positions,categories,operations,null,null,null,source);
  const base=edit(positions,categories,[first],null,null,null,source);
  const delta=edit(positions,categories,[category,deletion],null,base,null,source);
  assert.deepEqual(full,delta);assert.equal(full.effective[0],5);assert.equal(full.deleted[0],1);
  const inspection=pointProperties(raw,metadata,operations);
  assert.equal(inspection.category,5);assert.equal(inspection.deleted,true);
  assert.deepEqual(evaluatePointState(...local,context,operations,{context}),{category:5,deleted:true});
});
