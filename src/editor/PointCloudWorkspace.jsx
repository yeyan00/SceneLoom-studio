import React, { useEffect, useRef, useState } from "react";
import { PointCloudRuntime } from "../pointcloud/runtime.js";
import { combineSelection, regionFromLine } from "../../shared/selection.mjs";
import { sectionLeaf, sectionPolygon } from '../../shared/sections.mjs';
import * as THREE from 'three';
import {AttributeSelectPanel} from '../panels/AttributeSelectPanel.jsx';
import {SectionControls} from '../panels/SectionControls.jsx';
import {SectionAxes} from '../panels/SectionAxes.jsx';
import { useBrush } from "./useBrush.js";
import {
  MousePointer2,
  BoxSelect,
  Lasso,
  Paintbrush,
  Focus,
  Crop,
  X,
  Columns2,
  Info,
  ListFilter,
} from "lucide-react";
import { useMeasurements } from "./useMeasurements.jsx";
import { RenderLegend } from "../panels/RenderPanel.jsx";

const roles = {
  main: "主视图",
  top: "顶视图",
  front: "正视图",
  side: "侧视图",
  section: '正视图',
};
export function PointCloudWorkspace({
  active = true,
  dataset,
  pointLayers=[],
  targetHidden = false, onShowTarget,
  rangeTool='section',
  runtime,
  tool,
  setTool,
  selection,
  excludedClasses,
  setSelection,
  invert,
  workspace,
  setWorkspace,
  onStats,
  onError,
  mode,
  displayClasses,
  edl,
  pointSize,
  budget,
  operations,
  category,
  classColor,
  onBrushStart,
  brushLabel = "分类画刷",
  onMeasurementResults,
  onInspect,
  targetCategoryName,
  onApplyClassification,
  onClassificationPanel,
  selectionActionLabel = "应用分类到选区",
  selectionTargetLabel,
  t,
}) {
  const host = useRef(),
    elements = useRef({}),
    gesture = useRef(null),
    rangeDraft = useRef(null),
    captured = useRef(null),
    selectionOutlines = useRef(new WeakMap()),
    latest = useRef();
  latest.current = {
    workspace,
    setWorkspace,
    onStats,
    onError,
    mode,
    edl,
    pointSize,
    budget,
    operations,
    tool,
    pointLayers,
    datasetId:dataset.id,
    active,
  };
  const [outline, setOutline] = useState({ view: "main", points: [] }),
    [combine, setCombine] = useState("union"),
    [regionStep, setRegionStep] = useState(0),
    [depth, setDepth] = useState(false),
    [pickDepth, setPickDepth] = useState(false),
    [thickness, setThickness] = useState(10);
  const [sectionWidth,setSectionWidth]=useState(40);
  const section=workspace.section;
  const [attributeSelect,setAttributeSelect]=useState(false);
  const region = workspace.region,
    quad = !!region && !workspace.single,
    visibleIds = workspace.maximized
      ? [workspace.maximized]
        : section ? workspace.single ? ['main'] : ['main','top','section','side'] : quad
        ? ['main','top','front','side']
              : ["main"];
  const [navigationNotice,setNavigationNotice]=useState('');
  const selectionContext = useRef({ id: dataset.id, region });
  const exclusionKey = JSON.stringify(excludedClasses || []);
  const restoringRange=useRef(false);
  const brush = useBrush({
    active: active && !targetHidden,
    datasetId:dataset.id,
    tool,
    setTool,
    runtime,
    color: classColor,
    region,
    section,
    onSelect: next => setSelection(next, { label: '画刷选择' }),
    selection,
    combine,
    invert,
    depthSelection: ([x,y], [width,height]) => {
      if(!depth || section)return null;
      let distance;
      if(pickDepth){
        const point=runtime.current.pickMeasurement([2*x/width-1,1-2*y/height],'main',Math.min(12,brush.radius));
        if(!point)throw Error(t('落笔处未拾取到点，请在可见点上落笔'));
        const camera=runtime.current.views.find(v=>v.id==='main').camera;
        distance=-new THREE.Vector3(...point).applyMatrix4(camera.matrixWorldInverse).z;
      }
      return screenLeaf('main',[[-1,-1],[1,-1],[1,1],[-1,1]],distance);
    },
    onStart: () => {
      onBrushStart();
    },
    onError,
  });
  const measuring = useMeasurements({
    tool,
    runtime,
    dataset,
    workspace,
    setWorkspace,
    operations,
    onError,
    onResults: onMeasurementResults,
    t,
    active,
  });
  const [navigating, setNavigating] = useState(false);
  const keys = useRef();
  keys.current = {
    tool,
    active,
    measuring,
    selection,
    applySelection: targetHidden || excludedClasses?.length === 256 ? null : onApplyClassification,
    drawing: brush.drawing,
    startRange,
    finishPolygon: () => {
      if (
        tool !== "polygon" ||
        !gesture.current?.points ||
        gesture.current.points.length < 3
      )
        return;
      screenSelection(
        gesture.current.view,
        gesture.current.points,
        gesture.current.combine,
      );
      gesture.current = null;
    },
  };
  useEffect(() => {
    const engine = new PointCloudRuntime(
      host.current,
      (value) => latest.current.onStats(value),
      (error) => latest.current.onError(error),
    );
    runtime.current = engine;
    engine.setActive(active);
    engine.configureViews(elements.current, (cameras) =>
      latest.current.setWorkspace((prev) => ({ ...prev, cameras })),
    );
    let cancelled = false;
    engine.setMode(latest.current.mode);
    engine.setNavigationMode(latest.current.workspace.navigationMode);
    engine.setRenderStyle(latest.current.workspace.renderStyle);
    engine.edlEnabled = latest.current.edl;
    engine.budget = latest.current.budget;
    engine.uniforms.pointSize.value = latest.current.pointSize;
    engine.setOperations(latest.current.operations);
    engine
      .open(dataset)
      .then(() => {
        if (cancelled) return;
        engine.setRegion(latest.current.workspace.region || null);
        engine.setSection(latest.current.workspace.section || null);
        engine.restoreViews(latest.current.workspace.cameras);
        engine.setTool(latest.current.tool);
        engine.setLayerVisible(latest.current.pointLayers.find(layer=>layer.id===dataset.id)?.visible!==false);
        engine.setReferenceLayers(latest.current.pointLayers).catch(error=>latest.current.onError(error));
      })
      .catch((error) => {
        if (!cancelled) latest.current.onError(error);
      });
    return () => {
      cancelled = true;
      engine.dispose();
      if (runtime.current === engine) runtime.current = null;
    };
  }, [dataset.id]);
  useEffect(()=>{const engine=runtime.current;if(engine?.dataset?.id===dataset.id){engine.setLayerVisible(pointLayers.find(layer=>layer.id===dataset.id)?.visible!==false);engine.setReferenceLayers(pointLayers).catch(onError);}},[pointLayers,dataset.id]);
  useEffect(() => {
    runtime.current?.setRenderStyle(workspace.renderStyle);
  }, [workspace.renderStyle, dataset.id]);
  useEffect(() => {
    const update = () => runtime.current?.setActive(active);
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, [active, dataset.id]);
  useEffect(() => {
    runtime.current?.setRegion(region || null);
    const previous = selectionContext.current;
    if (previous.id === dataset.id && previous.region !== region && !restoringRange.current) {
      runtime.current?.cancelSelectionGesture?.();
      setSelection(null);
      setOutline({ view: "main", points: [] });
    }
    selectionContext.current = { id: dataset.id, region };
    restoringRange.current=false;
  }, [region, dataset.id]);
  useEffect(()=>{
    const engine=runtime.current;engine?.setSection(section||null);
    if(!section)return;
    const frame=requestAnimationFrame(()=>{engine?.updateViewSizes();if(!latest.current.workspace.cameras)for(const id of ['top','section','side'])engine?.fit(id);});
    return()=>cancelAnimationFrame(frame);
  },[section,dataset.id]);
  useEffect(()=>{
    const find=expr=>!expr?null:expr.kind==='section'?expr.section:expr.children?.slice().reverse().map(find).find(Boolean);
    const saved=find(selection);
    if(saved&&JSON.stringify(saved)!==JSON.stringify(section)){restoringRange.current=!!region;setWorkspace(prev=>({...prev,section:saved,region:null,maximized:null,single:false,cameras:undefined}));}
  },[selection]);
  useEffect(() => {
    runtime.current?.setTool(tool);
    if(rangeDraft.current&&rangeDraft.current.datasetId!==dataset.id)rangeDraft.current=null;
    if (
      tool === "brush" &&
      latest.current.workspace.maximized &&
      !["main","section"].includes(latest.current.workspace.maximized)
    )
      setWorkspace((prev) => ({ ...prev, maximized: "main" }));
    if (tool !== "region")
      runtime.current?.setRegion(
        latest.current.workspace.region || null,
        false,
      );
    gesture.current = null;
    releasePointer();
    setNavigating(false);
    if(tool!=='navigate')setAttributeSelect(false);
    setRegionStep(0);
    setOutline({ view: "main", points: [] });
  }, [tool, dataset.id, active]);
  useEffect(() => {
    if (runtime.current) runtime.current.selectionExclusions = excludedClasses;
    runtime.current?.setPreview(
      selection ? { selection, invert, scope: region || null } : null,
    );
  }, [selection, invert, region, tool, exclusionKey, dataset.id]);
  useEffect(() => {
    if (!gesture.current){
      const next=selectionOutlines.current.get(selection);
      if(next)setOutline(next);
      else if(outline.points.length)setOutline({view:'main',points:[]});
    }
  }, [selection, tool]);
  useEffect(() => {
    const engine=runtime.current;
    const cancel = () => {
      if (!gesture.current&&!rangeDraft.current) return false;
      gesture.current = null;
      releasePointer();
      engine?.setRegion(latest.current.workspace.region||null,false);
      const previous=rangeDraft.current;rangeDraft.current=null;
      if(previous&&latest.current.datasetId===previous.datasetId)setWorkspace(prev=>({...prev,maximized:previous.maximized}));
      setOutline(
        selectionOutlines.current.get(keys.current.selection) || {
          view: "main",
          points: [],
        },
      );
      setRegionStep(0);
      return true;
    };
    const cancelInteraction=()=>{engine?.cancelActiveBrush?.();cancel();keys.current.measuring.cancel();setNavigating(false);setAttributeSelect(false);engine?.setTool(latest.current.active?latest.current.tool:'navigate');};
    if(engine){engine.cancelSelectionGesture=cancel;engine.cancelInteraction=cancelInteraction;engine.startRange=value=>keys.current.startRange(value);}
    return () => {
      if(engine?.cancelSelectionGesture===cancel){delete engine.cancelSelectionGesture;delete engine.cancelInteraction;delete engine.startRange;}
    };
  }, [dataset.id]);
  useEffect(()=>{setAttributeSelect(false);},[dataset.id]);
  useEffect(()=>{runtime.current?.setNavigationMode(workspace.navigationMode);setNavigationNotice('');},[workspace.navigationMode,dataset.id]);
  useEffect(()=>{if(!active){runtime.current?.cancelInteraction?.();setNavigating(false);}},[active]);
  useEffect(() => {
    requestAnimationFrame(() => {
      runtime.current?.updateViewSizes();
    });
   }, [quad, !!section, workspace.maximized, workspace.single]);
  useEffect(() => {
    const key = (e) => {
      const k = keys.current;
      if (
        e.defaultPrevented ||
        !k.active ||
        e.target.closest?.(
          "input,textarea,select,[contenteditable=true],[role=menu]",
        ) ||
        document.querySelector("[role=dialog],[role=menu]") ||
        (["Enter", "Space"].includes(e.code) && e.target.closest?.("button")) ||
        e.altKey ||
        e.isComposing
      )
        return;
      if (e.ctrlKey || e.metaKey) {
        if (e.code === 'Enter' && !e.shiftKey && !e.repeat && k.selection &&
            ['rectangle','polygon','brush'].includes(k.tool) && e.target.matches?.('.selection-overlay') &&
            !gesture.current && !rangeDraft.current && !k.drawing()) {
          e.preventDefault();
          k.applySelection?.();
        }
        return;
      }
      const next = {
        KeyV: "navigate",
        KeyI: "inspect",
        KeyR: "rectangle",
        KeyL: "polygon",
        KeyB: "brush",
        KeyC: e.shiftKey ? "region" : "section",
      }[e.code];
      if (next && !e.repeat) {
        e.preventDefault();
    if (['region','section'].includes(next)) {k.startRange(next);return;}
        setTool(next);
        return;
      }
      if (e.code === "KeyF") {
        e.preventDefault();
        runtime.current?.fit();
        return;
      }
      if (e.code === "Space" && k.tool !== "brush") {
        e.preventDefault();
        if (!e.repeat) {
          runtime.current?.cancelSelectionGesture?.();
          setNavigating(true);
          runtime.current?.setTool("navigate");
        }
        return;
      }
      if (e.code === "Enter") {
        e.preventDefault();
        if (k.measuring.type) k.measuring.finish();
        else k.finishPolygon();
        return;
      }
      if (e.code === "Backspace") {
        e.preventDefault();
        if (k.measuring.type) k.measuring.back();
        else if (k.tool === "polygon" && gesture.current?.points) {
          gesture.current.points.pop();
          setOutline({
            view: gesture.current.view,
            points: [...gesture.current.points],
          });
        }
        return;
      }
      if (e.code !== "Escape" || k.tool === "brush") return;
      e.preventDefault();
      if (k.measuring.type) {
        k.measuring.cancel();
        return;
      }
      if (k.tool === "inspect") {
        setTool("navigate");
        return;
      }
      const pending = !!gesture.current;
      runtime.current?.cancelSelectionGesture?.();
      gesture.current = null;
      setRegionStep(0);
      if (!pending) setSelection(null);
      setOutline({ view: "main", points: [] });
      if (k.tool === "section") setTool("navigate");
      if (k.tool === "region") {
        runtime.current?.setRegion(
          latest.current.workspace.region || null,
          false,
        );
        setTool("navigate");
      }
    };
    const release = (e) => {
      if (!e || e.code === "Space") {
        setNavigating(false);
        runtime.current?.setTool(
          keys.current.active ? keys.current.tool : "navigate",
        );
      }
    };
    const interrupt=()=>{runtime.current?.cancelSelectionGesture?.();release();};
    const hidden=()=>{if(document.hidden)interrupt();};
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", interrupt);
    window.addEventListener("resize", interrupt);
    document.addEventListener('visibilitychange',hidden);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", interrupt);
      window.removeEventListener("resize", interrupt);
      document.removeEventListener('visibilitychange',hidden);
    };
  }, []);
  const ndc = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    return [
      ((e.clientX - box.left) / box.width) * 2 - 1,
      1 - ((e.clientY - box.top) / box.height) * 2,
    ];
  };
  function screenLeaf(id, points, pickedDistance) {
    if(id==='section'&&section){
      const view=runtime.current.views.find(v=>v.id==='section');view.camera.updateMatrixWorld();
      const polygon=points.map(p=>{const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2(...p),view.camera);const target=new THREE.Vector3();ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),0),target);return [target.x,target.z+dataset.metadata.offset[2]];});
      return {...sectionLeaf(section),polygon};
    }
    const frozen = runtime.current.selection(points, false, id);
    const leaf = {
      kind: "screen",
      matrix: frozen.matrix,
      polygon: frozen.polygon,
    };
    if (depth && !section) {
      const view = runtime.current.views.find((v) => v.id === id),
        camera = view.camera,
        distance = pickedDistance ?? camera.position.distanceTo(view.controls.target),
        near = Math.max(camera.near, distance - thickness / 2),
        far = Math.min(camera.far, distance + thickness / 2);
      const m = camera.projectionMatrix.elements;
      const project = (d) => (-m[10] * d + m[14]) / (-m[11] * d + m[15]);
      leaf.depth = [Math.max(-1, project(near)), Math.min(1, project(far))];
    }
    return leaf;
  }
  function screenSelection(id, points, combination = combine) {
    if (points.length < 3) return;
    const leaf = screenLeaf(id, points);
    try {
      const bounded=section&&id!=='section'?{kind:'intersection',children:[sectionLeaf(section),leaf]}:leaf;
      const next = combineSelection(selection, bounded, combination);
      selectionOutlines.current.set(next, { view: id, points });
      setSelection(next, { label: tool === 'rectangle' ? '矩形选择' : '多边形选择' });
    } catch (error) {
      onError(error);
    }
    setOutline({ view: id, points });
  }
  function pointOnPlane(p) {
    return runtime.current.workPoint(p, runtime.current.controls.target.z);
  }
  function regionDown(p) {
    const point = pointOnPlane(p);
    if (!point) return;
    if (!gesture.current) {
      gesture.current = { a: point, p };
      setRegionStep(1);
    } else if (!gesture.current.b) {
      if (
        Math.hypot(
          point[0] - gesture.current.a[0],
          point[1] - gesture.current.a[1],
        ) < 1e-5
      )
        return;
      gesture.current.b = point;
      gesture.current.q = p;
      setRegionStep(2);
    } else {
      const next = regionAt(point);
      if (!next) return;
      setWorkspace((prev) => ({
        ...prev,
        region: next,
        section: null,
        cameras: undefined,
        maximized: null,
        single: false,
      }));
      rangeDraft.current=null;
      gesture.current = null;
      setRegionStep(0);
      setTool("navigate");
      setSelection(null);
    }
  }
  function regionAt(point) {
    const { a, b } = gesture.current || {};
    if (!a || !b) return null;
    const width =
      (2 *
        Math.abs(
          (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]),
        )) /
      Math.hypot(b[0] - a[0], b[1] - a[1]);
    const attr = dataset.metadata.attributes.find((a) => a.name === "position"),
      offset = dataset.metadata.offset[2];
    if (width < 1e-5) return null;
    return regionFromLine(
      a,
      b,
      width,
      attr.min[2] - offset,
      attr.max[2] - offset,
    );
  }
  function down(e, id) {
    if (e.button !== 0 || tool === "navigate") return;
    e.currentTarget.focus({ preventScroll: true });
    e.preventDefault();
    if (navigating) return;
    const p = ndc(e);
    if(tool==='section'&&id==='main'){
      if(!gesture.current){gesture.current={view:id,start:p};setRegionStep(1);setOutline({view:id,points:[p,p]});return;}
      const g=gesture.current,view=runtime.current.views.find(v=>v.id==='main'),box=view.element.getBoundingClientRect();
      if(!g.section){
        const a=g.start,aspect=box.width/box.height;
        if(Math.hypot((p[0]-a[0])*box.width/2,(p[1]-a[1])*box.height/2)<4)return;
        const matrix=runtime.current.selection([],false,'main').matrix,distance=view.camera.position.distanceTo(view.controls.target),scale=distance*Math.tan(THREE.MathUtils.degToRad(view.camera.fov/2));
        g.section={version:1,matrix,a:[a[0]*aspect,a[1]],b:[p[0]*aspect,p[1]],aspect,scale,width:sectionWidth*2/box.height,displacement:0};
        setRegionStep(2);setOutline({view:id,points:[g.start,p]});return;
      }
      const next=sectionAt(p);if(!next||next.width*box.height/2<1)return;
      rangeDraft.current=null;
      setSectionWidth(next.width*box.height/2);gesture.current=null;setRegionStep(0);setOutline({view:'main',points:[]});setSelection(null);
      setWorkspace(prev=>({...prev,section:next,region:null,maximized:null,single:false,cameras:undefined}));setTool('navigate');return;
    }
    if(tool==='section')return;
    if (tool === "inspect") {
      const reference = runtime.current?.pickMeasurement(p, id, 12, true);
      onInspect(reference);
      return;
    }
    if (measuring.type) {
      measuring.down(p, id, e);
      return;
    }
    if (tool === "polygon" && e.detail > 1) return;
    if (tool === "region") {
      if (id !== "main") return;
      try {
        regionDown(p);
      } catch (error) {
        onError(error);
      }
      return;
    }
    if (tool === "rectangle") {
      gesture.current = {
        start: p,
        view: id,
        combine: e.shiftKey
          ? e.altKey
            ? "intersection"
            : "union"
          : e.altKey
            ? "difference"
            : combine,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      captured.current={element:e.currentTarget,id:e.pointerId};
      setOutline({ view: id, points: [p, p, p, p] });
    } else if(tool==='polygon') {
      const points =
        gesture.current?.view === id ? gesture.current.points || [] : [];
      if (
        points.length &&
        Math.hypot(p[0] - points.at(-1)[0], p[1] - points.at(-1)[1]) < 1e-6
      )
        return;
      gesture.current = {
        view: id,
        points: [...points, p],
        combine:
          gesture.current?.combine ||
          (e.shiftKey
            ? e.altKey
              ? "intersection"
              : "union"
            : e.altKey
              ? "difference"
              : combine),
      };
      setOutline({ view: id, points: gesture.current.points });
    }
  }
  function move(e, id) {
    if(navigating)return;
    if (measuring.type) {
      measuring.move(ndc(e), id);
      return;
    }
    const g = gesture.current;
    if (!g) return;
    const p = ndc(e);
    if(tool==='section'&&id==='main'){const next=sectionAt(p);setOutline({view:id,points:next?sectionPolygon(next):[g.start,p]});return;}
    if (tool === "region" && id === "main") {
      if (g.b) {
        try {
          const point = pointOnPlane(p);
          const next = point && regionAt(point);
          if (next) runtime.current.setRegion(next, false);
        } catch {}
      }
      setOutline({ view: id, points: [g.p, g.q || p, p] });
      return;
    }
    if (tool === "rectangle" && g.view === id) {
      const a = g.start;
      setOutline({ view: id, points: [a, [p[0], a[1]], p, [a[0], p[1]]] });
    }
    if (tool === "polygon" && g.view === id)
      setOutline({ view: id, points: [...g.points, p] });
  }
  function up(e, id) {
    const g = gesture.current;
    if (tool !== "rectangle" || g?.view !== id) return;
    gesture.current = null;
    releasePointer();
    const a = g.start,
      b = ndc(e);
    if (Math.abs(a[0] - b[0]) < 0.005 || Math.abs(a[1] - b[1]) < 0.005) return;
    screenSelection(id, [a, [b[0], a[1]], b, [a[0], b[1]]], g.combine);
  }
  function patchRegion(update) {
    setWorkspace((prev) => ({
      ...prev,
      region: { ...prev.region, ...update },
      cameras: undefined,
    }));
  }
  function sectionAt(p){
    const s=gesture.current?.section;if(!s)return null;
    const dx=s.b[0]-s.a[0],dy=s.b[1]-s.a[1],width=2*Math.abs(dx*(p[1]-s.a[1])-dy*(p[0]*s.aspect-s.a[0]))/Math.hypot(dx,dy);
    return {...s,width};
  }
  function startRange(value){
    if(keys.current.selection)return;
    const maximized=rangeDraft.current?rangeDraft.current.maximized:(latest.current.workspace.maximized??null);
    setTool(value);gesture.current=null;setRegionStep(0);setOutline({view:'main',points:[]});setSelection(null);
    rangeDraft.current={datasetId:dataset.id,tool:value,maximized};
    setWorkspace(prev=>({...prev,maximized:'main'}));
  }
  function releasePointer(){const pointer=captured.current;captured.current=null;if(pointer?.element.hasPointerCapture(pointer.id))pointer.element.releasePointerCapture(pointer.id);}
  return (
    <>
      <div className="point-tool-strip">
      {selection && (
        <div
          className="selection-action-bar"
          role="region"
          aria-label={t("选区编辑操作")}
        >
          {!!excludedClasses?.length && <span className="excluded-classes" title={`${t('重新显示仅供参考，重新选择才能编辑')} · ${excludedClasses.length>128?t('仅允许类别')+': '+Array.from({length:256},(_,i)=>i).filter(i=>!excludedClasses.includes(i)).join(', '):excludedClasses.join(', ')}`}>
            {excludedClasses.length===256?t('全部排除，请放弃后重选'):t('已排除 {0} 类',{0:excludedClasses.length})}
          </span>}
          <button
            className="classification-target"
            title={selectionTargetLabel || t('目标类别：{0}（{1}）',{0:targetCategoryName,1:category})}
            onClick={onClassificationPanel}
          >
            {selectionTargetLabel || `${category} · ${targetCategoryName}`}
          </button>
          <button className="primary" disabled={targetHidden || excludedClasses?.length===256} onClick={onApplyClassification}
            aria-label={t(selectionActionLabel)}
            title={`${t(selectionActionLabel)} · Ctrl+Enter`} aria-keyshortcuts="Control+Enter Meta+Enter">
            {selectionTargetLabel?t(selectionActionLabel):t('应用')}
          </button>
          <button
            aria-label={t('放弃选区')} title={t('放弃选区')}
            onClick={() => {
              setSelection(null);
              setOutline({ view: "main", points: [] });
            }}
          >
            {t('放弃')}
          </button>
        </div>
      )}
      <div
        className="workspace-tools"
        role="toolbar"
        aria-label={t("点云工具栏")}
      >
        {[
          ["navigate", "浏览", MousePointer2, "V"],
          ["inspect", "点属性", Info, "I"],
          ["rectangle", "矩形", BoxSelect, "R"],
          ["polygon", "多边形", Lasso, "L"],
        ].map(([value, label, Icon, key]) => (
          <button
            key={value}
            aria-label={t("{0}工具", { 0: t(label) })}
            title={`${t(label)} (${key})`}
            aria-keyshortcuts={key}
            aria-pressed={tool === value}
            className={`workspace-tool${tool === value ? " selected" : ""}`}
            onClick={() => setTool(value)}
          >
            <Icon size={16} />
            <span>{t(label)}</span>
          </button>
        ))}
        <button
          className="workspace-tool"
          aria-label={t("适应视图")}
          title={`${t("适应视图")} (F)`}
          aria-keyshortcuts="F"
          onClick={() => runtime.current?.fit()}
        >
          <Focus size={16} />
          <span>{t("适应视图")}</span>
        </button>
        <button className="workspace-tool" title={t('属性选择')} onClick={()=>{setTool('navigate');setAttributeSelect(true);}}><ListFilter size={16}/><span>{t('属性选择')}</span></button>
        <button
          className={`workspace-tool${tool === "brush" ? " selected" : ""}`}
          title={`${t(brushLabel)} (B)`}
          aria-keyshortcuts="B"
          aria-pressed={tool === "brush"}
          onClick={() => setTool("brush")}
        >
          <Paintbrush size={16} />
          <span>{t(brushLabel)}</span>
        </button>
        {tool === "brush" && (
          <>
            <label>
              {t("画刷直径")}
              <input
                aria-label={t("画刷直径")}
                type="number"
                min="4"
                max="512"
                value={Math.round(brush.radius * 2)}
                onChange={(e) => {
                  if (Number(e.target.value) > 0)
                    brush.resize(Number(e.target.value) / 2);
                }}
              />
              px
            </label>
            <span className="brush-mode">{t(section ? '剖面' : !depth ? '穿透' : pickDepth ? '落笔限深' : '固定限深')}</span>
            <span className="brush-target-note">
              {t("画刷只选择点，完成后应用分类")}
            </span>
          </>
        )}
        <button
          className={`workspace-tool${['region','section'].includes(tool) ? " selected" : ""}`}
          disabled={!!selection}
          title={
            selection
              ? t("请先应用分类或放弃选区，再进行局部截取")
              : `${t(rangeTool==='section'?'剖面':'局部截取')} (${rangeTool==='section'?'C':'Shift+C'})`
          }
          aria-label={t(rangeTool==='section'?'剖面工具':'局部截取工具')}
          aria-keyshortcuts={rangeTool==='section'?'C':'Shift+C'}
          aria-pressed={['region','section'].includes(tool)}
          onClick={() => startRange(rangeTool)}
        >
          {rangeTool==='section'?<Columns2 size={16}/>:<Crop size={16} />}
          <span>{t(rangeTool==='section'?'剖面':'局部截取')}</span>
        </button>
        <select aria-label={t('范围工具')} value={rangeTool} disabled={!!selection} onChange={e=>startRange(e.target.value)}>
          <option value="region">{t('局部区域')}</option><option value="section">{t('剖面')}</option>
        </select>
        {section&&<>
          <label>{t('剖面带宽（绘制像素）')}<input aria-label={t('剖面带宽（绘制像素）')} type="number" min="1" max="1000" value={sectionWidth} onChange={e=>{const value=Number(e.target.value);if(value>0&&value<=1000){setSelection(null);setSectionWidth(value);setWorkspace(prev=>({...prev,section:{...prev.section,width:prev.section.width*value/sectionWidth}}));}}}/></label>
          <button disabled={!!selection} onClick={()=>startRange('section')}>{t('重画剖线')}</button>
          <button onClick={()=>{setSelection(null);setWorkspace(prev=>({...prev,section:null,maximized:null,cameras:undefined}));setTool('navigate');}}>{t('清除剖面')}</button>
          <span>{t('屏幕带状范围 · 视线穿透 · 已加载点预览')}</span>
        </>}
        <SectionControls workspace={workspace} setWorkspace={setWorkspace} setSelection={setSelection} setTool={setTool} onError={onError} t={t}/>
        {(region || section) && (
          <>
            {region && <button
              className="workspace-tool"
              title={t("清除区域")}
              onClick={() =>
                setWorkspace((prev) => ({
                  ...prev,
                  region: null,
                  maximized: null,
                  single: false,
                  cameras: undefined,
                }))
              }
            >
              <X size={16} />
              <span>{t("清除区域")}</span>
            </button>}
            <button
              className="workspace-tool"
              title={t(workspace.single ? "四视图" : "单视图")}
              onClick={() =>
                setWorkspace((prev) => ({
                  ...prev,
                  single: !prev.single,
                  maximized: null,
                }))
              }
            >
              <Columns2 size={16} />
              <span>{t(workspace.single ? "四视图" : "单视图")}</span>
            </button>
          </>
        )}
        {measuring.type && (
          <div className="measurement-options">
            <span>
              {t("拾取可见点 · Enter 或双击完成 · Backspace 回退 · Esc 取消")}
            </span>
            {measuring.type === "volume" && (
              <>
                <label>
                  {t("基准高程")}
                  <input
                    aria-label={t("基准高程")}
                    type="number"
                    value={measuring.base}
                    onChange={(e) => measuring.setBase(e.target.value)}
                  />
                </label>
                <label>
                  {t("网格尺寸")}
                  <input
                    aria-label={t("网格尺寸")}
                    type="number"
                    min="0.001"
                    step="0.1"
                    value={measuring.cellSize}
                    onChange={(e) => measuring.setCellSize(e.target.value)}
                  />
                </label>
              </>
            )}
            <button
              disabled={measuring.calculating}
              onClick={() => measuring.finish()}
            >
              {t("完成测量")}
            </button>
            <button onClick={measuring.cancel}>
              {t(measuring.calculating ? "取消计算" : "取消绘制")}
            </button>
            {measuring.calculating && (
              <span role="status">{t("正在扫描完整点云计算体积…")}</span>
            )}
          </div>
        )}
        {!measuring.type && (
          <>
            <label>
              {t("选区组合")}
              <select
                aria-label={t("选区组合")}
                value={combine}
                onChange={(e) => setCombine(e.target.value)}
              >
                {[
                  ["replace", "替换"],
                  ["union", "并集"],
                  ["difference", "减选"],
                  ["intersection", "交集"],
                ].map(([value, label]) => (
                  <option key={value} value={value}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={!selection}
              onClick={() => {
                setSelection(null);
                setOutline({ view: "main", points: [] });
              }}
            >
              {t("清除选区")}
            </button>
            {!section&&<label>
              <input
                type="checkbox"
                checked={depth}
                onChange={(e) => setDepth(e.target.checked)}
              />
              {t("限制选择深度")}
            </label>}
            {depth && !section && (
              <>
              {tool==='brush'&&<label>
                <input type="checkbox" checked={pickDepth} onChange={e=>setPickDepth(e.target.checked)}/>
                {t('以落笔点为深度中心')}
              </label>}
              <label>
                {t("深度厚度")}
                <input
                  aria-label={t("深度厚度")}
                  type="number"
                  min=".01"
                  step="1"
                  value={thickness}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    if (value > 0) setThickness(value);
                  }}
                />
              </label>
              </>
            )}
          </>
        )}
        {region && (
          <>
            <span className="scope-badge">{t("局部编辑")}</span>
            <label>
              {t("区域宽度")}
              <input
                aria-label={t("区域宽度")}
                type="number"
                min=".01"
                value={Number((region.half[1] * 2).toFixed(3))}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (v > 0)
                    patchRegion({
                      half: [region.half[0], v / 2, region.half[2]],
                    });
                }}
              />
            </label>
            <label>
              {t("高度下界")}
              <input
                aria-label={t("高度下界")}
                type="number"
                value={Number(
                  (
                    region.center[2] -
                    region.half[2] +
                    dataset.metadata.offset[2]
                  ).toFixed(3),
                )}
                onChange={(e) => {
                  const lo =
                      Number(e.target.value) - dataset.metadata.offset[2],
                    hi = region.center[2] + region.half[2];
                  if (lo < hi)
                    patchRegion({
                      center: [...region.center.slice(0, 2), (lo + hi) / 2],
                      half: [...region.half.slice(0, 2), (hi - lo) / 2],
                    });
                }}
              />
            </label>
            <label>
              {t("高度上界")}
              <input
                aria-label={t("高度上界")}
                type="number"
                value={Number(
                  (
                    region.center[2] +
                    region.half[2] +
                    dataset.metadata.offset[2]
                  ).toFixed(3),
                )}
                onChange={(e) => {
                  const hi =
                      Number(e.target.value) - dataset.metadata.offset[2],
                    lo = region.center[2] - region.half[2];
                  if (lo < hi)
                    patchRegion({
                      center: [...region.center.slice(0, 2), (lo + hi) / 2],
                      half: [...region.half.slice(0, 2), (hi - lo) / 2],
                    });
                }}
              />
            </label>
          </>
        )}
      </div>
      </div>
      <RenderLegend
        style={workspace.renderStyle}
        metadata={dataset.metadata}
        classes={displayClasses}
        onClearFilter={() =>
          setWorkspace((prev) => ({
            ...prev,
            renderStyle: { ...runtime.current.renderStyle, hiddenClasses: [] },
          }))
        }
        t={t}
      />
      {targetHidden?<div className="cloud-layer-status" role="status"><strong>{t('编辑目标已隐藏，请先显示点云')} · {dataset.metadata.name}</strong><button onClick={onShowTarget}>{t('显示编辑目标')}</button></div>:
        pointLayers.length>1&&<div className="cloud-layer-status" role="status" title={t('叠加要求点云已对齐且坐标框架一致；不执行坐标转换或配准。')}><strong>{t('正在编辑：{0}',{0:dataset.metadata.name})}</strong><span>{t('参考点云仅显示，拾取和编辑只作用于当前目标')}</span><button onClick={()=>runtime.current?.fitScene()}>{t('适应可见点云')}</button></div>}
      {attributeSelect&&<AttributeSelectPanel dataset={dataset} section={section} region={region} selection={selection} setSelection={setSelection} onError={onError} onClose={()=>setAttributeSelect(false)} t={t}/>}
      <div className="viewport multi-workspace" data-testid="viewport">
        <div ref={host} className="canvas-host" />
        <div className={"view-grid " + (visibleIds.length > 1 ? "quad" : "")}>
          {Object.entries(roles).map(([id, label]) => (
            <div
              key={id}
              ref={(element) => {
                if (element) elements.current[id] = element;
              }}
              data-testid={"view-" + id}
              className="view-cell"
              onDragStartCapture={event=>event.preventDefault()}
              onPointerDown={event=>{
                if(event.target.closest('button,input,select,textarea')||!(tool==='navigate'||navigating))return;
                // OrbitControls captures pointers on this div. Without cancelling
                // the browser default, selected HUD text can start HTML dragging
                // and issue pointercancel after just a few pixels of rotation.
                event.preventDefault();window.getSelection()?.removeAllRanges();
              }}
              onDoubleClick={event=>{
                if(id!=='main'||tool!=='navigate'||workspace.navigationMode!=='local'||event.target.closest('button,input,select,textarea'))return;
                const box=event.currentTarget.getBoundingClientRect();
                const hit=runtime.current?.focusOrbit([(event.clientX-box.left)/box.width*2-1,1-(event.clientY-box.top)/box.height*2]);
                setNavigationNotice(hit?'已设置局部旋转中心':'未命中可见点，请双击点云上的位置');
              }}
              style={{ display: visibleIds.includes(id) ? "block" : "none", order:visibleIds.indexOf(id) }}
            >
              <div
                className="cell-heading"
                onPointerDownCapture={(e) => e.stopPropagation()}
              >
                <span>{t(label)}</span>
                <div>
                  {id==='main'&&<label className="navigation-mode-label">{t('浏览模式')}<select aria-label={t('点云浏览模式')} value={workspace.navigationMode||'orbit'} onChange={event=>{const navigationMode=event.target.value;setWorkspace(previous=>({...previous,navigationMode}));}}><option value="orbit">{t('整体环绕')}</option><option value="local">{t('局部环绕')}</option></select></label>}
                  {id !== "main" && id!=='section' && (
                    <button
                      aria-label={t("切换方向锁定") + " " + t(label)}
                      aria-pressed={workspace.cameras?.[id]?.locked !== false}
                      onClick={() => {
                        const view = runtime.current.views.find(
                          (v) => v.id === id,
                        );
                        runtime.current.setLocked(id, !view.locked);
                        setWorkspace((prev) => ({
                          ...prev,
                          cameras: runtime.current.viewState(),
                        }));
                      }}
                    >
                      {t(
                        workspace.cameras?.[id]?.locked === false
                          ? "锁定方向"
                          : "解锁旋转",
                      )}
                    </button>
                  )}
                  <button
                    aria-label={t("适应视图") + " " + t(label)}
                    onClick={() => {
                      runtime.current.fit(id);
                      setWorkspace((prev) => ({
                        ...prev,
                        cameras: runtime.current.viewState(),
                      }));
                    }}
                  >
                    {t("适应")}
                  </button>
                  <button
                    aria-label={t("最大化") + " " + t(label)}
                    onClick={() =>
                      setWorkspace((prev) => ({
                        ...prev,
                        maximized: prev.maximized === id ? null : id,
                      }))
                    }
                  >
                    {t(workspace.maximized === id ? "还原" : "最大化")}
                  </button>
                </div>
              </div>
              <svg
                data-view={id}
                tabIndex={tool === "navigate" ? undefined : -1}
                className={
                  "selection-overlay " +
                  (tool === "navigate" ||
                  (targetHidden && ['rectangle','polygon','brush'].includes(tool)) ||
                  (tool === "region" && id !== "main") ||
                  navigating ||
                   (tool === "brush" && (brush.navigating || !['main','section'].includes(id)))
                    ? "passive"
                    : "")
                }
                onPointerDown={(e) => down(e, id)}
                onPointerMove={(e) => move(e, id)}
                onPointerUp={(e) => up(e, id)}
                onPointerCancel={()=>runtime.current?.cancelSelectionGesture?.()}
                onLostPointerCapture={()=>{if(gesture.current?.start&&tool==='rectangle')runtime.current?.cancelSelectionGesture?.();}}
                {...(tool === "brush" && ['main','section'].includes(id) ? brush.handlers : {})}
                style={
                  tool === "brush" && !brush.navigating && ['main','section'].includes(id)
                    ? { cursor: "none" }
                    : undefined
                }
                onDoubleClick={() => {
                  if (measuring.type) {
                    measuring.finish();
                    return;
                  }
                  if (tool === "polygon" && gesture.current?.view === id) {
                    screenSelection(
                      id,
                      gesture.current.points,
                      gesture.current.combine,
                    );
                    gesture.current = null;
                  }
                }}
                viewBox="-1 -1 2 2"
                preserveAspectRatio="none"
              >
                {outline.view === id && (
                  <polygon
                    points={outline.points
                      .map(([x, y]) => `${x},${-y}`)
                      .join(" ")}
                    fill="rgba(94,190,186,.12)"
                    stroke="#65d8cb"
                    strokeWidth=".003"
                  />
                )}
              </svg>
              {measuring.overlay(id)}
              {id==='section'&&section&&visibleIds.includes(id)&&<SectionAxes runtime={runtime} section={section} t={t}/>}
              {!targetHidden && tool === "brush" && ['main','section'].includes(id) && !brush.navigating && (
                <div
                  ref={id==='section'?brush.sectionCursor:brush.cursor}
                  className="brush-cursor"
                  style={{
                    borderColor: classColor,
                    width: brush.radius * 2,
                    height: brush.radius * 2,
                  }}
                />
              )}
              <div className="view-hint">
                {id==='main'&&tool==='navigate'&&navigationNotice&&<span role="status">{t(navigationNotice)} · </span>}
                {measuring.type
                  ? t(
                      "拾取可见点 · Enter 或双击完成 · Backspace 回退 · Esc 取消",
                    )
                  : tool==='section'?t(regionStep===0?'点击剖面中线起点':regionStep===1?'点击剖面中线终点':'点击剖面边缘，确定带宽并完成'):tool === "inspect" ? t("点击可见点查看属性 · 空格导航") : tool === "rectangle"
                    ? t("拖动框选 · 可连续绘制 · 空格导航")
                    : tool === "polygon"
                      ? t("单击添加顶点 · 双击或 Enter 完成 · Backspace 回退")
                      : tool === "brush"
                        ? t(
                            ['main','section'].includes(id)
                              ? "左键涂刷 · +/- 调整大小 · 空格导航 · Esc 取消"
                              : "画刷仅用于主视图",
                          )
                        : tool === "region"
                          ? t(
                              regionStep === 0
                                ? "点击中心线起点"
                                : regionStep === 1
                                  ? "点击中心线终点"
                                  : "移动调整宽度，点击确认",
                            )
                          : selection
                            ? t("选区已冻结，可赋类或删除")
                            : t(
                                id === "main"
                                  ? workspace.navigationMode==='local'?'局部环绕：左键旋转 · 右键平移 · 朝鼠标缩放 · 双击点云设置旋转中心':'左键旋转 · 右键平移 · 滚轮缩放'
                                  : "方向锁定时仍可平移缩放",
                              )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
