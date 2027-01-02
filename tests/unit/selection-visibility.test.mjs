import test from 'node:test';
import assert from 'node:assert/strict';
import {interactionHistoryReducer,restrictSelection,serializeInteraction,restoreInteraction} from '../../shared/interaction-history.mjs';
import {localizeClass,lasLabelSet} from '../../shared/label-sets.mjs';
import {edit} from '../../src/pointcloud/worker.js';
import {evaluatePointState} from '../../shared/edits.mjs';

const region=()=>({kind:'region',version:1,region:{center:[0,0,0],half:[1,1,1],angle:0}});
const initial=()=>interactionHistoryReducer({}, {type:'reset',operations:[],cursor:0});
const filter=s=>s.selectionFilters?.get(s.selection);
test('selection exclusions survive gestures, undo, save, reopen and branch without entering command geometry',()=>{
  let s=interactionHistoryReducer(initial(),{type:'select',value:region()});
  s=restrictSelection(s,[5]);
  s=interactionHistoryReducer(s,{type:'select',value:{kind:'union',children:[s.selection,region()]}});
  s=restrictSelection(s,[2]);
  s=restrictSelection(s,[]);
  assert.deepEqual(filter(s),[2,5]);
  s=interactionHistoryReducer(s,{type:'invert',value:true});
  const command={type:'delete',selection:s.selection,invert:true,hiddenClasses:filter(s)};
  s=interactionHistoryReducer(s,{type:'commit',command,clearSelection:true});
  const snapshot=JSON.parse(JSON.stringify(serializeInteraction(s)));
  assert.equal(snapshot.selectionFilters.length,1);
  assert.ok(!JSON.stringify(command.selection).includes('hiddenClasses'));
  s=interactionHistoryReducer({}, {type:'reset',operations:s.operations,cursor:1,interaction:snapshot});
  s=interactionHistoryReducer(s,{type:'undo'});
  assert.deepEqual(filter(s),[2,5]);
  s=restrictSelection(s,[255]);
  s=interactionHistoryReducer(s,{type:'redo'});
  assert.deepEqual(s.operations[0].hiddenClasses,[2,5]);
  s=interactionHistoryReducer(s,{type:'jump',position:1});
  assert.deepEqual(filter(s),[2,5,255]);
  s=interactionHistoryReducer(s,{type:'select',value:null});
  s=interactionHistoryReducer(s,{type:'select',value:region()});
  assert.equal(filter(s),undefined);
  assert.equal(s.operations.length,0);
  assert.throws(()=>restoreInteraction({...snapshot,selectionFilters:[[[256],[0]]]},[command],1));
  assert.throws(()=>restoreInteraction({...snapshot,selectionFilters:[[[2],[9999]]]},[command],1));
});

test('clearing an already empty selection preserves exclusions on the redo stack',()=>{
  let s=restrictSelection(interactionHistoryReducer(initial(),{type:'select',value:region()}),[2,5]);
  s=interactionHistoryReducer(s,{type:'undo'});
  s=interactionHistoryReducer(s,{type:'select',value:null});
  const interaction=JSON.parse(JSON.stringify(serializeInteraction(s)));
  s=interactionHistoryReducer({}, {type:'reset',operations:[],cursor:0,interaction});
  assert.deepEqual(filter(interactionHistoryReducer(s,{type:'redo'})),[2,5]);
});

test('full history shares one exclusion set for an uninterrupted selection',()=>{
  let s=initial();
  for(let i=0;i<160;i++){
    s=interactionHistoryReducer(s,{type:'select',value:region()});
    s=restrictSelection(s,[i]);
  }
  assert.equal(s.selectionFilters.size,160);
  const snapshot=serializeInteraction(s);
  assert.equal(snapshot.selectionFilters.length,1);
  assert.equal(filter(restoreInteraction(snapshot)).length,160);
});

test('all 256 classes: chronological exclusion for classification, inversion and deletion',()=>{
  const ids=Array.from({length:256},(_,i)=>i);
  const positions=Float32Array.from(ids.flatMap(()=>[0,0,0,3,0,0]));
  const categories=Uint8Array.from(ids.flatMap(id=>[id,id]));
  const operations=[
    {type:'classify',selection:region(),category:42,hiddenClasses:ids.filter(id=>id!==255)},
    {type:'delete',selection:region(),invert:true,hiddenClasses:[0,255]},
    {type:'classify',selection:region(),category:3,hiddenClasses:ids},
  ];
  const result=edit(positions,categories,operations,null,null,null);
  for(const [i,id] of categories.entries()){
    const outside=i%2===1;
    const category=!outside&&id===255?42:id;
    const deleted=outside&&id!==0&&id!==255;
    assert.deepEqual(evaluatePointState(outside?3:0,0,0,{category:id},operations),{category,deleted});
    assert.deepEqual([result.effective[i],!!result.deleted[i]],[category,deleted]);
  }
});

test('Chinese display keeps the original label, custom names and English search',()=>{
  const ground=lasLabelSet().classes.find(c=>c.id===2);
  assert.equal(localizeClass(ground,'zh-CN').name,'地面');
  assert.ok(localizeClass(ground,'zh-CN').aliases.includes('Ground'));
  assert.equal(localizeClass(ground,'en').name,'Ground');
  assert.equal(localizeClass({...ground,name:'实测地表'},'zh-CN').name,'实测地表');
});
