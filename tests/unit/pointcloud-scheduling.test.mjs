import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PointCloudRuntime } from '../../src/pointcloud/runtime.js';

test('a hidden viewport defers fit and respects a valid saved camera when shown', () => {
  const camera = new THREE.PerspectiveCamera(50, 1, .1, 100);
  const controls = {target:new THREE.Vector3(), enableDamping:true, update() {}};
  const element = {clientWidth:0, clientHeight:0};
  const runtime = Object.assign(Object.create(PointCloudRuntime.prototype), {
    camera, controls, views:[{id:'main', camera, controls, element}],
  });
  const bounds = new THREE.Box3(new THREE.Vector3(2,4,6), new THREE.Vector3(4,6,8));
  runtime.fitBounds(bounds);
  runtime.restoreViews({main:{position:[0,0,0], target:[0,0,0], up:[0,0,1], zoom:1}});
  assert.equal(runtime.pendingFit,bounds);
  Object.assign(element,{clientWidth:800,clientHeight:400});
  runtime.updateViewSizes();
  assert.equal(runtime.pendingFit,null);
  assert.equal(camera.aspect,2);
  assert.deepEqual(controls.target.toArray(),[3,5,7]);
  assert.equal(controls.enableDamping,true);
  element.clientWidth = 0;
  runtime.fitBounds(bounds);
  runtime.restoreViews({main:{position:[1,2,3], target:[4,5,6], up:[0,0,1], zoom:2}});
  element.clientWidth = 400;
  runtime.updateViewSizes();
  assert.equal(runtime.pendingFit,null);
  assert.deepEqual(camera.position.toArray(),[1,2,3]);
  assert.deepEqual(controls.target.toArray(),[4,5,6]);
  assert.equal(camera.zoom,2);
});

test('empty octree branches settle without consuming slots needed by data and hierarchy reads', async () => {
  const box = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
  const node = (key, count = 0, type = 0) => ({ key, count, type, size: BigInt(count * 12), box, children: [] });
  const root = node('r');
  root.children = [node('r0'), node('r1')];
  const calls = [];
  const runtime = Object.assign(Object.create(PointCloudRuntime.prototype), {
    root, nodes: new Map([root, ...root.children].map(n => [n.key, n])),
    camera: new THREE.PerspectiveCamera(50, 1, .1, 100), views: [],
    controls: { target: new THREE.Vector3(), getDistance: () => 0, enabled: true, enableRotate: true, zoomToCursor: true },
    active: true, layerVisible: true, translation: new THREE.Vector3(), budget: 100,
    metadata: { offset: [0, 0, 0] }, dataset: { id: 'empty-branches' },
    epoch: 0, loading: 0, references: new Map(), observedCategories: new Set(),
    metrics: { frameIntervals: [] }, pool: { workers: [] }, readQueue: { active: 0 },
    renderer: { domElement: { dataset: {} } },
    selection: () => ({ matrix: [] }), onStats: () => {},
    load(n) { calls.push(n.key); n.loading = true; this.loading++; },
  });
  for (let i = 0; i < 3; i++) await runtime.schedule();
  assert.deepEqual(calls, []);
  const diagnostics = JSON.parse(runtime.renderer.domElement.dataset.diagnostics);
  assert.equal(diagnostics.loading, 0);
  assert.equal(diagnostics.settled, true);

  for (const n of [node('r2', 5), node('r3', 0, 2)]) {
    root.children.push(n);
    runtime.nodes.set(n.key, n);
  }
  runtime.active=false;
  await runtime.schedule();
  assert.deepEqual(calls, []);
  runtime.active=true;
  await runtime.schedule();
  assert.deepEqual(calls, ['r2', 'r3']);
});

