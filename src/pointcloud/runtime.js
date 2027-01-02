import * as THREE from "three";
import {cloudTranslation,DEFAULT_POINT_BUDGET} from '../../shared/cloud-layers.mjs';
import {maskReferences} from '../../shared/point-masks.mjs';
import { OrbitControls } from '../views/orbit-controls.js';
import { EyeDomeLighting } from "./edl.js";
import { regionBounds } from "../../shared/selection.mjs";
import { pointProperties } from "../../shared/point-properties.mjs";
import { sectionCoordinates, sectionHit, sectionPolygon } from '../../shared/sections.mjs';
import {
  resolveRenderStyle,
  defaultRenderStyle,
  mappedRange,
  attributeRange,
  rampBytes,
} from "../../shared/render-style.mjs";

// A stable max heap preserves the old insertion order for equal LOD scores.
class LodQueue {
  items=[];
  serial=0;
  ahead(a,b){return a.score>b.score || (a.score===b.score && a.order<b.order);}
  push(node,score){
    const entry={node,score,order:this.serial++},items=this.items;
    let i=items.length;
    while(i>0){
      const parent=(i-1)>>1;
      if(!this.ahead(entry,items[parent]))break;
      items[i]=items[parent];i=parent;
    }
    items[i]=entry;
  }
  pop(){
    const items=this.items,first=items[0],last=items.pop();
    if(!items.length)return first;
    let i=0;
    while(i*2+1<items.length){
      let child=i*2+1;
      if(child+1<items.length&&this.ahead(items[child+1],items[child]))child++;
      if(!this.ahead(items[child],last))break;
      items[i]=items[child];i=child;
    }
    items[i]=last;return first;
  }
}

function selectedInDrawRange(node,count){
  const geometry=node.object.geometry,highlight=geometry.getAttribute('highlight'),index=geometry.index;
  const cached=node.highlightStats;
  if(cached&&cached.count===count&&cached.indexVersion===index.version&&cached.highlightVersion===highlight.version)return cached.total;
  let total=0;
  for(let i=0;i<count;i++)total+=highlight.array[index.array[i]];
  node.highlightStats={count,indexVersion:index.version,highlightVersion:highlight.version,total};
  return total;
}

