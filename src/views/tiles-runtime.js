import { LRUCache } from '3d-tiles-renderer/core';
import * as THREE from "three";
import { OrbitControls } from "./orbit-controls.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { TilesRenderer, WGS84_ELLIPSOID } from "3d-tiles-renderer/three";
import { GLTFExtensionsPlugin } from "3d-tiles-renderer/three/plugins";
import { ImplicitTilingPlugin } from "3d-tiles-renderer/core/plugins";
import { CrunchTextures } from './crunch-textures.js';

export class TilesRuntime {
  constructor(host, resource, { onStats, onError, onView, onSelection }) {
    Object.assign(this, {
      host,
      resource,
      onStats,
      onError,
      onView,
      onSelection,
      active: true,
      frames: 0,
      models: new Set(),
      started: performance.now(),
    });
    this.view = structuredClone(resource.view || {});
    this.views = [{ id: 'main', element: host }];
    this.metadata = { offset: [0, 0, 0] };
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#18212d");
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1e8);
    this.camera.up.set(0, 0, 1);
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.canvas = this.renderer.domElement;
    this.canvas.dataset.tiles = "true";
    this.canvas.setAttribute("aria-label", "3D Tiles viewport");
    host.append(this.canvas);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x777788, 3));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(1, -2, 3);
    this.scene.add(light);
    this.tiles = new TilesRenderer(resource.url);
    this.tiles.registerPlugin(new ImplicitTilingPlugin());
    this.tiles.setCamera(this.camera);
    this.tiles.errorTarget = 8;
    // Large tilesets often have hundreds of independent branches
    // under an empty root. Display ready branches without waiting for all
    // siblings to finish or retaining offscreen siblings in memory.
    this.tiles.loadAncestors = false;
    this.tiles.loadSiblings = false;
    // External tileset JSONs also occupy cache entries. A small count limit
    // can fill with hierarchy alone, leaving no room to request mesh tiles.
    // Bound each viewport separately to avoid starving another open view.
    const priority = this.tiles.lruCache.unloadPriorityCallback;
    this.tiles.lruCache = new LRUCache();
    this.tiles.lruCache.unloadPriorityCallback = priority;
    this.tiles.lruCache.minBytesSize = 2 * 1024 ** 3;
    this.tiles.lruCache.maxBytesSize = 3 * 1024 ** 3;
    this.draco = new DRACOLoader().setDecoderPath("/tiles-decoders/draco/");
    this.ktx = new KTX2Loader()
      .setTranscoderPath("/tiles-decoders/basis/")
      .detectSupport(this.renderer);
    this.tiles.registerPlugin(
      new GLTFExtensionsPlugin({
        plugins: [(this.crunch = new CrunchTextures()).plugin],
        dracoLoader: this.draco,
        ktxLoader: this.ktx,
        meshoptDecoder: MeshoptDecoder,
        autoDispose: false,
      }),
    );
    this.scene.add(this.tiles.group);
    this.tiles.addEventListener("load-model", (e) => {
      this.models.add(e.scene);
      this.applyWireframe(e.scene);
      this.loadMs ??= performance.now() - this.started;
      this.onError("");
    });
    this.tiles.addEventListener("dispose-model", (e) => {
      if (this.selectedObject && e.scene.getObjectById(this.selectedObject.id)) this.clearSelection();
      this.models.delete(e.scene);
    });
    this.tiles.addEventListener("load-error", (e) => {
      if (!this.disposed)
        this.onError(
          `${e.error?.message || "Tile loading failed"}: ${e.url || ""}`,
        );
    });
    this.controls.addEventListener("end", () => {
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => this.saveView(), 300);
    });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    document.addEventListener(
      "visibilitychange",
      (this.visibility = () => this.setActive(this.active)),
    );
    this.resize();
    this.tick();
  }
  resize() {
    const { width, height } = this.host.getBoundingClientRect();
    if (!width || !height) return;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
  initializeBounds() {
    const sphere = new THREE.Sphere();
    if (
      !this.tiles.getBoundingSphere(sphere) ||
      !Number.isFinite(sphere.radius) ||
      sphere.radius <= 0
    )
      return;
    this.origin = sphere.center.clone();
    this.radius = sphere.radius;
    this.tiles.group.position.copy(this.origin).negate();
    this.tiles.group.updateMatrixWorld(true);
    this.georeferenced = this.origin.length() > 6e6 && this.origin.length() < 7e6;
    this.measureFrame = new THREE.Matrix4();
    if (this.georeferenced) {
      const { lat, lon } = WGS84_ELLIPSOID.getPositionToCartographic(this.origin, {});
      const east = new THREE.Vector3(), north = new THREE.Vector3(), up = new THREE.Vector3();
      WGS84_ELLIPSOID.getEastNorthUpAxes(lat, lon, east, north, up);
      this.measureFrame.makeBasis(east, north, up);
      this.camera.up.copy(up);
    }
    this.measureInverse = this.measureFrame.clone().invert();
    this.camera.near = Math.max(0.01, this.radius / 100000);
    this.camera.far = Math.max(1000, this.radius * 100);
    this.camera.updateProjectionMatrix();
    this.fit();
    const v = this.resource.view;
    if (v?.position && v?.target) {
      this.camera.position.fromArray(v.position);
      this.controls.target.fromArray(v.target);
      this.controls.update();
    }
    this.initialized = true;
  }
  fit() {
    if (!this.radius) return;
    const damping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    const up = this.camera.up,
      east = new THREE.Vector3(1, 0, 0);
    if (Math.abs(east.dot(up)) > 0.95) east.set(0, 1, 0);
    east.addScaledVector(up, -east.dot(up)).normalize();
    const north = new THREE.Vector3().crossVectors(up, east);
    const distance =
      (this.radius /
        Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) /
        Math.min(1, this.camera.aspect)) *
      1.12;
    this.camera.position
      .copy(east)
      .addScaledVector(north, -1)
      .addScaledVector(up, 0.8)
      .normalize()
      .multiplyScalar(distance);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
    this.controls.enableDamping = damping;
    this.saveView();
  }
  setWireframe(value) {
    this.wireframe = value;
    this.tiles.forEachLoadedModel((scene) => this.applyWireframe(scene));
  }
  setQuality(errorTarget) {
    this.tiles.errorTarget = errorTarget;
  }
  pick(ndc) {
    if (!this.initialized) return null;
    this.camera.updateMatrixWorld();
    this.tiles.group.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    ray.firstHitOnly = true;
    ray.setFromCamera(new THREE.Vector2(...ndc), this.camera);
    return ray.intersectObject(this.tiles.group, true)[0] || null;
  }
  pickMeasurement(ndc) {
    const hit = this.pick(ndc);
    return hit ? hit.point.clone().applyMatrix4(this.measureInverse).toArray() : null;
  }
  projectMeasurement(point) {
    if (!this.initialized) return null;
    this.camera.updateMatrixWorld();
    const p = new THREE.Vector3(...point).applyMatrix4(this.measureFrame).project(this.camera);
    return p.z >= -1 && p.z <= 1
      ? [(p.x + 1) * this.host.clientWidth / 2, (1 - p.y) * this.host.clientHeight / 2] : null;
  }
  select(ndc) {
    const hit = this.pick(ndc);
    this.clearSelection();
    if (!hit?.object.isMesh) return null;
    this.selectedObject = hit.object;
    this.selectionBox = new THREE.BoxHelper(hit.object, 0xffce62);
    this.scene.add(this.selectionBox);
    const info = {
      name: hit.object.name || hit.object.type,
      coordinates: hit.point.clone().add(this.origin).toArray(),
      local: hit.point.clone().applyMatrix4(this.measureInverse).toArray(),
      triangles: (hit.object.geometry?.index?.count || hit.object.geometry?.attributes.position?.count || 0) / 3,
    };
    this.onSelection?.(info);
    this.publish();
    return info;
  }
  clearSelection() {
    if (this.selectionBox) {
      this.scene.remove(this.selectionBox);
      this.selectionBox.dispose();
      this.selectionBox = null;
    }
    this.selectedObject = null;
    this.onSelection?.(null);
  }
  focusSelection() {
    if (!this.selectedObject) return;
    const sphere = new THREE.Box3().setFromObject(this.selectedObject).getBoundingSphere(new THREE.Sphere());
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    const distance = Math.max(sphere.radius, .01) / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) / Math.min(1, this.camera.aspect) * 1.12;
    this.controls.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).addScaledVector(direction, distance);
    this.controls.update();
    this.saveView();
  }
  setMeasurements(workspace) {
    this.view.measurements = workspace.measurements;
    this.view.measurementUnit = workspace.measurementUnit;
    this.view.measurementCrs = workspace.measurementCrs;
    this.saveView();
  }
  applyWireframe(scene) {
    scene.traverse((obj) => {
      if (obj.isMesh)
        for (const material of Array.isArray(obj.material)
          ? obj.material
          : [obj.material])
          material.wireframe = !!this.wireframe;
    });
  }
  publish() {
    const data = {
      ready: this.models.size > 0,
      active: this.active && !document.hidden,
      frames: this.frames,
      loaded: this.models.size,
      visible: this.tiles.visibleTiles.size,
      loadMs: this.loadMs || 0,
      width: this.canvas.width,
      height: this.canvas.height,
      origin: this.origin?.toArray(),
      measurementBasis: this.measureFrame?.elements.filter((_, i) => [0, 1, 2, 4, 5, 6, 8, 9, 10].includes(i)),
      position: this.camera.position.toArray(),
      target: this.controls.target.toArray(),
      triangles: this.renderer.info.render.triangles,
      wireframe: !!this.wireframe,
      downloading: this.tiles.stats.downloading,
      parsing: this.tiles.stats.parsing,
      failed: this.tiles.stats.failed,
      georeferenced: !!this.georeferenced,
      selected: !!this.selectedObject,
      measurements: this.view.measurements?.length || 0,
    };
    this.host.dataset.diagnostics = JSON.stringify(data);
    this.onStats(data);
  }
  tick = () => {
    if (this.disposed || !this.active || document.hidden) return;
    this.controls.update();
    this.camera.updateMatrixWorld();
    this.tiles.setResolutionFromRenderer(this.camera, this.renderer);
    this.tiles.update();
    if (!this.initialized) this.initializeBounds();
    if (this.selectionBox) {
      let visible = true;
      for (let obj = this.selectedObject; obj; obj = obj.parent) visible &&= obj.visible;
      this.selectionBox.visible = visible;
    }
    this.renderer.render(this.scene, this.camera);
    this.frames++;
    if (performance.now() - (this.lastStats || 0) > 150) {
      this.lastStats = performance.now();
      this.publish();
    }
    this.frame = requestAnimationFrame(this.tick);
  };
  setActive(active) {
    this.active = active;
    cancelAnimationFrame(this.frame);
    if (active && !document.hidden) {
      this.resize();
      this.tick();
    } else this.saveView();
    this.publish();
  }
  saveView() {
    if (this.initialized && !this.disposed)
      this.onView({
        ...this.view,
        position: this.camera.position.toArray(),
        target: this.controls.target.toArray(),
      });
  }
  dispose() {
    if (this.disposed) return;
    this.saveView();
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    clearTimeout(this.saveTimer);
    this.observer.disconnect();
    document.removeEventListener("visibilitychange", this.visibility);
    this.controls.dispose();
    this.clearSelection();
    this.tiles.dispose();
    this.draco.dispose();
    this.ktx.dispose();
    this.crunch.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