test('pixel-window picking rejects distant blocks and preserves depth ties, draw limits and edge hits',()=>{
  for(const camera of [new THREE.PerspectiveCamera(60,2,.1,100),new THREE.OrthographicCamera(-2,2,1,-1,.1,100)]){
    const view={id:'main',camera,element:{clientWidth:800,clientHeight:400}};
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute([0,0,-4,0,0,-2,0,0,-1],3));
    geometry.setIndex([0,1,2]);geometry.setDrawRange(0,2);
    const node={object:{visible:true,geometry},box:new THREE.Box3().setFromBufferAttribute(geometry.attributes.position)};
    const distant={object:{visible:true,get geometry(){throw Error('unexpected point scan')}},box:node.box.clone().translate(new THREE.Vector3(2,0,0))};
    const runtime=Object.assign(Object.create(PointCloudRuntime.prototype),{views:[view],nodes:new Map([[1,distant],[2,node]])});
    assert.deepEqual(runtime.pickMeasurement([.03,0]),[0,0,-2]);
    assert.equal(runtime.pickMeasurement([.031,0]),null);
  }
});
test('deletion, class filtering and undo reuse the index buffer without picking the inactive tail',()=>{
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([0,0,-3,0,0,-1],3));
  const node={object:{visible:true,geometry},effective:Uint8Array.of(2,5),allIndices:Uint32Array.of(0,1)};
  const view={id:'main',camera:new THREE.PerspectiveCamera(),element:{clientWidth:800,clientHeight:400}};
  const runtime=Object.assign(Object.create(PointCloudRuntime.prototype),{views:[view],nodes:new Map([[1,node]]),hiddenClasses:new Set()});
  runtime.filterNode(node);
  const index=geometry.index;
  const check=(count,point)=>{
    runtime.filterNode(node);assert.equal(geometry.index,index);assert.equal(index.count,count);
    assert.deepEqual(runtime.pickMeasurement([0,0]),point);
  };
  runtime.hiddenClasses.add(5);check(1,[0,0,-3]);
  runtime.hiddenClasses.add(2);check(0,null);
  runtime.hiddenClasses.clear();node.allIndices=Uint32Array.of(0);check(1,[0,0,-3]);
  node.allIndices=Uint32Array.of(0,1);check(2,[0,0,-1]);
});
test('LOD keeps equal priorities stable, reserves reference points and refreshes partial selection counts',async()=>{
  const box=new THREE.Box3(new THREE.Vector3(-1,-1,-3),new THREE.Vector3(1,1,-1));
  function layer(id){
    const root={key:'r',count:0,children:[],box};
    for(let i=0;i<4;i++){
      const geometry=new THREE.BufferGeometry();geometry.setIndex([2,1,0]);
      geometry.setAttribute('highlight',new THREE.BufferAttribute(new Uint8Array([0,0,1]),1));
      root.children.push({key:'r'+i,children:[],count:3,loadedCount:3,evaluated:0,box,data:{},object:{geometry,visible:true}});
    }
    return {root,nodes:new Map([root,...root.children].map(n=>[n.key,n])),layerVisible:true,translation:new THREE.Vector3(),
      epoch:0,loading:0,metadata:{offset:[0,0,0]},dataset:{id}};
  }
  const reference=layer('reference');
  const runtime=Object.assign(Object.create(PointCloudRuntime.prototype),layer('active'),{
    references:new Map([['reference',reference]]),active:true,budget:16,views:[],camera:new THREE.PerspectiveCamera(),
    controls:{target:new THREE.Vector3(),getDistance:()=>1},renderer:{domElement:{dataset:{}}},
    observedCategories:new Set(),metrics:{frameIntervals:[]},pool:{workers:[]},readQueue:{active:0},selection:()=>({matrix:[]}),onStats:()=>{},
  });
  const stats=async()=>{await runtime.schedule();return JSON.parse(runtime.renderer.domElement.dataset.diagnostics)};
  const initial=await stats();assert.equal(initial.totalVisiblePoints,16);assert.equal(initial.selectedPoints,4);
  assert.deepEqual(runtime.root.children.map(n=>n.requestCount),[3,3,3,1]);
  const last=runtime.root.children.at(-1),geometry=last.object.geometry;
  const cached=last.highlightStats;await stats();assert.equal(last.highlightStats,cached);
  const highlight=geometry.getAttribute('highlight');highlight.array.set([1,0,0]);highlight.needsUpdate=true;
  assert.equal((await stats()).selectedPoints,3);
  runtime.budget=20;assert.equal((await stats()).selectedPoints,4);
  geometry.index.array.set([1,2,0]);geometry.index.needsUpdate=true;
  runtime.budget=18;assert.equal((await stats()).selectedPoints,3);
});
