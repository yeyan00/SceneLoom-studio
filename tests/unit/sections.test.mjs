import test from 'node:test';
import assert from 'node:assert/strict';
import {sectionCoordinates,sectionHit,sectionLeaf,validateSection,stepSection} from '../../shared/sections.mjs';
import {editSignature} from '../../shared/history.mjs';
import {evaluatePointState} from '../../shared/edits.mjs';
import {validateWorkspace} from '../../shared/workspace.mjs';
import {validateSelection} from '../../shared/selection.mjs';
test('frozen screen sections use full sight depth, displacement, exact source projection and versioned 2D polygons',()=>{
  const section={version:1,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],a:[0,0],b:[1,0],width:.2,aspect:1,scale:10,displacement:0};
  validateSection(section);assert.ok(sectionHit(.5,0,1000,section));assert.ok(!sectionHit(.5,.2,0,section));
  assert.equal(sectionCoordinates(.5,0,1000,section).s,5);
  const selection={...sectionLeaf(section),polygon:[[4,50],[6,50],[6,70],[4,70]]};
  const op={type:'classify',category:42,selection,invert:false};
  assert.equal(evaluatePointState(.5,0,60,{category:2},[op],{context:{local64:[.5,0,60],coordinates:[1000000.5,2000000,60]}}).category,42);
  assert.equal(evaluatePointState(.5,.3,60,{category:2},[op]).category,2);
  assert.throws(()=>validateWorkspace({region:{center:[0,0,0],half:[1,1,1],angle:0},section}));
});
test('2D section brushes select the projected s-Z plane while freezing the source band',()=>{
  const section={version:1,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],a:[0,0],b:[1,0],width:.2,aspect:1,scale:10,displacement:0};
  const brush={kind:'brush',version:1,matrix:[.1,0,0,0,0,0,0,0,0,.1,0,0,0,0,0,1],viewport:[100,100],samples:[[75,25,5]]};
  const selection={...sectionLeaf(section),brush};validateSelection(selection);
  const op={type:'classify',category:42,invert:false,selection};
  assert.equal(evaluatePointState(.5,0,5,{category:2},[op]).category,42);
  assert.equal(evaluatePointState(.5,.2,5,{category:2},[op]).category,2);
  assert.equal(evaluatePointState(.1,0,5,{category:2},[op]).category,2);
});
test('section stepping preserves the frozen projection and named sections are validated, persisted and marked dirty',()=>{
  const section={version:1,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],a:[0,0],b:[1,0],width:.2,aspect:1,scale:10,displacement:0},next=stepSection(section,2,1);
  assert.equal(next.displacement,.2);assert.equal(section.displacement,0);assert.equal(next.width,section.width);assert.deepEqual(next.matrix,section.matrix);assert.ok(sectionHit(.5,.2,100,next));assert.ok(!sectionHit(.5,0,100,next));assert.equal(stepSection(next,2,-1).displacement,0);
  const item={version:1,id:'a',name:'测试',step:2,section:next},workspace={section:next,sectionStep:2,namedSections:[item]};validateWorkspace(JSON.parse(JSON.stringify(workspace)));
  assert.throws(()=>validateWorkspace({...workspace,namedSections:[item,item]}));assert.throws(()=>validateWorkspace({...workspace,sectionStep:0}));assert.throws(()=>stepSection(section,Infinity,1));
  const input={operations:[],cursor:0,classes:[]};assert.notEqual(editSignature({...input,workspace}),editSignature({...input,workspace:{section}}));assert.notEqual(editSignature({...input,workspace}),editSignature({...input,workspace:{...workspace,namedSections:[]}}));
});