let runtimeSerial=0;
class WorkerPool {
  constructor() {
    this.counter = 0;
    this.pending = new Map();
    this.workers = Array.from({ length: 2 }, () => {
      const w = new Worker(new URL("./worker.js", import.meta.url), {
        type: "module",
      });
      w.onmessage = ({ data }) => {
        const task = this.pending.get(data.id);
        if (task) {
          this.pending.delete(data.id);
          data.error
            ? task.reject(new Error(data.error))
            : task.resolve(data.result);
        }
      };
      w.onerror = (e) => {
        for (const task of this.pending.values())
          task.reject(new Error(e.message));
        this.pending.clear();
      };
      return w;
    });
  }
  run(type, data, transfer = []) {
    if(this.disposed)return Promise.reject(new Error('数据已关闭'));
    const id = ++this.counter;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const key = data.key || "";
      const worker = key
        ? [...key].reduce((sum, c) => sum + c.charCodeAt(0), 0) %
          this.workers.length
        : id % this.workers.length;
      const target = this.workers[worker];
      target.postMessage({ id, type, ...data }, transfer);
    });
  }
  dispose() {
    this.workers.forEach((w) => w.terminate());
    this.disposed=true;
    for (const t of this.pending.values()) t.reject(new Error("数据已关闭"));
    this.pending.clear();
  }
  releaseScope(scope) { for (const worker of this.workers) worker.postMessage({ id: 0, type: 'forgetScope', scope: scope + ':' }); }
}
export class PointCloudRuntime {
  constructor(container, onStats, onError, owner=null) {
    this.container = container;
    this.onStats = onStats;
    this.onError = onError;
    this.owner=owner;
    this.cacheNamespace=++runtimeSerial;
    this.readQueue=owner?.readQueue||{active:0,waiting:[]};
    this.pool = owner?.pool||new WorkerPool();
    this.references=new Map();
    this.translation=new THREE.Vector3();
    this.layerVisible=true;
    this.nodes = new Map();
    this.operations = [];
    this.observedCategories = new Set();
    this.preview = null;
    this.views = [];
    this.region = null;
    this.metrics = {
      editMs: 0,
      readBytes: 0,
      evaluatedPoints: 0,
      staleResults: 0,
      frames: 0,
      frameMs: 0,
      interactionMs: 0,
      frameIntervals: [],
    };
    this.epoch = 0;
    this.budget = DEFAULT_POINT_BUDGET;
    this.editEpoch = 0;
    this.mode = "height";
    this.loading = 0;
    this.disposed = false;
    if(owner){
      this.scene=owner.scene;this.material=owner.material.clone();this.uniforms=this.material.uniforms;
      this.uniforms.ramp.value?.dispose();this.uniforms.ramp.value=null;this.uniforms.referenceGain.value=.55;
      this.requestSchedule=()=>owner.requestSchedule();this.schedule=()=>owner.schedule();this.fit=()=>{};
      this.setRenderStyle();return;
    }
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#18212d");
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100000);
    this.camera.up.set(0, 0, 1);
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    container.appendChild(this.renderer.domElement);
    this.edl = new EyeDomeLighting();
    this.edlEnabled = true;
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.uniforms = {
      layerOffset:{value:new THREE.Vector3()},referenceGain:{value:1},
      pointSize: { value: defaultRenderStyle().pointSize },
      mode: { value: 1 },
      valueRange: { value: new THREE.Vector2(0, 1) },
      ramp: { value: null },
      reverseRamp: { value: false },
      gamma: { value: 1 },
      selectionColor:{value:new THREE.Vector3(1,.85,.15)},
      regionEnabled: { value: false },
      regionCenter: { value: new THREE.Vector3() },
      regionHalf: { value: new THREE.Vector3() },
      regionAngle: { value: new THREE.Vector2(1, 0) },
      sectionEnabled:{value:false},sectionFlatten:{value:false},sectionMatrix:{value:new THREE.Matrix4()},sectionA:{value:new THREE.Vector2()},sectionU:{value:new THREE.Vector2()},sectionParams:{value:new THREE.Vector4()},sectionScale:{value:1},sectionLength:{value:1},
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: `attribute vec3 rgb; attribute vec3 classificationColor; attribute float highlight; attribute float intensity; attribute float time; varying vec3 vColor; varying vec3 vPosition; varying vec3 vSection; uniform vec3 layerOffset;uniform float referenceGain; uniform vec3 selectionColor; uniform bool sectionEnabled;uniform bool sectionFlatten;uniform mat4 sectionMatrix;uniform vec2 sectionA;uniform vec2 sectionU;uniform vec4 sectionParams;uniform float sectionScale;uniform float sectionLength; uniform float pointSize; uniform int mode; uniform vec2 valueRange; uniform sampler2D ramp; uniform bool reverseRamp; uniform float gamma;
        vec3 toLinear(vec3 c){return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(vec3(.04045),c));}
          void main(){vPosition=position+layerOffset;vSection=vec3(0.);vec3 renderPosition=vPosition;if(sectionEnabled){vec4 q=sectionMatrix*vec4(vPosition,1.);vec2 p=q.xy/q.w;p.x*=sectionParams.x;p-=sectionA;float along=dot(p,sectionU);float across=dot(p,vec2(-sectionU.y,sectionU.x))-sectionParams.y;vSection=vec3(along,across,q.w);if(sectionFlatten)renderPosition=vec3(along*sectionScale,0.,vPosition.z);}float value=mode==1?position.z:(mode==4?intensity:time);float width=valueRange.y-valueRange.x;float h=width>0.?clamp((value-valueRange.x)/width,0.,1.):.5;h=pow(h,1./gamma);if(reverseRamp)h=1.-h;vec3 c=classificationColor;if(mode==0)c=pow(clamp(rgb,0.,1.),vec3(1./gamma));else if(mode==1||mode==4||mode==5)c=texture2D(ramp,vec2((h*255.+.5)/256.,.5)).rgb;vColor=toLinear(c)*referenceGain;if(highlight>.5)vColor=toLinear(selectionColor);gl_Position=projectionMatrix*modelViewMatrix*vec4(renderPosition,1.);gl_PointSize=pointSize;}`,
      fragmentShader: `varying vec3 vColor;varying vec3 vPosition;varying vec3 vSection;uniform bool sectionEnabled;uniform vec4 sectionParams;uniform float sectionLength;uniform bool regionEnabled;uniform vec3 regionCenter;uniform vec3 regionHalf;uniform vec2 regionAngle; void main(){if(sectionEnabled&&(vSection.z<=0.||vSection.x<0.||vSection.x>sectionLength||abs(vSection.y)>sectionParams.z/2.))discard;vec3 d=vPosition-regionCenter;vec3 local=vec3(d.x*regionAngle.x+d.y*regionAngle.y,-d.x*regionAngle.y+d.y*regionAngle.x,d.z);if(regionEnabled&&any(greaterThan(abs(local),regionHalf+vec3(.00001))))discard;if(distance(gl_PointCoord,vec2(.5))>.5)discard; gl_FragColor=vec4(vColor,1.);
        #include <colorspace_fragment>
      }`,
    });
    this.material.defaultAttributeValues.intensity = [0];
    this.material.defaultAttributeValues.time = [0];
    this.setRenderStyle();
    this.resize = new ResizeObserver(() => {
      const w = container.clientWidth,
        h = container.clientHeight;
      this.renderer.setSize(w, h);
      this.updateViewSizes();
    });
    this.resize.observe(container);
    this.lastSchedule = 0;
    this.animate = (t) => {
      if (this.disposed) return;
      this.renderer.domElement.dataset.renderMode = this.mode;
      this.renderer.domElement.dataset.edl = String(this.edlEnabled);
      const frameStart = performance.now();
      if (this.lastFrameTime !== undefined) {
        this.metrics.frameIntervals.push(t - this.lastFrameTime);
        if (this.metrics.frameIntervals.length > 120)
          this.metrics.frameIntervals.shift();
      }
      this.lastFrameTime = t;
      this.renderViews();
      const feedbackStroke = this.brush || this.selectionStroke;
      if (
        feedbackStroke &&
        this.brushFrameEpoch !== this.epoch &&
        [...this.nodes.values()].every(
          (n) => !n.object || n.evaluated === this.epoch,
        )
      ) {
        this.brushFrameEpoch = this.epoch;
        this.brushFrames ??= [];
        this.brushFrames.push({
          strokeId: feedbackStroke.id,
          samples: feedbackStroke.selection.samples.length,
          latencyMs: performance.now() - this.brushInputAt,
          cameraLocked: this.selection([], false, "main").matrix.every(
            (v, i) => Math.abs(v - feedbackStroke.selection.matrix[i]) < 1e-8,
          ),
          cachedPoints: [...this.nodes.values()].reduce(
            (sum, n) => sum + (n.object ? n.count : 0),
            0,
          ),
        });
        if (this.brushFrames.length > 512) this.brushFrames.shift();
        this.renderer.domElement.dataset.brushMetrics = JSON.stringify(
          this.brushFrames,
        );
        if (this.pendingBrush) {
          const pending = this.pendingBrush;
          this.pendingBrush = null;
          this.dispatchBrush(pending);
        } else if (this.pendingSelectionPreview) {
          const pending = this.pendingSelectionPreview;
          this.pendingSelectionPreview = null;
          this.dispatchSelectionPreview(pending);
        }
      }
      if (
        this.presentEpoch !== this.epoch &&
        [...this.nodes.values()].every(
          (n) => !n.object || n.evaluated === this.epoch,
        )
      ) {
        this.presentEpoch = this.epoch;
        this.metrics.interactionMs = this.editRequestedAt
          ? performance.now() - this.editRequestedAt
          : 0;
        if(!feedbackStroke)this.requestSchedule();
      }
      this.metrics.frames++;
      this.metrics.frameMs = performance.now() - frameStart;
      // Update LOD more frequently during navigation, then refine once
      // damping ends. Keep the user's point budget and editing density fixed.
      const moving=t-this.lastMotion<100;
      if (!this.scheduleRequested && (t-this.lastSchedule>(moving?80:250) || (this.wasMoving&&!moving))) {
        this.lastSchedule = t;
        this.schedule().catch(this.onError);
      }
      this.wasMoving=moving;
    };
    this.renderer.setAnimationLoop(this.animate);
  }
  setActive(active) {
    this.active = active;
    this.renderer.setAnimationLoop(
      active && !document.hidden ? this.animate : null,
    );
    this.lastFrameTime = undefined;
    if (active && !document.hidden) {
      this.updateViewSizes();
      this.requestSchedule();
    }
  }
  async range(file, offset, size) {
    if (size === 0n) return new ArrayBuffer(0);
    const signal=this.abort.signal;
    const queue=this.readQueue;if(queue.active>=2)await new Promise(resolve=>queue.waiting.push(resolve));else queue.active++;
    try{
    signal.throwIfAborted();
    const r = await fetch(`/api/datasets/${this.dataset.id}/files/${file}`, {
      headers: { Range: `bytes=${offset}-${offset + size - 1n}` },
      signal,
    });
    if (r.status !== 206) throw new Error(`范围读取失败 ${r.status}`);
    const buffer = await r.arrayBuffer();
    this.metrics.readBytes += buffer.byteLength;
    return buffer;
    }finally{const next=queue.waiting.shift();if(next)next();else queue.active--;}
  }
  async open(dataset) {
    this.abort?.abort();
    this.abort = new AbortController();
    this.clear();
    this.dataset = dataset;
    this.metadata = dataset.metadata;
    this.setRenderStyle(this.renderStyle);
    const min = this.metadata.boundingBox.min.map(
        (v, i) => v - this.metadata.offset[i],
      ),
      max = this.metadata.boundingBox.max.map(
        (v, i) => v - this.metadata.offset[i],
      );
    this.root = {
      key: "r",
      box: new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)),
      type: 2,
      offset: 0n,
      size: BigInt(this.metadata.hierarchy.firstChunkSize),
      children: [],
      level: 0,
    };
    this.nodes.set("r", this.root);
    this.fit();
    await this.hierarchy(this.root);
    await this.schedule();
  }
  async setReferenceLayers(entries){
    if(this.owner||this.disposed||!this.dataset)return;
    const wanted=new Set(entries.filter(entry=>entry.id!==this.dataset.id&&entry.visible!==false&&!entry.unavailable).map(entry=>entry.id));
    for(const [id,layer]of this.references)if(!wanted.has(id)){layer.dispose();this.references.delete(id);}
    const pending=[];
    for(const entry of entries){
      if(!wanted.has(entry.id))continue;
      let layer=this.references.get(entry.id);
      if(!layer){
        const translation=cloudTranslation(entry.metadata,this.metadata.offset);
        layer=new PointCloudRuntime(this.container,()=>{},error=>{if(!layer.disposed&&error.name!=='AbortError')this.onError(error);},this);
        layer.translation.fromArray(translation);layer.uniforms.layerOffset.value.copy(layer.translation);
        this.references.set(entry.id,layer);
        pending.push(layer.open(entry).catch(error=>{if(error.name!=='AbortError'&&!layer.disposed){layer.failed=true;this.onError(error);}}));
      }
      const session=entry.session||{};
      layer.setRenderStyle(session.workspace?.renderStyle);
      layer.setClasses(session.labelSet?.classes||session.classes||[]);
      layer.setOperations((session.operations||[]).slice(0,session.cursor??0));
      layer.uniforms.referenceGain.value=entry.referenceGain??.55;
      layer.uniforms.pointSize.value=this.uniforms.pointSize.value;
    }
    this.requestSchedule();await Promise.all(pending);
  }
  setLayerVisible(visible){this.layerVisible=visible;this.requestSchedule();}
  pointLayers(){return [this,...this.references.values()].filter(layer=>!layer.disposed);}
  sceneBounds(){const box=new THREE.Box3();for(const layer of this.pointLayers())if(layer.root&&layer.layerVisible)box.union(layer.root.box.clone().translate(layer.translation));return box;}
  fitScene(){const box=this.sceneBounds();if(box.isEmpty())return;this.fitBounds(box);}
  async hierarchy(node) {
    const signal=this.abort.signal;
    const b = await this.range("hierarchy.bin", node.offset, node.size);
    signal.throwIfAborted();
    if (b.byteLength % 22) throw new Error("层级块长度无效");
    const v = new DataView(b),
      queue = [node];
    for (let i = 0; i < b.byteLength / 22; i++) {
      const n = queue[i];
      if (!n) throw new Error("层级结构无效");
      n.type = v.getUint8(i * 22);
      n.count = v.getUint32(i * 22 + 2, true);
      n.offset = v.getBigUint64(i * 22 + 6, true);
      n.size = v.getBigUint64(i * 22 + 14, true);
      if (n.type === 2) continue;
      const mask = v.getUint8(i * 22 + 1);
      n.children = [];
      for (let c = 0; c < 8; c++)
        if (mask & (1 << c)) {
          const lo = n.box.min.clone(),
            hi = n.box.max.clone(),
            mid = n.box.getCenter(new THREE.Vector3());
          for (let k = 0; k < 3; k++) {
            const axis = ["x", "y", "z"][k];
            if (c & (1 << (2 - k))) lo[axis] = mid[axis];
            else hi[axis] = mid[axis];
          }
          const child = {
            key: n.key + c,
            box: new THREE.Box3(lo, hi),
            children: [],
            level: n.level + 1,
          };
          n.children.push(child);
          this.nodes.set(child.key, child);
          queue.push(child);
        }
    }
  }
  configureViews(elements, onChange) {
    this.onViewChange = onChange;
    this.controls.disconnect();
    this.views = Object.entries(elements).map(([id, element]) => {
      const camera =
        id === "main"
          ? this.camera
          : new THREE.OrthographicCamera(-10, 10, 10, -10, 0.01, 100000);
      camera.up.set(0, 0, 1);
      const controls =
        id === "main" ? this.controls : new OrbitControls(camera, element);
      if (id === "main") controls.connect(element);
      controls.enableDamping = true;
      controls.enableRotate = id === "main";
      controls.addEventListener("end", () =>
        this.onViewChange?.(this.viewState()),
      );
      return { id, element, camera, controls, locked: id !== "main" };
    });
    this.updateViewSizes();
  }
  setNavigationMode(mode) {
    this.navigationMode=mode==='local'?'local':'orbit';
    this.controls.zoomToCursor=this.navigationMode==='local';
  }
  focusOrbit(ndc) {
    const point=this.pickMeasurement(ndc,'main',16);
    if(!point)return false;
    // Recenter the orbit without changing viewing direction or zoom. Picking
    // only rendered points respects hidden/deleted classes and current LOD.
    const damping=this.controls.enableDamping;this.controls.enableDamping=false;this.controls.update();
    const target=new THREE.Vector3(...point),delta=target.clone().sub(this.controls.target);
    this.camera.position.add(delta);this.controls.target.copy(target);this.controls.update();this.controls.enableDamping=damping;
    this.updateClipping();this.onViewChange?.(this.viewState());this.requestSchedule();return true;
  }
  updateClipping() {
    if(!this.root)return;
    const box=this.sceneBounds(),radius=Math.max(box.getSize(new THREE.Vector3()).length()/2,1e-6);
    const range=this.camera.position.distanceTo(this.controls.target);
    // Whole-dataset clipping is unsuitable after zooming into centimeter/raw
    // sized details. Keep precision tied to the current orbit distance.
    this.controls.minDistance=Math.max(radius*1e-8,1e-8);
    const near=Math.max(1e-8,Math.min(radius/1000,range/1000));
    const far=Math.max(near*100,this.camera.position.distanceTo(box.getCenter(new THREE.Vector3()))+radius*2);
    if(Math.abs(this.camera.near-near)>near*.01||Math.abs(this.camera.far-far)>far*.01){this.camera.near=near;this.camera.far=far;this.camera.updateProjectionMatrix();}
  }
  updateViewSizes() {
    if (this.pendingFit) this.fitBounds(this.pendingFit);
    for (const view of this.views.length
      ? this.views
      : [{ camera: this.camera, element: this.container }]) {
      const aspect =
        view.element.clientWidth / Math.max(1, view.element.clientHeight);
      if (!aspect) continue;
      if (view.camera.isPerspectiveCamera) view.camera.aspect = aspect;
      else {
        const h = view.camera.top - view.camera.bottom;
        view.camera.left = (-h * aspect) / 2;
        view.camera.right = (h * aspect) / 2;
      }
      view.camera.updateProjectionMatrix();
    }
  }
  renderViews() {
    const renderer = this.renderer,
      rect = this.container.getBoundingClientRect();
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, rect.width, rect.height);
    renderer.clear();
    const views = this.views.length
      ? this.views
      : [
          {
            id: "main",
            camera: this.camera,
            controls: this.controls,
            element: this.container,
          },
        ];
    for (const view of views) {
      if (
        !view.element.clientWidth ||
        !view.element.clientHeight ||
        (view.id !== "main" && !this.region && !this.section)
      )
        continue;
      if(view.controls.update())this.lastMotion=performance.now();
      if(view.id==='main')this.updateClipping();
      const box = view.element.getBoundingClientRect(),
        viewport = {
          x: box.left - rect.left,
          y: rect.bottom - box.bottom,
          width: box.width,
          height: box.height,
        };
      for(const layer of this.pointLayers()){
      const u = layer.uniforms;
      if(layer!==this){u.sectionMatrix.value.copy(this.uniforms.sectionMatrix.value);u.sectionA.value.copy(this.uniforms.sectionA.value);u.sectionU.value.copy(this.uniforms.sectionU.value);u.sectionParams.value.copy(this.uniforms.sectionParams.value);u.sectionScale.value=this.uniforms.sectionScale.value;u.sectionLength.value=this.uniforms.sectionLength.value;u.pointSize.value=this.uniforms.pointSize.value;}
      u.sectionEnabled.value=view.id!=='main'&&!!this.section;
      u.sectionFlatten.value=view.id==='section';
      u.regionEnabled.value = view.id !== "main" && !!this.region;
      if (this.region) {
        u.regionCenter.value.fromArray(this.region.center);
        u.regionHalf.value.fromArray(this.region.half);
        u.regionAngle.value.set(
          Math.cos(this.region.angle),
          Math.sin(this.region.angle),
        );
      }
      }
      if (this.regionHelper) this.regionHelper.visible = view.id === "main";
      if(this.sectionHelper)this.sectionHelper.visible=view.id==='main';
      renderer.setViewport(
        viewport.x,
        viewport.y,
        viewport.width,
        viewport.height,
      );
      renderer.setScissor(
        viewport.x,
        viewport.y,
        viewport.width,
        viewport.height,
      );
      renderer.setScissorTest(true);
      if (this.edlEnabled)
        this.edl.render(renderer, this.scene, view.camera, viewport);
      else renderer.render(this.scene, view.camera);
    }
    renderer.setScissorTest(false);
  }
  setRegion(region, fit = true) {
    this.region = region;
    if (this.regionHelper) {
      this.scene.remove(this.regionHelper);
      this.regionHelper.geometry.dispose();
      this.regionHelper.material.dispose();
      this.regionHelper = null;
    }
    if (region) {
      const geometry = new THREE.EdgesGeometry(
        new THREE.BoxGeometry(...region.half.map((v) => v * 2)),
      );
      this.regionHelper = new THREE.LineSegments(
        geometry,
        new THREE.LineBasicMaterial({ color: 0x65d8cb, depthTest: false }),
      );
      this.regionHelper.position.fromArray(region.center);
      this.regionHelper.rotation.z = region.angle;
      this.scene.add(this.regionHelper);
      if (fit)
        for (const view of this.views.filter((v) => v.id !== "main"))
          this.fit(view.id);
    }
    this.updateViewSizes();
  }
  setSection(section, fit=true){
    const previous=this.section;this.section=section;
    if(this.sectionHelper){this.scene.remove(this.sectionHelper);this.sectionHelper.geometry.dispose();this.sectionHelper.material.dispose();this.sectionHelper=null;}
    if(section){
      const s=section,length=Math.hypot(s.b[0]-s.a[0],s.b[1]-s.a[1]);
      this.uniforms.sectionMatrix.value.fromArray(s.matrix);this.uniforms.sectionA.value.fromArray(s.a);this.uniforms.sectionU.value.set((s.b[0]-s.a[0])/length,(s.b[1]-s.a[1])/length);
      this.uniforms.sectionParams.value.set(s.aspect,s.displacement,s.width,0);this.uniforms.sectionScale.value=s.scale;this.uniforms.sectionLength.value=length;
      const inverse=new THREE.Matrix4().fromArray(s.matrix).invert(),corners=sectionPolygon(s),points=[];
      for(const depth of [-1,1])for(let i=0;i<4;i++)for(const p of [corners[i],corners[(i+1)%4]])points.push(new THREE.Vector3(p[0],p[1],depth).applyMatrix4(inverse));
      for(const p of corners){points.push(new THREE.Vector3(...p,-1).applyMatrix4(inverse),new THREE.Vector3(...p,1).applyMatrix4(inverse));}
      this.sectionHelper=new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points),new THREE.LineBasicMaterial({color:0xf5c76a,depthTest:false}));this.sectionHelper.frustumCulled=false;this.scene.add(this.sectionHelper);
      if(fit&&(!previous||JSON.stringify(previous)!==JSON.stringify(section)))for(const id of ['top','section','side'])this.fit(id);
    }
    this.requestSchedule();
  }
  sectionViewRegion(){
    if(this.sectionBoundsCache?.section===this.section)return this.sectionBoundsCache.region;
    const s=this.section,m=s.matrix,dx=s.b[0]-s.a[0],dy=s.b[1]-s.a[1],length=Math.hypot(dx,dy),u=[dx/length,dy/length];
    const row=i=>[m[i],m[i+4],m[i+8],m[i+12]],w=row(3),x=row(0),y=row(1);
    const along=x.map((v,i)=>v*s.aspect*u[0]+y[i]*u[1]-w[i]*(s.a[0]*u[0]+s.a[1]*u[1]));
    const across=x.map((v,i)=>-v*s.aspect*u[1]+y[i]*u[0]+w[i]*(s.a[0]*u[1]-s.a[1]*u[0]-s.displacement));
    const planes=[along,along.map((v,i)=>length*w[i]-v),across.map((v,i)=>v+s.width/2*w[i]),across.map((v,i)=>s.width/2*w[i]-v),w].map(v=>new THREE.Plane(new THREE.Vector3(...v.slice(0,3)),v[3]).normalize());
    const box=this.root.box;
    for(const [i,axis]of ['x','y','z'].entries()){const normal=new THREE.Vector3();normal.setComponent(i,1);planes.push(new THREE.Plane(normal,-box.min[axis]),new THREE.Plane(normal.clone().negate(),box.max[axis]));}
    const bounds=new THREE.Box3();
    for(let i=0;i<planes.length;i++)for(let j=i+1;j<planes.length;j++)for(let k=j+1;k<planes.length;k++){
      const a=planes[i],b=planes[j],c=planes[k],bc=new THREE.Vector3().crossVectors(b.normal,c.normal),det=a.normal.dot(bc);if(Math.abs(det)<1e-10)continue;
      const point=bc.multiplyScalar(-a.constant).addScaledVector(new THREE.Vector3().crossVectors(c.normal,a.normal),-b.constant).addScaledVector(new THREE.Vector3().crossVectors(a.normal,b.normal),-c.constant).divideScalar(det);
      if(planes.every(p=>p.distanceToPoint(point)>=-1e-5))bounds.expandByPoint(point);
    }
    if(bounds.isEmpty())bounds.copy(box);
    const region={center:bounds.getCenter(new THREE.Vector3()).toArray(),half:bounds.getSize(new THREE.Vector3()).multiplyScalar(.5).toArray().map(v=>Math.max(v,.01)),angle:0};
    this.sectionBoundsCache={section:s,region};return region;
  }
  setPreview(preview, stroke = null) {
    if (stroke) {
      const value = {
        preview,
        stroke,
        inputAt: this.pendingSelectionPreview?.inputAt ?? performance.now(),
      };
      if (this.selectionStroke && this.brushFrameEpoch !== this.epoch)
        this.pendingSelectionPreview = value;
      else this.dispatchSelectionPreview(value);
      return;
    }
    this.selectionStroke = null;
    this.pendingSelectionPreview = null;
    this.applyPreview(preview);
  }
  dispatchSelectionPreview({ preview, stroke, inputAt }) {
    this.selectionStroke = stroke;
    this.brushInputAt = inputAt;
    this.applyPreview(preview);
  }
  applyPreview(preview) {
    const previous = this.preview;
    this.preview = preview ? { ...preview, ...this.editFilter(this.selectionExclusions) } : null;
    if(!previous&&!this.preview)return;
    this.uniforms.selectionColor.value.set(...(maskReferences(preview).length?[1,.15,.12]:[1,.85,.15]));
    this.epoch++;
    this.editRequestedAt = performance.now();
    for (const node of this.nodes.values())
      if (node.object) this.applyNode(node).catch(this.onError);
  }
  setTool(tool) {
    for (const view of this.views) {
      view.controls.enabled = tool === "navigate";
      view.controls.enableDamping = tool === "navigate";
      if (tool !== "navigate") view.controls.update();
    }
  }
  setBrush(operation, inputAt = performance.now()) {
    if (!operation) {
      this.brush = null;
      this.pendingBrush = null;
      this.epoch++;
      for (const n of this.nodes.values())
        if (n.object) this.applyNode(n).catch(this.onError);
      return;
    }
    const value = { operation, inputAt: this.pendingBrush?.inputAt ?? inputAt };
    if (this.brush && this.brushFrameEpoch !== this.epoch)
      this.pendingBrush = value;
    else this.dispatchBrush(value);
  }
  dispatchBrush({ operation, inputAt }) {
    const previousEpoch = this.epoch;
    const compatible = !this.brush || this.brush.id === operation.id;
    this.brush = operation;
    this.brushInputAt = inputAt;
    this.epoch++;
    this.editRequestedAt = inputAt;
    for (const n of this.nodes.values())
      if (n.object) {
        if (
          compatible &&
          n.evaluated === previousEpoch &&
          !this.mayAffect(n, operation)
        )
          n.evaluated = this.epoch;
        else this.applyNode(n).catch(this.onError);
      }
  }
  finishBrush(operation) {
    this.brush = null;
    this.pendingBrush = null;
    this.setOperations([...this.operations, operation]);
  }
  setLocked(id, locked) {
    const view = this.views.find((v) => v.id === id);
    if (!view) return;
    view.locked = locked;
    view.controls.enableRotate = !locked;
    if (locked) this.fit(id);
  }
  viewState() {
    return Object.fromEntries(
      this.views.map((v) => [
        v.id,
        {
          position: v.camera.position.toArray(),
          target: v.controls.target.toArray(),
          up: v.camera.up.toArray(),
          zoom: v.camera.zoom,
          locked: v.locked,
          height: v.camera.isOrthographicCamera
            ? v.camera.top - v.camera.bottom
            : null,
        },
      ]),
    );
  }
  restoreViews(states) {
    for (const view of this.views) {
      const state = states?.[view.id];
      if (!state || ![state.position,state.target,state.up].every(v=>Array.isArray(v) && v.length===3 && v.every(Number.isFinite)) ||
          !Number.isFinite(state.zoom) || state.zoom<=0 || !state.up.some(Boolean) ||
          state.position.every((x,i)=>x===state.target[i])) continue;
      if (view.id==='main') this.pendingFit=null;
      view.camera.position.fromArray(state.position);
      view.controls.target.fromArray(state.target);
      view.camera.up.fromArray(state.up);
      view.camera.zoom = state.zoom;
      view.locked = state.locked;
      view.controls.enableRotate = !state.locked;
      if (Number.isFinite(state.height) && state.height>0 && view.camera.isOrthographicCamera) {
        view.camera.top = state.height / 2;
        view.camera.bottom = -state.height / 2;
      }
      view.controls.update();
    }
    this.updateViewSizes();
  }
  workPoint(ndc, z) {
    this.camera.updateMatrixWorld();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(...ndc), this.camera);
    if (Math.abs(ray.ray.direction.z) < 1e-5)
      throw new Error("请调整视角后截取");
    const target = new THREE.Vector3();
    return (
      ray.ray
        .intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), target)
        ?.toArray() || null
    );
  }
  projectMeasurement(point, viewId = "main") {
    const view = this.views.find((v) => v.id === viewId);
    if (!view) return null;
    view.camera.updateMatrixWorld();
    const p = new THREE.Vector3(...point);
    if(viewId!=='main'&&this.section){if(!sectionHit(...point,this.section))return null;if(viewId==='section'){const q=sectionCoordinates(...point,this.section);p.set(q.s,0,point[2]);}}
    p.project(view.camera);
    return p.z >= -1 && p.z <= 1
      ? [
          ((p.x + 1) * view.element.clientWidth) / 2,
          ((1 - p.y) * view.element.clientHeight) / 2,
        ]
      : null;
  }
  pickMeasurement(ndc, viewId = "main", tolerance = 12, reference = false) {
    const view = this.views.find((v) => v.id === viewId);
    if (!view) return null;
    view.camera.updateMatrixWorld();
    const p = new THREE.Vector3();
    const {clientWidth:width,clientHeight:height}=view.element;
    if(!width||!height)return null;
    // Cull whole Potree blocks outside the cursor's pixel window. Section
    // coordinates are transformed per point, so keep their original path.
    let pickFrustum;
    if(viewId!=='section'&&Number.isFinite(tolerance)&&tolerance>=0){
      const sx=width/(2*tolerance+2),sy=height/(2*tolerance+2);
      const crop=new THREE.Matrix4().set(
        sx,0,0,-ndc[0]*sx, 0,sy,0,-ndc[1]*sy, 0,0,1,0, 0,0,0,1,
      );
      pickFrustum=new THREE.Frustum().setFromProjectionMatrix(
        crop.multiply(view.camera.projectionMatrix).multiply(view.camera.matrixWorldInverse));
    }
    let best = null,
      bestDistance = Infinity,
      bestDepth = Infinity;
    for (const node of this.nodes.values()) {
      if (!node.object?.visible) continue;
      if(pickFrustum&&node.box&&!pickFrustum.intersectsBox(node.box))continue;
      const positions = node.object.geometry.getAttribute("position"),
        indices = node.object.geometry.index?.array;
      if (!indices) continue;
      const drawn=Math.min(node.object.geometry.index.count,node.object.geometry.drawRange.count);
      for (let ordinal=0;ordinal<drawn;ordinal++) {
        const index=indices[ordinal];
        p.fromBufferAttribute(positions, index);
        const x = p.x,
          y = p.y,
          z = p.z;
        if(viewId!=='main'&&this.section){if(!sectionHit(x,y,z,this.section))continue;if(viewId==='section'){const q=sectionCoordinates(x,y,z,this.section);p.set(q.s,0,z);}}
        if (viewId !== "main" && this.region) {
          const { center, half, angle } = this.region,
            dx = p.x - center[0],
            dy = p.y - center[1];
          if (
            Math.abs(dx * Math.cos(angle) + dy * Math.sin(angle)) > half[0] ||
            Math.abs(-dx * Math.sin(angle) + dy * Math.cos(angle)) > half[1] ||
            Math.abs(p.z - center[2]) > half[2]
          )
            continue;
        }
        p.project(view.camera);
        if (p.z < -1 || p.z > 1) continue;
        const px=(p.x-ndc[0])*width/2,py=(p.y-ndc[1])*height/2;
        if(Math.abs(px)>tolerance||Math.abs(py)>tolerance)continue;
        const d = Math.hypot(px,py);
        if (
          d <= tolerance &&
          (d < bestDistance - 0.5 ||
            (Math.abs(d - bestDistance) <= 0.5 && p.z < bestDepth))
        ) {
           best = reference ? { datasetId:this.dataset.id,node, index, position: [x, y, z] } : [x, y, z];
          bestDistance = d;
          bestDepth = p.z;
        }
      }
    }
    return best;
  }
  async inspectPoint(reference, operations = this.operations) {
    if(reference.datasetId&&reference.datasetId!==this.dataset.id)throw Error('拾取点云与编辑目标不匹配');
    const stride = this.metadata.attributes.reduce((n, a) => n + a.size, 0);
    const buffer = await this.range("octree.bin", reference.node.offset + BigInt(reference.index * stride), BigInt(stride));
    const pointLabels = await this.pointLabels(reference.node,operations);
    return { ...pointProperties(buffer, this.metadata, operations,{index:reference.index,pointLabels}), node: reference.node.key, index: reference.index };
  }
  fit(viewId = "main") {
    if (!this.root) return;
    if(viewId==='section'&&this.section){
      const view=this.views.find(v=>v.id===viewId);if(!view)return;
      const s=this.section,length=Math.hypot(s.b[0]-s.a[0],s.b[1]-s.a[1])*s.scale;
      const attr=this.metadata.attributes.find(a=>a.name==='position'),lo=attr.min[2]-this.metadata.offset[2],hi=attr.max[2]-this.metadata.offset[2],radius=Math.max(length,hi-lo,1);
      const center=new THREE.Vector3(length/2,0,(lo+hi)/2);view.camera.position.copy(center).add(new THREE.Vector3(0,-radius*5,0));view.camera.up.set(0,0,1);view.controls.target.copy(center);
      const aspect=view.element.clientWidth/Math.max(1,view.element.clientHeight),h=Math.max((hi-lo)/2,length/2/Math.max(.1,aspect),.1)*1.1;
      view.camera.top=h;view.camera.bottom=-h;view.camera.near=.01;view.camera.far=radius*20;view.camera.zoom=1;view.controls.update();this.updateViewSizes();return;
    }
    if (viewId !== "main") {
      const view = this.views.find((v) => v.id === viewId);
      if (!view || (!this.region&&!this.section)) return;
      const { center, half, angle } = this.region || this.sectionViewRegion(),
        target = new THREE.Vector3(...center),
        radius = Math.max(...half, 1),
        c = Math.cos(angle),
        s = Math.sin(angle);
      const dir =
        viewId === "top"
          ? new THREE.Vector3(0, 0, 1)
          : viewId === "front"
            ? new THREE.Vector3(s, -c, 0)
            : new THREE.Vector3(c, s, 0);
      view.camera.up.copy(
        viewId === "top"
          ? new THREE.Vector3(-s, c, 0)
          : new THREE.Vector3(0, 0, 1),
      );
      view.camera.position.copy(target).addScaledVector(dir, radius * 5);
      view.controls.target.copy(target);
      const aspect =
          view.element.clientWidth / Math.max(1, view.element.clientHeight),
        width = viewId === "side" ? half[1] : half[0],
        height = viewId === "top" ? half[1] : half[2],
        h = Math.max(height, width / Math.max(0.1, aspect), 0.1) * 1.2;
      view.camera.top = h;
      view.camera.bottom = -h;
      view.camera.near = 0.01;
      view.camera.far = radius * 20;
      view.camera.zoom = 1;
      view.controls.update();
      this.updateViewSizes();
      return;
    }
    const position = this.metadata.attributes.find(
      (a) => a.name === "position",
    );
    const min = new THREE.Vector3(
        ...position.min.map((v, i) => v - this.metadata.offset[i]),
      ),
      max = new THREE.Vector3(
        ...position.max.map((v, i) => v - this.metadata.offset[i]),
      );
    this.fitBounds(new THREE.Box3(min,max));
  }
  fitBounds(bounds){
    const element = this.views.find(v=>v.id==='main')?.element || this.container;
    if (!element.clientWidth || !element.clientHeight) {
      this.pendingFit=bounds;
      return;
    }
    this.pendingFit=null;
    const damping=this.controls.enableDamping;
    this.controls.enableDamping=false;
    this.controls.update();
    const sphere = bounds.getBoundingSphere(new THREE.Sphere()),
      size = Math.max(sphere.radius, 1e-6);
    const aspect = element.clientWidth / Math.max(element.clientHeight, 1);
    this.camera.aspect = aspect;
    const vertical = THREE.MathUtils.degToRad(this.camera.fov) / 2,
      horizontal = Math.atan(Math.tan(vertical) * aspect),
      distance = (size / Math.sin(Math.min(vertical, horizontal))) * 1.08;
    const direction=new THREE.Vector3(0.15,-0.8,0.95);
    this.controls.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).addScaledVector(direction.normalize(),distance);
    this.camera.near = Math.max(size / 1000, 0.1);
    this.camera.far = distance + size * 30;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.updateClipping();
    this.controls.enableDamping=damping;
  }
  async load(node) {
    node.loading = true;
    this.loading++;
    const dataset = this.dataset;
    try {
      if (node.type === 2) await this.hierarchy(node);
      if(this.disposed || dataset!==this.dataset || !(this.owner || this).active || document.hidden)return;
      if (!node.size || !node.count) return;
      const stride=this.metadata.attributes.reduce((sum,a)=>sum+a.size,0);
      if(node.size!==BigInt(node.count*stride))throw Error('点块字节数与源点布局不匹配');
      const loadedCount=Math.min(node.count,node.requestCount??node.count);
      if(!loadedCount)return;
      const buffer = await this.range("octree.bin", node.offset, BigInt(loadedCount*stride));
      const decoded = await this.pool.run(
        "decode",
        {
          buffer,
          metadata: this.metadata,
          count: loadedCount,
          key: this.nodeKey(node),
        },
        [buffer],
      );
      if (this.disposed || dataset !== this.dataset){this.pool.run('forget',{key:this.nodeKey(node)}).catch(()=>{});return;}
      node.data = decoded;
      // A replacement block has a fresh worker cache, even during a stroke.
      node.committedEpoch = undefined;
      node.loadedCount=loadedCount;
      for (const category of decoded.categories)
        this.observedCategories.add(category);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(decoded.positions, 3),
      );
      geometry.setAttribute("rgb", new THREE.BufferAttribute(decoded.rgb, 3));
      for (const name of ["intensity", "time"])
        if (decoded[name])
          geometry.setAttribute(
            name,
            new THREE.BufferAttribute(decoded[name], 1),
          );
      geometry.setAttribute(
        "highlight",
        new THREE.BufferAttribute(new Uint8Array(loadedCount), 1),
      );
      geometry.setAttribute(
        "classificationColor",
        new THREE.BufferAttribute(
          new Float32Array(decoded.positions.length),
          3,
        ),
      );
      node.object = new THREE.Points(geometry, this.material);
      node.object.frustumCulled = false;
      node.object.visible = false;
      this.scene.add(node.object);
      await this.applyNode(node);
      node.used = performance.now();
    } catch (e) {
      if (e.name !== "AbortError" && !this.disposed) {
        node.failed = true;
        this.onError(e);
      }
    } finally {
      node.loading = false;
      this.loading--;
      this.requestSchedule();
    }
  }
  async applyNode(node) {
    if (node.applying) return node.applying;
    node.applying = (async () => {
      while (!this.disposed && node.object && node.evaluated !== this.epoch) {
        const epoch = this.epoch,
          object = node.object,
          start = performance.now();
        const liveStroke = this.selectionStroke && this.preview?.selection?.kind === 'brush' && !this.preview.rangeSelection && !this.brush;
        if (liveStroke && node.committedEpoch === this.editEpoch) {
          const {highlights} = await this.pool.run('highlight', {
            key: this.nodeKey(node), preview: this.preview, strokeId: this.selectionStroke.id,
          });
          if (this.disposed || node.object !== object) return;
          if (epoch !== this.epoch) { this.metrics.staleResults++; continue; }
          const attribute = object.geometry.getAttribute('highlight');
          attribute.array.set(highlights);
          attribute.needsUpdate = true;
          node.evaluated = epoch;
          this.metrics.editMs = performance.now() - start;
          continue;
        }
        const operations = this.operations.filter((op) => this.mayAffect(node, op));
        const pointLabels = await this.pointLabels(node,[...operations,this.preview,this.brush]);
        if(this.disposed||node.object!==object)return;
        const result = await this.pool.run("update", {
          key: this.nodeKey(node),
          operations,
          preview:
            this.preview && this.mayAffect(node, this.preview)
              ? this.preview
              : null,
          classColors: this.classColors,
          pointLabelDefinitions: pointLabels,
          brush:
            this.brush && this.mayAffect(node, this.brush) ? this.brush : null,
        });
        if (this.disposed || node.object !== object) return;
        if (epoch !== this.epoch) {
          this.metrics.staleResults++;
          continue;
        }
        const colors = object.geometry.getAttribute('classificationColor');
        colors.array.set(result.colors);
        colors.needsUpdate = true;
        const highlight = object.geometry.getAttribute('highlight');
        highlight.array.set(result.highlights);
        highlight.needsUpdate = true;
        node.committedEpoch = this.editEpoch;
        node.effective = result.effective;
        node.allIndices = result.indices;
        this.filterNode(node);
        node.evaluated = epoch;
        this.metrics.editMs = performance.now() - start;
        this.metrics.evaluatedPoints += node.loadedCount;
      }
    })();
    try {
      await node.applying;
    } finally {
      node.applying = null;
    }
  }
  requestSchedule() {
    if (this.disposed || !this.active || document.hidden || this.scheduleRequested) return;
    this.scheduleRequested = true;
    requestAnimationFrame((t) => {
      this.scheduleRequested = false;
      this.lastSchedule=t;
      if (!this.disposed) this.schedule().catch(this.onError);
    });
  }
  nodeKey(node) {
    return `${this.dataset.id}:${this.cacheNamespace}:${node.key}`;
  }
  async pointLabels(node, operations) {
    const labels = {};
    node.pointLabelCache ??= new Map();
    for(const ref of maskReferences(operations)){
      if(ref.sourceRevision!==this.dataset.revision)throw Error('Point-mask source mismatch');
      if(!node.pointLabelCache.has(ref.assetId)){
        const task=(async()=>{const response=await fetch(`/api/datasets/${this.dataset.id}/point-masks/${ref.assetId}/${node.key}?hash=${ref.manifestHash}&count=${node.count}`,{signal:this.abort.signal});
          if(response.status===204)return new Uint8Array(Math.ceil(node.count/8));if(!response.ok)throw Error('Unable to load point mask');
          const buffer=await response.arrayBuffer();if(buffer.byteLength!==Math.ceil(node.count/8))throw Error('Invalid point-mask size');return new Uint8Array(buffer);})();
        node.pointLabelCache.set(ref.assetId,task);task.catch(()=>node.pointLabelCache.delete(ref.assetId));
      }labels[ref.assetId]=await node.pointLabelCache.get(ref.assetId);
    }
    for (const op of operations) if (op?.type==='classifyPoints') {
      const ref=op.pointLabels;
      if(ref.sourceRevision!==this.dataset.revision)throw new Error('Point-label asset source mismatch');
      if(!node.pointLabelCache.has(ref.assetId)){
        const task=(async()=>{
          const response=await fetch(`/api/datasets/${this.dataset.id}/point-labels/${ref.assetId}/${node.key}?hash=${ref.manifestHash}&labels=${ref.labelCount}&count=${node.count}`,{signal:this.abort.signal});
          if(response.status===204)return new Uint32Array(node.count);
          if(!response.ok)throw new Error('Unable to load point-label asset');
          const buffer=await response.arrayBuffer();if(buffer.byteLength!==node.count*4)throw new Error('Point-label node size mismatch');return new Uint32Array(buffer);
        })();
        node.pointLabelCache.set(ref.assetId,task);task.catch(()=>node.pointLabelCache.delete(ref.assetId));
      }
      labels[ref.assetId]=await node.pointLabelCache.get(ref.assetId);
    }
    return labels;
  }
  mayAffect(node, op) {
    if (op.type === 'classifyPoints') return true;
    this.operationBounds ??= new WeakMap();
    if (op.scope) {
      const bound = regionBounds(op.scope);
      if (
        !node.box.intersectsBox(
          new THREE.Box3(
            new THREE.Vector3(...bound.min),
            new THREE.Vector3(...bound.max),
          ),
        )
      )
        return false;
    }
    if (op.invert || op.selection?.kind==='section' || op.rangeSelection) return true;
    if (op.selection?.kind === "brush") {
      const expr = op.selection,
        m = expr.matrix;
      let bounds = this.operationBounds.get(op);
      if (!bounds) {
        bounds = [Infinity, Infinity, -Infinity, -Infinity];
        for (const [x, y, r] of expr.samples) {
          bounds[0] = Math.min(bounds[0], ((x - r) / expr.viewport[0]) * 2 - 1);
          bounds[2] = Math.max(bounds[2], ((x + r) / expr.viewport[0]) * 2 - 1);
          bounds[1] = Math.min(bounds[1], 1 - ((y + r) / expr.viewport[1]) * 2);
          bounds[3] = Math.max(bounds[3], 1 - ((y - r) / expr.viewport[1]) * 2);
        }
        this.operationBounds.set(op, bounds);
      }
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      for (const x of [node.box.min.x, node.box.max.x])
        for (const y of [node.box.min.y, node.box.max.y])
          for (const z of [node.box.min.z, node.box.max.z]) {
            const w = m[3] * x + m[7] * y + m[11] * z + m[15];
            if (w <= 0) return true;
            const px = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w,
              py = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
            minX = Math.min(minX, px);
            maxX = Math.max(maxX, px);
            minY = Math.min(minY, py);
            maxY = Math.max(maxY, py);
          }
      return (
        maxX >= bounds[0] - 1e-7 &&
        minX <= bounds[2] + 1e-7 &&
        maxY >= bounds[1] - 1e-7 &&
        minY <= bounds[3] + 1e-7
      );
    }
    const cached = this.operationBounds.get(op);
    if (cached) return node.box.intersectsBox(cached);
    const expr = op.selection || {
      kind: "screen",
      matrix: op.matrix,
      polygon: op.polygon,
    };
    const bounds = (selection) => {
      if (selection.kind === "union")
        return bounds(selection.children[0]).union(
          bounds(selection.children[1]),
        );
      if (selection.kind === "intersection")
        return bounds(selection.children[0]).intersect(
          bounds(selection.children[1]),
        );
      if (selection.kind === "difference") return bounds(selection.children[0]);
      // Perspective near-plane crossings require conservative inclusion.
      if (selection.kind === "brush" || selection.kind === 'predicate' || selection.kind==='section' || selection.kind==='region' || selection.kind==='pointMask')
        return new THREE.Box3(
          new THREE.Vector3(-1e30, -1e30, -1e30),
          new THREE.Vector3(1e30, 1e30, 1e30),
        );
      if (!selection.matrix) return node.box.clone();
      const inverse = new THREE.Matrix4().fromArray(selection.matrix).invert(),
        xs = selection.polygon.map((p) => p[0]),
        ys = selection.polygon.map((p) => p[1]),
        result = new THREE.Box3();
      for (const x of [Math.min(...xs), Math.max(...xs)])
        for (const y of [Math.min(...ys), Math.max(...ys)])
          for (const z of selection.depth || [-1, 1])
            result.expandByPoint(
              new THREE.Vector3(x, y, z).applyMatrix4(inverse),
            );
      return result;
    };
    const box = bounds(expr).expandByScalar(0.00001);
    this.operationBounds.set(op, box);
    return node.box.intersectsBox(box);
  }
  setOperations(operations) {
    if (this.operations.length === operations.length && this.operations.every((op, i) => op === operations[i])) return;
    this.editEpoch++;
    this.operations = operations;
    this.epoch++;
    this.editRequestedAt = performance.now();
    for (const node of this.nodes.values())
      if (node.object) {
        this.applyNode(node).catch(this.onError);
      }
  }
  setClasses(classes) {
    const colors = Object.fromEntries(classes.map((c) => [c.id, c.color]));
    if (JSON.stringify(colors) === JSON.stringify(this.classColors)) return;
    this.classColors = colors;
    this.editEpoch++;
    this.epoch++;
    this.editRequestedAt = performance.now();
    for (const node of this.nodes.values())
      if (node.object) this.applyNode(node).catch(this.onError);
  }
  async schedule() {
    if (!this.root || this.disposed || !this.active || globalThis.document?.hidden) return;
    const active = this.views.length
      ? this.views.filter(
          (v) =>
            v.element.clientWidth &&
            v.element.clientHeight &&
             (v.id === "main" || this.region || this.section),
        )
      : [{ camera: this.camera, id: "main" }];
    if(!active.length)return;
    const frustums = active.map((view) => {
      view.camera.updateMatrixWorld();
      return {
        view,
        frustum: new THREE.Frustum().setFromProjectionMatrix(
          new THREE.Matrix4().multiplyMatrices(
            view.camera.projectionMatrix,
            view.camera.matrixWorldInverse,
          ),
        ),
      };
    });
    const bounds = this.region ? regionBounds(this.region) : null;
    const localBox = bounds
      ? new THREE.Box3(
          new THREE.Vector3(...bounds.min),
          new THREE.Vector3(...bounds.max),
        )
      : null;
    const layers=this.pointLayers().filter(layer=>layer.root&&layer.layerVisible&&!layer.failed),budget=Math.max(1,Math.floor(this.budget));
    const references=layers.filter(layer=>layer!==this),activeShare=layers.includes(this)?(references.length?Math.ceil(budget*.6):budget):0;
    const shares=new Map([[this,activeShare]]);references.forEach((layer,i)=>shares.set(layer,Math.floor((budget-activeShare)/references.length)+(i<(budget-activeShare)%references.length?1:0)));
    const sizeVector=new THREE.Vector3();
    const priority = (sceneBox) => {
      const size = sceneBox.getSize(sizeVector).length();
      const value = Math.max(
        ...active.map(
          (view) =>
            size /
            Math.max(
              1,
              view.camera.isOrthographicCamera
                ? (view.camera.top - view.camera.bottom) / view.camera.zoom
                : sceneBox.distanceToPoint(view.camera.position),
            ),
        ),
      );
      const weighted=this.section&&this.sectionMayAffect({box:sceneBox})?value*8:value;
      return weighted;
    };
    const wanted = [],allocations=new Map();
    for(const layer of layers){
    const queue=new LodQueue();let remaining=shares.get(layer)||0;
    const layerStart=wanted.length;
    const nodeLimit=Math.max(181,Math.ceil(remaining/12000));
    const enqueue=n=>{
      const sceneBox=n.box.clone().translate(layer.translation);
      if (
        !frustums.some(
          ({ view, frustum }) =>
             (view.id!=='main'&&this.section ? this.sectionMayAffect({box:sceneBox}) : frustum.intersectsBox(sceneBox)) &&
             (view.id === "main" || this.section || localBox?.intersectsBox(sceneBox)),
        ) &&
        n !== layer.root
      )
        return;
      queue.push(n,priority(sceneBox));
    };
    enqueue(layer.root);
    while (queue.items.length && remaining>0) {
      const {node:n}=queue.pop();
      // Resolved empty branches do not consume candidate slots. A proxy
      // still needs a hierarchy request even when its point count is zero.
      if (n.type !== 2 && !n.count) {
        for (const child of n.children) enqueue(child);
        continue;
      }
      const take=Math.min(n.count||0,remaining);allocations.set(n,take);n.requestCount=take;wanted.push({node:n,layer});remaining-=take;
      if (wanted.length-layerStart>=nodeLimit) break;
      if (remaining>0 && n.type !== 2) for(const child of n.children)enqueue(child);
    }
    }
    const keys = new Set(wanted.map(({node}) => node));
    const all=this.pointLayers().flatMap(layer=>[...layer.nodes.values()].map(node=>({node,layer})));
    for(const {node:n,layer}of all)if(n.object){
      n.object.visible=keys.has(n)&&n.evaluated!==undefined&&(n.object.visible||n.evaluated===layer.epoch);
      n.object.geometry.setDrawRange(0,allocations.get(n)||0);
    }
    let loading=this.pointLayers().reduce((sum,layer)=>sum+layer.loading,0);
    const overCacheBudget=all.reduce((sum,{node})=>sum+(node.data?node.loadedCount:0),0)>budget*2.5;
    for (const {node:n,layer} of wanted) {
      n.used = performance.now();
      if(n.object&&(n.loadedCount<n.requestCount||overCacheBudget&&n.loadedCount>n.requestCount)&&!n.applying&&!n.loading&&loading<2){
        if(n.evaluated===layer.epoch&&n.object.visible){
          if(n.fallback){this.scene.remove(n.fallback);n.fallback.geometry.dispose();}
          n.fallback=n.object;n.fallbackEpoch=layer.epoch;
        }
        else {this.scene.remove(n.object);n.object.geometry.dispose();}
        this.pool.run('forget',{key:layer.nodeKey(n)}).catch(()=>{});n.pointLabelCache?.clear();delete n.object;delete n.data;delete n.effective;delete n.allIndices;delete n.evaluated;
      }
      // Proxy nodes still need their hierarchy, but resolved empty nodes have
      // nothing to load. Retrying them each frame inflates the loading count
      // and can starve nonempty nodes later in the queue.
      if(!n.object&&!n.loading&&!n.failed&&loading<2&&(n.type===2||(n.size>0n&&n.requestCount>0))){loading++;layer.load(n);}
    }
    for(const {node:n,layer} of all)if(n.fallback&&(!keys.has(n)||n.object?.visible||n.failed||n.fallbackEpoch!==layer.epoch)){
      this.scene.remove(n.fallback);n.fallback.geometry.dispose();delete n.fallback;
    }
    let cached=all.filter(({node})=>node.data),cachedPoints=cached.reduce((sum,{node})=>sum+node.loadedCount,0);
    if(cachedPoints>budget*2.5)for (const {node:n,layer} of cached.sort((a,b)=>a.node.used-b.node.used))
      if (cachedPoints > budget * 2.5 && n.object && !keys.has(n) && !n.applying) {
        cachedPoints -= n.loadedCount;
        this.scene.remove(n.object);
        n.object.geometry.dispose();
        (n.pointLabelCache?.clear(), this.pool.run("forget", { key: layer.nodeKey(n) })).catch(() => {});
        delete n.object;
        delete n.data;
        delete n.effective;
        delete n.allIndices;
        delete n.evaluated;
        delete n.highlightStats;
      }
    const visible = [...this.nodes.values()].filter((n) => n.object?.visible);
    const drawn=n=>Math.min(n.object.geometry.index.count,n.object.geometry.drawRange.count);
    const layerStats=this.pointLayers().map(layer=>({datasetId:layer.dataset?.id,name:layer.metadata?.name,visible:layer.layerVisible,reference:layer!==this,translation:layer.translation.toArray(),budget:shares.get(layer)||0,visiblePoints:[...layer.nodes.values()].filter(n=>n.object?.visible).reduce((sum,n)=>sum+drawn(n),0),cachedPoints:[...layer.nodes.values()].reduce((sum,n)=>sum+(n.data?n.loadedCount:0),0),loading:layer.loading,failed:!!layer.failed}));
    const intervals = [...this.metrics.frameIntervals].sort((a, b) => a - b);
    const selected = visible.reduce((sum, n) => sum + selectedInDrawRange(n,drawn(n)), 0);
    this.renderer.domElement.dataset.diagnostics = JSON.stringify({
      sampledAt: Date.now(),
      epoch: this.epoch,
      settled: this.pointLayers().every(layer=>[...layer.nodes.values()].every(n=>!n.object||n.evaluated===layer.epoch)),
      loadedNodes: cached.filter(({node}) => node.data).length,
      loading,
      cachedPoints,
      visiblePoints: visible.reduce(
        (sum, n) => sum + drawn(n),
        0,
      ),
      selectedPoints: selected,
      readBytes: this.metrics.readBytes,
      editMs: this.metrics.editMs,
      interactionMs: this.metrics.interactionMs,
      frameP95Ms: intervals[Math.floor(intervals.length * 0.95)] || 0,
      staleResults: this.metrics.staleResults,
      frameMs: this.metrics.frameMs,
      views: this.views.filter(
        (v) => v.element.clientWidth && (v.id === "main" || this.region || this.section),
      ).length,
      mainCamera: this.selection([], false, "main").matrix,
      navigation:{mode:this.navigationMode||'orbit',position:this.camera.position.toArray(),target:this.controls.target.toArray(),distance:this.controls.getDistance(),near:this.camera.near,far:this.camera.far,enabled:this.controls.enabled,rotate:this.controls.enableRotate,zoomToCursor:this.controls.zoomToCursor},
      sceneOrigin:this.metadata.offset,layers:layerStats,totalVisiblePoints:layerStats.reduce((sum,l)=>sum+l.visiblePoints,0),pointBudget:budget,workerCount:this.pool.workers.length,activeReads:this.readQueue.active,
    });
    this.onStats({
      selected,
      visible: visible.reduce((s, n) => s + drawn(n), 0),
      nodes: visible.length,
      loading,
      cached: cachedPoints,layers:layerStats,
      source: this.metadata.points,
      metrics: { ...this.metrics },
      observedCategories: [...this.observedCategories].sort((a, b) => a - b),
      epoch: this.epoch,
      settled: [...this.nodes.values()].every(
        (n) => !n.object || n.evaluated === this.epoch,
      ),
    });
  }
  score(n) {
    const views = this.views.filter(
      (v) => v.element.clientWidth && (v.id === "main" || this.region),
    );
    return Math.max(
      ...(views.length ? views.map((v) => v.camera) : [this.camera]).map(
        (camera) =>
          n.box.getSize(new THREE.Vector3()).length() /
          Math.max(
            1,
            camera.isOrthographicCamera
              ? (camera.top - camera.bottom) / camera.zoom
              : n.box.distanceToPoint(camera.position),
          ),
      ),
    );
  }
  selection(polygon, invert = false, viewId = "main", depth = null) {
    const camera =
      this.views.find((v) => v.id === viewId)?.camera || this.camera;
    camera.updateMatrixWorld();
    return {
      polygon,
      matrix: new THREE.Matrix4()
        .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .toArray(),
      invert,
      ...(depth ? { depth } : {}),
    };
  }
  setMode(mode) {
    if (
      ![
        "rgb",
        "height",
        "classification",
        "intensity",
        "time",
      ].includes(mode)
    )
      throw new Error("Unknown color mode");
    this.mode = mode;
    this.uniforms.mode.value = {
      rgb: 0,
      height: 1,
      classification: 2,
      intensity: 4,
      time: 5,
    }[mode];
    this.updateColorMapping();
  }
  setRenderStyle(style) {
    const next = resolveRenderStyle(style, this.renderMetadata());
    const filterChanged =
      JSON.stringify(this.renderStyle?.hiddenClasses) !==
      JSON.stringify(next.hiddenClasses);
    this.renderStyle = next;
    this.hiddenClasses = new Set(next.hiddenClasses);
    this.uniforms.pointSize.value = next.pointSize;
    this.edlEnabled = next.edl;
    this.setMode(next.mode);
    if (filterChanged) {
      this.cancelActiveBrush?.();
      for (const node of this.nodes.values())
        if (node.object) this.filterNode(node);
      this.requestSchedule();
    }
  }
  updateColorMapping() {
    if (!this.renderStyle) return;
    const channel = this.renderStyle.channels[this.mode];
    this.uniforms.gamma.value =
      channel?.gamma ?? (this.mode === "rgb" ? this.renderStyle.rgbGamma : 1);
    if (!channel) return;
    const [min, max] = mappedRange(this.renderStyle, this.metadata, this.mode);
    const origin =
      this.mode === "height"
        ? this.metadata?.offset[2] || 0
        : this.mode === "time"
          ? (attributeRange(this.metadata, "time")?.[0] ?? 0)
          : 0;
    this.uniforms.valueRange.value.set(min - origin, max - origin);
    this.uniforms.reverseRamp.value = channel.reverse;
    if (this.rampName !== channel.ramp) {
      this.uniforms.ramp.value?.dispose();
      const texture = new THREE.DataTexture(rampBytes(channel.ramp), 256, 1);
      texture.minFilter = texture.magFilter = THREE.LinearFilter;
      texture.needsUpdate = true;
      this.uniforms.ramp.value = texture;
      this.rampName = channel.ramp;
    }
  }
  filterNode(node) {
    if (!node.allIndices) return;
    const indices = this.hiddenClasses.size
      ? node.allIndices.filter(
          (i) => !this.hiddenClasses.has(node.effective[i]),
        )
      : node.allIndices;
    const geometry=node.object.geometry;
    // Deleting, undoing and toggling classes change the active prefix. Keep
    // one GPU allocation per resident block, including when all points hide.
    const capacity=geometry.getAttribute('position').count;
    if(!geometry.index)geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(capacity),1).setUsage(THREE.DynamicDrawUsage));
    const index=geometry.index;
    index.array.set(indices);
    index.count=indices.length;
    index.needsUpdate=true;
    node.highlightStats=null;
  }
  editFilter(selectionExclusions) {
    const excluded = selectionExclusions?.length
      ? [...new Set([...selectionExclusions,...this.renderStyle.hiddenClasses])]
      : this.renderStyle.hiddenClasses;
    return { ...(excluded.length ? { hiddenClasses:[...excluded] } : {}),
      ...(this.section ? {rangeSelection:{kind:'section',version:1,section:this.section}} : {}) };
  }
  sectionMayAffect(node){
    if(!this.section)return true;
    const s=this.section,coords=[];
    for(const x of [node.box.min.x,node.box.max.x])for(const y of [node.box.min.y,node.box.max.y])for(const z of [node.box.min.z,node.box.max.z]){
      const p=sectionCoordinates(x,y,z,s);if(!p)return true;coords.push(p);
    }
    return Math.max(...coords.map(p=>p.s))>=0&&Math.min(...coords.map(p=>p.s))<=coords[0].length&&Math.max(...coords.map(p=>p.t))>=-s.width*s.scale/2&&Math.min(...coords.map(p=>p.t))<=s.width*s.scale/2;
  }
  renderMetadata() {
    return this.metadata;
  }
  refreshEdits() {
    this.epoch++;
    this.editRequestedAt = performance.now();
    for (const n of this.nodes.values())
      if (n.object) this.applyNode(n).catch(this.onError);
  }
  clear() {
    for(const n of this.nodes.values())if(n.fallback){this.scene.remove(n.fallback);n.fallback.geometry.dispose();}
    this.observedCategories.clear();
    for (const n of this.nodes.values())
      if (n.object) {
        this.scene.remove(n.object);
        n.object.geometry.dispose();
        (n.pointLabelCache?.clear(), this.pool.run("forget", { key: this.nodeKey(n) })).catch(() => {});
      }
    this.nodes.clear();
    this.root = null;
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.abort?.abort();
    for(const layer of this.references.values())layer.dispose();this.references.clear();
    if(this.owner){this.clear();this.pool.releaseScope(`${this.dataset?.id}:${this.cacheNamespace}`);this.material.dispose();this.uniforms.ramp.value?.dispose();return;}
    this.renderer.setAnimationLoop(null);
    this.resize.disconnect();
    this.controls.dispose();
    this.views
      .filter((v) => v.id !== "main")
      .forEach((v) => v.controls.dispose());
    this.regionHelper?.geometry.dispose();
    this.regionHelper?.material.dispose();
    this.sectionHelper?.geometry.dispose();
    this.sectionHelper?.material.dispose();
    this.clear();
    this.pool.dispose();
    this.material.dispose();
    this.uniforms.ramp.value?.dispose();
    this.edl.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

}
