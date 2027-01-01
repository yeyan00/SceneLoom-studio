import test from 'node:test';
import assert from 'node:assert/strict';
import {getEventListeners} from 'node:events';
import {PerspectiveCamera} from 'three';
import {OrbitControls} from '../../src/views/orbit-controls.js';

test('orbit controls remove keyboard listeners after the viewport is detached',()=>{
  const root=new EventTarget();
  const canvas=Object.assign(new EventTarget(),{style:{},getRootNode:()=>root});
  const controls=new OrbitControls(new PerspectiveCamera(),canvas);
  assert.equal(getEventListeners(root,'keydown').length,1);
  root.dispatchEvent(Object.assign(new Event('keydown'),{key:'Control'}));
  canvas.getRootNode=()=>canvas;
  controls.dispose();
  for(const key of ['keydown','keyup'])assert.equal(getEventListeners(root,key).length,0);
});
