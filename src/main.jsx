import { DesktopDrop } from './components/DesktopDrop.jsx';
import {useDialogFocus} from './components/useDialogFocus.js';
import { CloseProjectDialog } from "./panels/CloseProjectDialog.jsx";
import { HistoryPanel } from "./panels/HistoryPanel.jsx";
import { PointPropertiesPanel } from "./panels/PointPropertiesPanel.jsx";
import {
  interactionHistoryReducer,
  serializeInteraction,
} from "../shared/interaction-history.mjs";
import { RecentWork } from "./panels/RecentWork.jsx";
import { studioPlugins, StudioPlugins } from "./plugins/index.jsx";
import { ExtensionWorkspace } from "./plugins/context.jsx";
import React, { useEffect, useRef, useState, useMemo, useReducer } from "react";
import { createRoot } from "react-dom/client";
import {
  FolderOpen,
  Save,
  Undo2,
  Redo2,
  MousePointer2,
  Scan,
  BoxSelect,
  Lasso,
  Paintbrush,
  Trash2,
  Tags,
  Layers3,
  SlidersHorizontal,
  Wrench,
  Settings,
  ClipboardList,
  Plus,
  Check,
  X,
  PanelLeft,
  Maximize2,
  FileText,
  Languages,
  PanelRight,
  ChevronsUp,
  ChevronsDown,
  Ruler,
  Crop,
  Columns2,
  History,
  Info,
} from "lucide-react";
import { PointCloudWorkspace } from "./editor/PointCloudWorkspace.jsx";
import { MeasurementRibbon } from "./editor/measurement-tools.jsx";
import { MeasurementsPanel } from "./panels/MeasurementsPanel.jsx";
import { ClassificationPanel } from "./panels/ClassificationPanel.jsx";
import { RenderPanel } from "./panels/RenderPanel.jsx";
import { resolveRenderStyle, modeAvailable } from "../shared/render-style.mjs";
import { usePointEditHistory } from "./editor/usePointEditHistory.js";
import { editSnapshot, sameEditSnapshot } from "../shared/history.mjs";
import { useI18n } from "./i18n.jsx";
import { api, activity } from "./api.js";
import { Toolbox } from "./panels/Toolbox.jsx";
import { DockTabs } from "./panels/DockTabs.jsx";
import { dockReducer, emptyDock } from "./panels/dock-state.mjs";
import { TaskPanel } from "./panels/TaskPanel.jsx";
import { useTasks } from "./panels/useTasks.js";
import { ViewRibbon } from "./panels/ViewRibbon.jsx";
import { LogPanel } from "./panels/LogPanel.jsx";
import { ToolDialog } from "./panels/ToolDialog.jsx";
import { PackageDialog } from "./panels/PackageDialog.jsx";
import { ExportPointCloudDialog } from "./panels/ExportPointCloudDialog.jsx";
import { LabelSetDialog } from "./panels/LabelSetDialog.jsx";
import { useCsf, CsfPanel } from './panels/CsfPanel.jsx';
import {useDenoise,DenoisePanel} from './panels/DenoisePanel.jsx';
import {usePointStatistics,StatisticsPanel} from './panels/StatisticsPanel.jsx';
import {usePointRaster,RasterPanel} from './panels/RasterPanel.jsx';
import { BuiltinInputDialog } from './panels/BuiltinInputDialog.jsx';
import { AppShell } from './panels/AppShell.jsx';
import { ShortcutHelp } from './panels/ShortcutHelp.jsx';
import { ViewTabs } from "./views/ViewTabs.jsx";
import { TilesView } from "./views/TilesView.jsx";
import { desktop, pickProjectDestination } from "./desktop.js";
import { ProjectDataTree } from "./panels/ProjectDataTree.jsx";
import {DEFAULT_POINT_BUDGET,POINT_BUDGETS,pointLayerReference,referenceDisplayKey} from '../shared/cloud-layers.mjs';
import { OpenDataForm } from "./panels/OpenDataForm.jsx";
import {
  RibbonButton as Button,
  RibbonSplitButton,
} from "./components/Ribbon.jsx";
import { GaussianView } from "./views/GaussianView.jsx";
import { LAS_LABEL_SET_ID, lasLabelSet, labelSetForSession, localizeClass } from "../shared/label-sets.mjs";
import "./style.css";

function RenderResourceView(props) {
  return props.resource.type === "tiles" ? (
    <TilesView {...props} />
  ) : (
    <GaussianView {...props} />
  );
}

const lasStandard = lasLabelSet().standard;

function App() {
  const { t, locale, setLocale, format } = useI18n();
  const [workspace, setWorkspace] = useState({ region: null });
  const [dataset, setDataset] = useState(null);
  const [pointDatasets, setPointDatasets] = useState([]);
  const targetHidden=!!dataset&&pointDatasets.find(layer=>layer.id===dataset.id)?.visible===false;
  const history = usePointEditHistory(workspace.renderStyle?.hiddenClasses,targetHidden);
  const { selection, setSelection, invert, setInvert } = history;
  const { operations, cursor } = history;
  const activeOperations=useMemo(()=>operations.slice(0,cursor),[operations,cursor]);
  // Commands are immutable. Share one ordered revision across tool panels,
  // including legacy commands without IDs and branches after undo.
  const commandKeys=useRef({ids:new WeakMap(),next:0});
  const operationKey=useMemo(()=>{
    const keys=commandKeys.current;
    return activeOperations.map(op=>{
      if(!keys.ids.has(op))keys.ids.set(op,++keys.next);
      return keys.ids.get(op);
    }).join(',');
  },[activeOperations]);
  const [saving, setSaving] = useState(false);
  const [closingApp, setClosingApp] = useState(false);
  const [closeSaving, setCloseSaving] = useState(false);
  const [closeDestination, setCloseDestination] = useState("");
  const closeRequest = useRef(null);
  const allowExit = useRef(false);
  const [packageJob, setPackageJob] = useState(null);
  const [leftOpen, setLeftOpen] = useState(() => window.innerWidth >= 900);
  const [dock, dispatchDock] = useReducer(dockReducer, emptyDock);
  useEffect(() => {
    try {
      if (JSON.parse(localStorage.getItem("sceneloom.history-panel"))?.visible)
        dispatchDock({ type: "open", id: "history" });
    } catch {}
  }, []);
  const [focused, setFocused] = useState(false);
  const viewGeneration = useRef(0);
  const [ribbonOpen, setRibbonOpen] = useState(true);
  const [selectionTool, setSelectionTool] = useState("rectangle");
  const [rangeTool,setRangeTool]=useState('section');
  const [settingsTab,setSettingsTab]=useState('storage');
  const [renderViews, setRenderViews] = useState([]);
  const [renderSources, setRenderSources] = useState([]);
  const [dataType, setDataType] = useState("auto");
  const [projectFile, setProjectFile] = useState("");
  const [savedReferences, setSavedReferences] = useState("[]");
  const [recent, setRecent] = useState({
    projects: [],
    data: [],
    workspace: null,
  });
  const [recentReady, setRecentReady] = useState(false);
  const [fileMenu, setFileMenu] = useState(false);
  const restoring = useRef(false);
  const workspaceWrites = useRef(Promise.resolve());
  const conversionSources = useRef(new Map());
  const inactiveDirty = useRef(new Set());
  const lastWorkspace = useRef(null);
  const [projectDestination, setProjectDestination] = useState("");
  const [activeView, setActiveView] = useState("pointcloud");
  const [visitedViews, setVisitedViews] = useState([]);
  const [renderStats, setRenderStats] = useState({});
  const [closingGaussian, setClosingGaussian] = useState(null);
  const renderViewActive = activeView !== "pointcloud";
  const [historyLayout, setHistoryLayout] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("sceneloom.history-panel")) || {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    localStorage.setItem(
      "sceneloom.history-panel",
      JSON.stringify(historyLayout),
    );
  }, [historyLayout]);
  const [classFloating, setClassFloating] = useState(false);
  const [toolRequest, setToolRequest] = useState(null);
  const [builtinInput, setBuiltinInput] = useState(null);
  const [pointInfo, setPointInfo] = useState(null);
  const [pointLayout, setPointLayout] = useState(() => {
    try { return JSON.parse(localStorage.getItem("sceneloom.point-properties")) || {}; } catch { return {}; }
  });
  useEffect(() => { localStorage.setItem("sceneloom.point-properties", JSON.stringify(pointLayout)); }, [pointLayout]);
  const panelDefinitions = [
    { id: "history", label: "历史记录", icon: History, pointOnly: true },
    { id: "point-properties", label: "点属性", icon: Info, pointOnly: true },
    { id: "properties", label: "属性", icon: SlidersHorizontal },
    { id: "tools", label: "工具箱", icon: Wrench },
    { id: "tasks", label: "任务", icon: ClipboardList },
    { id: "classification", label: "点云分类", icon: Tags, pointOnly: true },
    { id: 'csf', label: 'CSF 地面点提取', icon: Scan, pointOnly: true },
    { id:'denoise',label:'点云去噪',icon:Scan,pointOnly:true },
    { id:'statistics',label:'属性统计',icon:ClipboardList,pointOnly:true },
    { id:'raster',label:'点云栅格化',icon:Scan,pointOnly:true },
    { id: "measurements", label: "测量结果", icon: Ruler, pointOnly: true },
    {
      id: "render",
      label: "渲染设置",
      icon: SlidersHorizontal,
      pointOnly: true,
    },
    ...studioPlugins.map((plugin) => ({
      id: plugin.id,
      label: plugin.panelLabel,
      pointOnly: true,
    })),
  ];
  const dockEntries = dock.open
    .map((id) => panelDefinitions.find((panel) => panel.id === id))
    .filter(
      (panel) =>
        panel &&
        !(panel.pointOnly && renderViewActive) &&
        !(panel.id === "classification" && classFloating) &&
        !(panel.id === "history" && historyLayout.floating) &&
        !(panel.id === "point-properties" && pointLayout.floating),
    );
  const dockTab = dockEntries.some((panel) => panel.id === dock.active)
    ? dock.active
    : dockEntries.at(-1)?.id;
  const rightOpen = !dock.collapsed && dockEntries.length > 0;
  const activeResource = renderViews.find((v) => v.id === activeView);
  async function releaseViews(retained = [], candidates = renderViews) {
    const keep = new Set(retained.map(view => view.id));
    await Promise.all(candidates.filter(view => !keep.has(view.id)).map(view =>
      api(`/${view.type === 'tiles' ? 'tiles' : 'splats'}/${view.id}/close`, {}).catch(fail)));
  }
  function activateView(id) {
    if (id !== activeView) viewGeneration.current++;
    runtime.current?.cancelActiveBrush?.();
    setTool("navigate");
    setActiveView(id);
    setVisitedViews((prev) => (prev.includes(id) ? prev : [...prev, id]));
    if (
      id !== "pointcloud" &&
      [
        "edit",
        "render",
        "measure",
        ...studioPlugins.map((plugin) => plugin.id),
      ].includes(tab)
    )
      setTab("project");
  }
  async function closeRenderView(id, discard = false) {
    if (renderStats[id]?.dirty && !discard) {
      setClosingGaussian(id);
      return;
    }
    try {
      await api(
        `/${renderViews.find((v) => v.id === id)?.type === "tiles" ? "tiles" : "splats"}/${id}/close`,
        {},
      );
      setClosingGaussian(null);
      setRenderStats(prev => { const next = {...prev}; delete next[id]; return next; });
      setRenderViews((prev) => prev.filter((v) => v.id !== id));
      setVisitedViews((prev) => prev.filter((v) => v !== id));
      setActiveView((current) => (current === id ? "pointcloud" : current));
    } catch (e) {
      fail(e);
    }
  }
  const [dialog, setDialog] = useState(null),
    [input, setInput] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [conversion, setConversion] = useState(null),
    [tool, setToolState] = useState("navigate"),
    [labelSet, setLabelSet] = useState(lasLabelSet),
    [classQuery, setClassQuery] = useState(""),
    [category, setCategory] = useState(2),
    [tab, setTab] = useState("project"),
    [budget, setBudget] = useState(DEFAULT_POINT_BUDGET),
    [stats, setStats] = useState({}),
    [settings, setSettings] = useState({
      storageMode: "adjacent",
      dataDirectory: "",
    }),
    [saved, setSaved] = useState(""),
    [logOpen, setLogOpen] = useState(false),
    [tools, setTools] = useState([]),
    [selectedTool, setSelectedTool] = useState(null);
  const dialogRef = useDialogFocus(dialog, () => setDialog(null), busy);
  const gaussianRef = useDialogFocus(closingGaussian, () => setClosingGaussian(null), busy);
  function setTool(next) {
    runtime.current?.cancelInteraction?.();
    if (['region','section'].includes(next)) setRangeTool(next);
    if (['rectangle','polygon','brush'].includes(next)) setSelectionTool(next);
    setToolState(next);
  }
  function startRange(value) {
    if (selection) return;
    runtime.current?.startRange?.(value);
  }
  const renderMetadata = dataset?.metadata;
  const renderStyle = useMemo(
    () => resolveRenderStyle(workspace.renderStyle, renderMetadata),
    [workspace.renderStyle, renderMetadata],
  );
  const { mode, pointSize, edl } = renderStyle;
  function updateRenderStyle(value) {
    runtime.current?.cancelActiveBrush?.();
    setWorkspace((prev) => ({ ...prev, renderStyle: value }));
  }
  function patchRenderStyle(value) {
    runtime.current?.cancelActiveBrush?.();
    setWorkspace((prev) => ({
      ...prev,
      renderStyle: {
        ...resolveRenderStyle(prev.renderStyle, renderMetadata),
        ...value,
      },
    }));
  }
  function setMode(nextMode) {
    if(mode!==nextMode)patchRenderStyle({ mode:nextMode });
  }
  function setPointSize(pointSize) {
    patchRenderStyle({ pointSize });
  }
  function setEdl(edl) {
    patchRenderStyle({ edl });
  }
  const classes = labelSet.classes;
  const observedIds = useMemo(()=>[
    ...new Set([
      ...(stats.observedCategories || []),
      ...activeOperations
        .filter((op) => op.type === "classify")
        .map((op) => op.category),
    ]),
  ].sort((a, b) => a - b),[stats.observedCategories,activeOperations]);
  const displayClasses = [
    ...classes.map(c => labelSet.id === LAS_LABEL_SET_ID || labelSet.standard === lasStandard ? localizeClass(c, locale) : c),
    ...observedIds
      .filter((id) => !classes.some((c) => c.id === id))
      .map((id) => ({
        id,
        name: `ID ${id}`,
        aliases: [],
        color: "#b380e6",
        undefined: true,
      })),
  ];
  const runtime = useRef(),
    recoveryPending = useRef(false),
    persist = useRef(Promise.resolve()),
    timer = useRef();
  const signature = useMemo(
    () =>
      editSnapshot({
        operations,
        cursor,
        classes,
        labelSet,
        workspace,
        interaction: history.interaction,
      }),
    [
      operations,
      cursor,
      classes,
      labelSet,
      workspace.navigationMode,
      workspace.region,
      workspace.section,workspace.sectionStep,workspace.namedSections,
      workspace.measurements,
      workspace.measurementUnit,
      workspace.measurementCrs,
      workspace.renderStyle,
      history.interaction,
    ],
  );
  const currentSignature = useRef(signature);
  currentSignature.current = signature;
  const activeDataset = useRef(dataset);
  activeDataset.current = dataset;
  function openDock(panel) {
    setFocused(false);
    if (panel === "history") setHistoryLayout((p) => ({ ...p, visible: true }));
    if (panel === "point-properties") setPointLayout(p => ({ ...p, visible: true }));
    dispatchDock({ type: "open", id: panel });
  }
  function closeDock(panel) {
    if (panel === "point-properties") setPointLayout(p => ({ ...p, visible: false }));
    if (panel === "history")
      setHistoryLayout((p) => ({ ...p, visible: false }));
    dispatchDock({ type: "close", id: panel });
  }
  function toggleDock(panel) {
    if (focused) return openDock(panel);
    if (panel === "point-properties" && pointLayout.floating && pointLayout.visible) { closeDock(panel); return; }
    if (
      panel === "history" &&
      historyLayout.floating &&
      historyLayout.visible
    ) {
      closeDock(panel);
      return;
    }
    if (
      panel === "classification" &&
      classFloating &&
      dock.open.includes(panel)
    ) {
      closeDock(panel);
      return;
    }
    if (rightOpen && dockTab === panel) closeDock(panel);
    else openDock(panel);
  }
  function openLogs() {
    setLogOpen(true);
    if (window.innerWidth < 760) dispatchDock({ type: "collapse" });
  }
  function runRegisteredTool(entry) {
    activity("Tool selected", "info", { toolId: entry.id });
    if (entry.action === "open-source") setDialog("open");
    else if (entry.action === "logs") openLogs();
    else if (['csf', 'point-export'].includes(entry.action)) {
      setBuiltinInput(entry.action); setDialog('builtinInput');
    }
    else {
      setSelectedTool(entry);
      setDialog("tool");
    }
  }
  useEffect(() => {
    api("/tools")
      .then((result) => setTools(result.tools))
      .catch(fail);
    const onError = (e) =>
      activity(e.message || "Unhandled browser error", "error", {
        stack: e.error?.stack,
      });
    const onRejection = (e) =>
      activity(String(e.reason?.message || e.reason), "error", {
        stack: e.reason?.stack,
      });
    const onKey = (e) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector('[role=dialog],[role=menu]')) return;
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyJ") {
        e.preventDefault();
        setLogOpen((value) => !value);
      }
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  useEffect(() => {
    if (notice) activity(notice);
  }, [notice]);
  useEffect(() => {
    if (error) activity(error, "error");
  }, [error]);
  useEffect(() => {
    activity("Display settings changed", "info", { mode, edl });
  }, [mode, edl]);
  useEffect(() => {
    activity("Language changed", "info", { locale });
  }, [locale]);
  useEffect(() => {
    if (dataset)
      activity("Edit history changed", "info", {
        datasetId: dataset.id,
        cursor,
        operationCount: operations.length,
        operationId: operations[cursor - 1]?.id,
      });
  }, [dataset?.id, cursor, operations]);
  useEffect(() => {
    if (runtime.current) runtime.current.edlEnabled = edl;
  }, [edl, dataset?.id]);
  const dirty = useMemo(() => !!dataset && !sameEditSnapshot(signature, saved), [dataset, signature, saved]);
  const referencesKey = (resources) =>
    JSON.stringify(resources.map(referenceDisplayKey).sort());
  const currentReferences = [
    ...pointDatasets.map(pointLayerReference),
    ...renderSources.map((item) => ({ type: item.type, path: item.path })),
  ];
  // A standalone resource already owns its project file. Its saved edit state
  // must not also require saving a separate multi-resource collection.
  const projectDirty =
    (!!projectFile || currentReferences.length > 1) &&
    referencesKey(currentReferences) !== savedReferences;
  if (dataset) {
    if (dirty) inactiveDirty.current.add(dataset.id);
    else inactiveDirty.current.delete(dataset.id);
  }
  const exitDirty = useRef(false);
  const editDirty = useRef(false);
  editDirty.current =
    dirty ||
    inactiveDirty.current.size > 0 ||
    Object.values(renderStats).some((s) => s.dirty);
  exitDirty.current = projectDirty || editDirty.current || closeSaving;
  useEffect(() => {
    if (!desktop) return;
    let disposed = false,
      unlisten;
    import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
      const off = await getCurrentWindow().onCloseRequested((event) => {
        if (!allowExit.current && (exitDirty.current || recoveryPending.current || writeInProgress.current)) {
          event.preventDefault();
          closeRequest.current?.();
        }
      });
      if (disposed) off();
      else unlisten = off;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  const fail = (e) => setError(e.message || String(e));
  useEffect(() => {
    api("/settings").then(setSettings).catch(fail);
  }, []);
  useEffect(() => {
    const handler = (e) => {
      if (!allowExit.current && exitDirty.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
  useEffect(() => {
    runtime.current?.setOperations(activeOperations);
  }, [activeOperations]);
  useEffect(() => {
    runtime.current?.setMode(mode);
  }, [mode, dataset?.id]);
  useEffect(() => {
    runtime.current?.setClasses(classes);
  }, [classes, dataset?.id]);
  useEffect(() => {
    if (runtime.current) runtime.current.uniforms.pointSize.value = pointSize;
  }, [pointSize, dataset?.id]);
  useEffect(() => {
    if (runtime.current && runtime.current.budget !== budget) {
      runtime.current.budget = budget;
      runtime.current.requestSchedule();
    }
  }, [budget, dataset?.id]);
  useEffect(() => {
    runtime.current?.setTool(tool);
  }, [tool, dataset?.id]);
  useEffect(() => {
    if (dialog || fileMenu || targetHidden || closingApp) runtime.current?.cancelInteraction?.();
  }, [dialog, fileMenu, targetHidden, closingApp]);
  useEffect(()=>{
    const cancel=()=>runtime.current?.cancelInteraction?.();
    window.addEventListener('sceneloom-about',cancel);
    return()=>window.removeEventListener('sceneloom-about',cancel);
  },[]);
  const snapshot = () => ({
    sourceRevision: dataset.revision,
    ...history.snapshot(),
    classes,
    labelSet,
    workspace,
  });
  // Capture the owner now, but use the revision acknowledged by the preceding write.
  const editBases = useRef(new Map());
  const writeInProgress = useRef(false);
  writeInProgress.current = saving || closeSaving;
  const recoveryStart = useRef(0);
  function enqueue(id, action, value) {
    const owner = editBases.current.get(id);
    const next = persist.current.then(async () => {
      if (!owner?.token || owner !== editBases.current.get(id)) throw Error('编辑会话已变化，请重新打开工程');
      const result = await api(`/datasets/${id}/${action}`, {...value, baseToken:owner.token});
      owner.token = result.editToken;
      return result;
    });
    // A failed write is reported to its caller. It must not permanently block exit.
    persist.current = next.catch(() => {});
    return next;
  }
  useEffect(() => {
    clearTimeout(timer.current);
    if (!dataset || closeSaving || saving) return;
    if (dirty) recoveryPending.current = true;
    if (!recoveryPending.current) return;
    recoveryStart.current ||= Date.now();
    const value = snapshot();
    timer.current = setTimeout(() => {
      recoveryStart.current = 0;
      enqueue(dataset.id, 'session', value).then(() => {
        if (!dirty && activeDataset.current === dataset && currentSignature.current === signature)
          recoveryPending.current = false;
      }).catch(fail);
    }, Math.min(350, Math.max(0, 3000 - (Date.now() - recoveryStart.current))));
    return () => clearTimeout(timer.current);
  }, [signature, dataset, saved, closeSaving, saving]);
  function accept(ds) {
    viewGeneration.current++;
    recoveryStart.current = 0;
    editBases.current.set(ds.id, {token:ds.editToken});
    if (ds.recovered) inactiveDirty.current.add(ds.id);
    else inactiveDirty.current.delete(ds.id);
    runtime.current?.cancelInteraction?.();
    setPointInfo(null);
    clearTimeout(timer.current);
    recoveryPending.current = false;
    setDataset(ds);
    setTab("edit");
    setPointDatasets((previous) => [
      ...previous.filter(
        (item) =>
          item.id !== ds.id &&
          item.folder !== ds.folder &&
          item.projectPath !== ds.projectPath,
      ),
      {...ds,visible:previous.find(item=>item.projectPath===ds.projectPath)?.visible??true,referenceGain:previous.find(item=>item.projectPath===ds.projectPath)?.referenceGain??.55},
    ]);
    history.reset(
      ds.session.operations,
      ds.session.cursor,
      ds.session.interaction,
    );
    setWorkspace(ds.session.workspace || { region: null });
    const labels = labelSetForSession(ds.session);
    setLabelSet(labels);
    setCategory(
      labels.classes.find((c) => c.id === 2 && !c.reserved)?.id ??
        labels.classes.find((c) => !c.reserved)?.id ??
        0,
    );
    setClassQuery("");
    const savedSession = ds.savedSession || (ds.recovered ? null : ds.session);
    const savedLabels = savedSession && labelSetForSession(savedSession);
    setSaved(
      savedSession
        ? editSnapshot({
            ...savedSession,
            operations: savedSession.operations || [],
            cursor: savedSession.cursor || 0,
            classes: savedLabels.classes,
            labelSet: savedLabels,
            interaction: serializeInteraction(
              interactionHistoryReducer({}, { type: "reset", ...savedSession }),
            ),
          })
        : "",
    );
    setStats({});
    setTool("navigate");
    setNotice(
      ds.recovered
        ? "已恢复上次未保存的编辑会话"
        : "数据已打开，源文件保持不变",
    );
  }
  async function preservePointSession() {
    runtime.current?.commitActiveBrush?.();
    if (!dataset) return;
    clearTimeout(timer.current);
    const value = snapshot();
    setPointDatasets(prev=>prev.map(item=>item.id===dataset.id?{...item,session:structuredClone(value)}:item));
    if (!recoveryPending.current && sameEditSnapshot(editSnapshot(value), saved)) return;
    await enqueue(dataset.id, 'session', value);
  }
  const canLoadConversion=useRef(false);
  canLoadConversion.current=!busy&&!saving&&!dialog&&!closingApp&&!closingGaussian&&!fileMenu;
  const taskManager = useTasks({
    onComplete: async (task) => {
      if (task.toolId === "builtin.potree") {
        const owner=conversionSources.current.get(task.id);
        conversionSources.current.delete(task.id);
        const current=()=>owner && owner.generation===viewGeneration.current && canLoadConversion.current && history.isCurrent() && !document.querySelector('[role=dialog],[role=menu]');
        const deferred=()=>setNotice('转换完成，当前数据已变化，请从任务中查看成果');
        if(!current())return deferred();
        const result = await api(`/jobs/${task.id}`);
        if (result.dataset) {
          if(!current())return deferred();
          await preservePointSession();
          if(!current())return deferred();
          accept(result.dataset);
          activateView("pointcloud");
          await remember(owner.source, "pointcloud");
        }
      }
      setNotice(
        task.toolId === "builtin.potree"
          ? "转换完成，已自动加载"
          : "工具任务已完成",
      );
    },
    onFailure: (task) => {conversionSources.current.delete(task.id);setError(task.error || "任务失败");},
    onError: fail,
  });
  function addRenderResource(view) {
    setRenderViews((previous) => [
      ...previous.filter(
        (item) => item.id !== view.id && item.path !== view.path,
      ),
      view,
    ]);
    setRenderSources((previous) => [
      ...previous.filter(
        (item) => item.id !== view.id && item.path !== view.path,
      ),
      view,
    ]);
  }
  async function changeRecent(value) {
    const next = await api("/recent-work", value);
    setRecent(next);
    return next;
  }
  function remember(path, type, project = false) {
    return changeRecent({
      action: "remember",
      group: project ? "projects" : "data",
      path,
      type,
    }).catch(fail);
  }
  function chooseOpen(type = "auto") {
    setFileMenu(false);
    setInput("");
    setDataType(type);
    setDialog("open");
  }
  function clearProject() {
    viewGeneration.current++;
    editBases.current.clear();
    recoveryStart.current = 0;
    recoveryPending.current = false;
    setSaved(''); setStats({}); setPointInfo(null); setFocused(false);
    clearTimeout(timer.current);
    setDataset(null);
    setPointDatasets([]);
    setRenderViews([]);
    setRenderSources([]);
    setRenderStats({});
    setVisitedViews([]);
    setActiveView("pointcloud");
    setProjectFile("");
    setSavedReferences("[]");
    setSelection(null);
    history.reset([], 0);
    setWorkspace({ region: null });
    setTool("navigate");
    setTab("project");
    inactiveDirty.current.clear();
  }
  async function newProject() {
    if (busy || saving) return;
    if (
      exitDirty.current &&
      !window.confirm(t("当前编辑将暂存为恢复记录，是否切换项目？"))
    )
      return;
    try {
      setBusy(true);
      await preservePointSession();
      await releaseViews();
      await workspaceWrites.current;
      clearProject();
      setFileMenu(false);
      await changeRecent({
        action: "workspace",
        resources: [],
        projectFile: "",
      });
    } catch (e) {
      fail(e);
    } finally { setBusy(false); }
  }
  useEffect(() => {
    api("/recent-work")
      .then((value) => {
        setRecent(value);
        lastWorkspace.current = value.workspace;
        setRecentReady(true);
      })
      .catch(fail);
  }, []);
  const resourceReferences = [
    ...pointDatasets.map(pointLayerReference),
    ...renderSources.map((item) => ({ type: item.type, path: item.path })),
  ];
  const workspaceKey = JSON.stringify({
    resources: resourceReferences,
    projectFile,
    activePath: renderViewActive ? activeResource?.path : dataset?.projectPath,
  });
  useEffect(() => {
    if (!recentReady || busy || restoring.current || !resourceReferences.length)
      return;
    const value = { action: "workspace", ...JSON.parse(workspaceKey) };
    lastWorkspace.current = value;
    // Serialize writes so an older response cannot overwrite the last active dataset.
    workspaceWrites.current = workspaceWrites.current
      .catch(() => {})
      .then(() => api("/recent-work", value))
      .catch(fail);
  }, [workspaceKey, recentReady, busy]);
  async function resumeWorkspace() {
    const previous = lastWorkspace.current || recent.workspace;
    if (!previous?.resources?.length || busy) return;
    restoring.current = true;
    setBusy(true);
    setError("");
    try {
      await preservePointSession();
      await releaseViews();
      clearProject();
      const ordered = [...previous.resources].sort(
        (a, b) =>
          Number(a.path === previous.activePath) -
          Number(b.path === previous.activePath),
      );
      const failures = [];
      for (const item of ordered) {
        try {
          const result = await api("/open", {
            path: item.path,
            type: item.type === "pointcloud" ? "project" : item.type,
          });
          if (result.dataset) {
            accept(result.dataset);
            setPointDatasets(prev=>prev.map(entry=>entry.id===result.dataset.id?{...entry,visible:item.visible!==false,referenceGain:item.referenceGain??.55}:entry));
            activateView("pointcloud");
          } else if (result.view) {
            addRenderResource(result.view);
            activateView(result.view.id);
          }
        } catch (e) {
          failures.push(item.path + ": " + e.message);
          if (item.type === "pointcloud")
            setPointDatasets((prev) => [
              ...prev,
              {
                id: item.path,
                projectPath: item.path,
                metadata: { name: item.path.split(/[\\/]/).at(-1), points: 0 },
                unavailable: e.message,
                visible:item.visible!==false,referenceGain:item.referenceGain??.55,
              },
            ]);
          else
            setRenderSources((prev) => [
              ...prev,
              {
                id: item.path,
                path: item.path,
                type: item.type,
                name: item.path.split(/[\\/]/).at(-1),
                unavailable: e.message,
              },
            ]);
        }
      }
      setProjectFile(previous.projectFile || "");
      setSavedReferences(
        previous.projectFile ? referencesKey(previous.resources) : "[]",
      );
      if (failures.length) setError(failures.join("\n"));
    } catch (e) {
      fail(e);
    } finally {
      restoring.current = false;
      setBusy(false);
    }
  }
  const saveDisabled = busy || saving || closeSaving || (!projectFile && !currentReferences.length);
  function requestProjectSave() {
    if (saveDisabled) return;
    runtime.current?.commitActiveBrush?.();
    setFileMenu(false);
    if (projectFile) return saveDataProject(projectFile);
    setProjectDestination('');
    setDialog('saveProject');
  }
  async function saveCollection(destination) {
    const result = await api('/project-collection', { path:destination.trim(), resources:currentReferences });
    setProjectFile(result.path);
    setSavedReferences(referencesKey(currentReferences));
    await remember(result.path, 'project', true);
    return result.path;
  }
  async function saveDataProject(destination = projectDestination) {
    if (saveDisabled || !destination.trim()) return;
    setBusy(true);
    setSaving(true);
    try {
      await savePointEdits();
      await saveCollection(destination);
      setDialog(null);
      setNotice('项目引用与点云编辑已保存');
    } catch (error) {
      if (savedCount.current) setNotice('部分点云已保存，项目保存未完成。请检查错误后重试。');
      fail(error);
    } finally {
      setBusy(false);
      setSaving(false);
    }
  }
  async function open(
    source = input,
    selectedType = dataType,
    recordHistory = true,
  ) {
    if (typeof source !== "string") source = input;
    if (saving || busy) return;
    setBusy(true);
    setError("");
    try {
      await preservePointSession();
      const result = await api("/open", {
        path: source.trim().replace(/^"|"$/g, ""),
        type: selectedType,
      });
      if (result.kind === "project") {
        const incoming = result.results.flatMap(item => item.view ? [item.view] : []);
        if (
          exitDirty.current &&
          !window.confirm(t("当前编辑将暂存为恢复记录，是否切换项目？"))
        ) {
          await releaseViews(renderViews, incoming);
          return;
        }
        await releaseViews(incoming);
        clearProject();
        setProjectFile(result.path);
        setSavedReferences(
          referencesKey([
            ...result.results.map((item) =>
              item.dataset
                ? { ...pointLayerReference(item.dataset),...item.display }
                : { type: item.view.type, path: item.view.path },
            ),
            ...result.unavailable,
          ]),
        );
        await remember(result.path, "project", true);
        for (const item of result.results) {
          if (item.dataset){accept(item.dataset);setPointDatasets(prev=>prev.map(entry=>entry.id===item.dataset.id?{...entry,...item.display}:entry));}
          else if (item.view) addRenderResource(item.view);
        }
        for (const item of result.unavailable) {
          const name = item.path.split(/[\\/]/).at(-1);
          if (item.type === "pointcloud") {
            setPointDatasets((previous) =>
              previous.some((entry) => entry.projectPath === item.path)
                ? previous
                : [
                    ...previous,
                    {
                      id: item.path,
                      projectPath: item.path,
                      metadata: { name, points: 0 },
                      unavailable: item.error,
                      visible:item.visible!==false,referenceGain:item.referenceGain??.55,
                    },
                  ],
            );
          } else {
            setRenderSources((previous) =>
              previous.some((entry) => entry.path === item.path)
                ? previous
                : [
                    ...previous,
                    {
                      id: item.path,
                      type: item.type,
                      path: item.path,
                      name,
                      unavailable: item.error,
                    },
                  ],
            );
          }
        }
        const last = result.results.at(-1);
        if (last) activateView(last.view?.id || "pointcloud");
        setDialog(null);
        setNotice(
          result.unavailable.length
            ? "项目已打开，部分数据源不可用"
            : "项目数据已打开",
        );
        if (result.unavailable.length) {
          setError(
            result.unavailable
              .map((item) => `${item.path}: ${t(item.error)}`)
              .join("\n"),
          );
        }
      } else if (["gaussian", "tiles"].includes(result.kind)) {
        addRenderResource(result.view);
        if (recordHistory)
          await remember(source.trim().replace(/^"|"$/g, ""), result.kind);
        activateView(result.view.id);
        setDialog(null);
        setNotice(
          result.kind === "tiles"
            ? "3D Tiles 已在独立视图中打开"
            : "3DGS 已在独立视图中打开",
        );
      } else if (result.kind === "convert") {
        setConversion(result);
        setDialog("convert");
      } else {
        accept(result.dataset);
        if (recordHistory)
          await remember(source.trim().replace(/^"|"$/g, ""), "pointcloud");
        activateView("pointcloud");
        setDialog(null);
        if (result.reused) setNotice("已复用现有转换数据");
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  const savedCount = useRef(0);
  async function savePointEdits() {
    savedCount.current = 0;
    runtime.current?.commitActiveBrush?.();
    clearTimeout(timer.current);
    recoveryStart.current = 0;
    const pending = [...inactiveDirty.current].filter(id => id !== dataset?.id);
    const value = dataset && snapshot();
    const standalone = !projectFile && currentReferences.length === 1;
    if (value && (standalone || recoveryPending.current || !sameEditSnapshot(editSnapshot(value), saved))) {
      await enqueue(dataset.id, 'save', value);
      savedCount.current++;
      if (activeDataset.current !== dataset) throw Error('编辑会话已变化，请重新打开工程');
      const savedValue = editSnapshot(value);
      if (sameEditSnapshot(currentSignature.current, savedValue)) recoveryPending.current = false;
      setSaved(savedValue);
    }
    for (const id of pending) {
      // Preserve the snapshot this window left behind, even if a different
      // window has since reopened the same dataset on the local service.
      const layer = pointDatasets.find(item => item.id === id);
      if (!layer?.session) throw Error('编辑会话已变化，请重新打开工程');
      await enqueue(id, 'save', {...layer.session, sourceRevision:layer.revision});
      savedCount.current++;
      inactiveDirty.current.delete(id);
    }
  }
  async function save() {
    if (saveDisabled) return;
    if (projectFile || currentReferences.length > 1 || !dataset) return requestProjectSave();
    setFileMenu(false);
    setBusy(true);
    setSaving(true);
    try {
      await savePointEdits();
      setNotice("工程已保存");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      setSaving(false);
    }
  }
  async function finishClose() {
    await persist.current;
    await workspaceWrites.current;
    allowExit.current = true;
    try {
      if (desktop) {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        await getCurrentWindow().destroy();
      } else window.close();
    } catch (e) {
      allowExit.current = false;
      throw e;
    }
  }
  async function requestClose() {
    setFileMenu(false);
    if (busy || saving || closeSaving) {
      setNotice(t("请等待当前操作完成后再关闭"));
      return;
    }
    if (exitDirty.current) {
      setCloseDestination(projectFile);
      setClosingApp(true);
    } else {
      try {
        // Undo followed by a quick exit may still have a dirty recovery on disk.
        if (recoveryPending.current) {
          setCloseSaving(true);
          try {
            await preservePointSession();
          } catch (error) {
            // The current edit matches its save point. Never clear a newer recovery.
            if (error.code !== 'EDIT_CONFLICT') throw error;
          }
        }
        await finishClose();
      } catch (e) {
        fail(e);
      } finally {
        setCloseSaving(false);
      }
    }
  }
  closeRequest.current = requestClose;
  async function saveAndClose() {
    if (closeSaving) return;
    setCloseSaving(true);
    try {
      await savePointEdits();
      if (projectFile || currentReferences.length > 1) {
        const path = await saveCollection(projectFile || closeDestination);
        await changeRecent({
          action: "workspace",
          resources: currentReferences,
          projectFile: path,
          activePath: renderViewActive
            ? activeResource?.path
            : dataset?.projectPath,
        });
      }
      inactiveDirty.current.clear();
      await finishClose();
    } catch (e) {
      if (savedCount.current) setNotice('部分点云已保存，项目保存未完成。请检查错误后重试。');
      fail(e);
    } finally {
      setCloseSaving(false);
    }
  }
  async function discardAndClose() {
    if (closeSaving) return;
    setCloseSaving(true);
    clearTimeout(timer.current);
    runtime.current?.cancelActiveBrush?.();
    try {
      await persist.current;
      for (const item of pointDatasets) {
        if (item.unavailable || (!inactiveDirty.current.has(item.id) && !(item.id === dataset?.id && recoveryPending.current))) continue;
        try {
          await enqueue(item.id, 'discard', {});
        } catch (error) {
          // The user explicitly abandoned this window's edits. A newer
          // recovery belongs to another window and must stay untouched.
          if (error.code !== 'EDIT_CONFLICT') throw error;
        }
      }
      if (projectFile) {
        await workspaceWrites.current;
        const result = await api("/open", {
          path: projectFile,
          type: "project",
        });
        const resources = [
          ...result.results.map((item) =>
            item.dataset
              ? { ...pointLayerReference(item.dataset), ...item.display }
              : { type: item.view.type, path: item.view.path },
          ),
          ...result.unavailable,
        ];
        await changeRecent({ action: "workspace", resources, projectFile });
      }
      await finishClose();
    } catch (e) {
      fail(e);
    } finally {
      setCloseSaving(false);
    }
  }
  function openPointExport() {
    if (!dataset || busy || saving) return;
    runtime.current?.commitActiveBrush?.();
    setDialog("exportPointCloud");
  }
  async function startConversion() {
    setBusy(true);
    try {
      const generation = viewGeneration.current;
      const result = await api("/convert", { source: conversion.source });
      if (result.id && !result.dataset)
        conversionSources.current.set(result.id, {source:conversion.source, generation});
      if (result.dataset) {
        accept(result.dataset);
        await remember(conversion.source, "pointcloud");
        activateView("pointcloud");
        setDialog(null);
      } else {
        taskManager.track(result);
        setDialog(null);
        openDock("tasks");
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  function undoInteraction() {
    if (runtime.current?.cancelActiveBrush?.()) return;
    if (runtime.current?.cancelSelectionGesture?.()) return;
    history.undo();
  }
  function redoInteraction() {
    if (runtime.current?.cancelActiveBrush?.()) return;
    if (runtime.current?.cancelSelectionGesture?.()) return;
    history.redo();
  }
  function apply(type) {
    if (!selection || history.selectionBlocked) return;
    runtime.current?.commitActiveBrush?.();
    const op = {
      ...runtime.current?.editFilter(history.excludedClasses),
      selection,
      scope: workspace.region || null,
      invert,
      type,
      category,
      id: crypto.randomUUID(),
    };
    history.commit(op, { clearSelection: true });
    if (type === "classify") setMode("classification");
    setNotice(
      type === "delete"
        ? "已删除选中点"
        : t("分类已应用：{0}（{1}）", {
            0: displayClasses.find((c) => c.id === category)?.name || category,
            1: category,
          }),
    );
  }
  useEffect(() => {
    const key = (e) => {
      const editable = e.target.closest?.(
        "input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable=true]",
      );
      if (e.defaultPrevented || e.isComposing || document.querySelector("[role=dialog],[role=menu]")) return;
      if(e.code==='F8'&&!editable&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.repeat){
        e.preventDefault();toggleFocus();return;
      }
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyS") {
        e.preventDefault();
        if(!e.repeat)save();
        return;
      }
      if (editable) return;
      if (renderViewActive) return;
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ") {
        e.preventDefault();
        e.shiftKey ? redoInteraction() : undoInteraction();
      } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyY") {
        e.preventDefault();
        redoInteraction();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  function toggleFocus(){
    runtime.current?.cancelInteraction?.();
    setFocused(value=>!value);
  }
  function toggleProjectPanel(){
    setLeftOpen(focused||!leftOpen);setFocused(false);
  }
  const tabs = [
    ["project", t("工程")],
    ["edit", t("点云编辑")],
    ["render", t("点云渲染")],
    ["measure", t("点云测量")],
  ];
  const PluginRibbon = studioPlugins.find((p) => p.id === tab)?.Ribbon;
  const pointInput={excludedClasses:history.excludedClasses,dataset,operations:activeOperations,operationKey,workspace,runtime};
  const csf = useCsf({ ...pointInput, labelSet, history, setMode, setTool });
  const denoise=useDenoise({...pointInput,history,selection,invert,category,labelSet,setMode,setTool,active:!renderViewActive});
  const pointStatistics=usePointStatistics({...pointInput,history,selection,invert});
  const pointRaster=usePointRaster({...pointInput,selection,invert,onStarted:job=>{taskManager.track(job);setDialog(null);openDock('tasks');}});
  function configureBuiltin(action) {
    activateView('pointcloud'); setDialog(null); runtime.current?.cancelActiveBrush?.();
    if (action === 'csf') { setTab('edit'); openDock('csf'); }
    else if (action === 'point-export') openPointExport();
  }
  useEffect(() => {
    if (!toolRequest?.afterOpen || !dataset) return;
    configureBuiltin(toolRequest.action);
    setToolRequest(null);
  }, [dataset?.id, toolRequest?.id]);
  const pointProjectActions = (
    <div className="ribbon-group">
      <div className="ribbon-actions ribbon-stack">
        <Button
          icon={Save}
          disabled={saveDisabled}
          onClick={save}
          title={t("保存当前状态、待应用选区和撤销重做历史")}
        >
          {t("保存工程")}
        </Button>
        <Button
          icon={FolderOpen}
          disabled={!dataset || busy || saving}
          onClick={openPointExport}
        >
          {t("导出编辑点云")}
        </Button>
      </div>
      <small className="group-caption">{t("工程文件")}</small>
    </div>
  );
  return (
    <StudioPlugins
      host={{
        dataset,
        operations,
        cursor,
        selection,
        setSelection,
        invert,
        workspace,
        history: { ...history, undo: undoInteraction, redo: redoInteraction },
        labelSet,
        t,
        runtime,
        tab,
        setTab,
        tool,
        setTool,
        setMode,
        openDock,
        onError: fail,
        toolRequest,
      }}
    >
      <div
        className={`app ${leftOpen&&!focused ? "show-left" : ""} ${rightOpen&&!focused ? "show-right" : ""} ${ribbonOpen ? "" : "ribbon-collapsed"}`}
      >
        {desktop && <DesktopDrop t={t} onPath={path => open(path, 'auto')} onNotice={setNotice}
          blocked={busy || saving || closeSaving || closingApp || closingGaussian || dialog || fileMenu || allowExit.current} />}
        <nav className="tabs">
          <div className="file-menu" onKeyDown={e=>{
            if(fileMenu&&e.key==='Escape'){
              e.preventDefault();e.stopPropagation();setFileMenu(false);
              e.currentTarget.firstElementChild.focus();
            }
          }}>
            <button
              aria-expanded={fileMenu}
              onClick={() => setFileMenu(!fileMenu)}
            >
              {t("文件")}
            </button>
            {fileMenu && (
              <>
                <button
                  className="file-menu-backdrop"
                  tabIndex={-1}
                  aria-label={t("关闭文件菜单")}
                  onClick={() => setFileMenu(false)}
                />
                <div
                  className="file-menu-content"
                  role="menu" aria-label={t('文件')}
                  onKeyDown={event=>{
                    const items=[...event.currentTarget.querySelectorAll('button:not(:disabled)')].filter(item=>item.getClientRects().length);
                    const index=items.indexOf(event.target);
                    if(event.key==='Tab'){
                      if(index===(event.shiftKey?0:items.length-1))setFileMenu(false);
                      return;
                    }
                    if(!items.length||!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
                    event.preventDefault();
                    const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
                    items[next].focus();
                  }}
                >
                  <button autoFocus disabled={busy || saving} onClick={newProject}>
                    {t("新建项目")}
                  </button>
                  <button disabled={busy} onClick={() => chooseOpen("project")}>
                    {t("打开项目")}
                  </button>
                  <button disabled={busy} onClick={() => chooseOpen()}>
                    {t("打开数据")}
                  </button>
                  <button disabled={saveDisabled} onClick={requestProjectSave}>
                    {t("保存项目")}
                  </button>
                  <button disabled={busy || saving} onClick={requestClose}>
                    {t("退出")}
                  </button>
                  <RecentWork
                    compact
                    recent={recent}
                    t={t}
                    busy={busy}
                    onChange={(v) => changeRecent(v).catch(fail)}
                    onOpen={(path, type) => {
                      setFileMenu(false);
                      if (path) open(path, type);
                      else chooseOpen(type);
                    }}
                  />
                </div>
              </>
            )}
          </div>
          {[
            ...tabs,
            ...studioPlugins.map((p) => [p.id, t(p.label)]),
            ["view", t("视图")],
          ].map(([id, label]) => (
            <button
              key={id}
              disabled={
                renderViewActive &&
                [
                  "edit",
                  "render",
                  "measure",
                  ...studioPlugins.map((p) => p.id),
                ].includes(id)
              }
              className={tab === id ? "active" : ""}
              onClick={() => {
                runtime.current?.cancelActiveBrush?.();
                if (id !== tab) setTool("navigate");
                setTab(id);
              }}
            >
              {label}
            </button>
          ))}
          <div className="quick">
            <label className="language-picker">
              <Languages size={14} />
              <select
                aria-label={t("语言")}
                value={locale}
                onChange={(e) => setLocale(e.target.value)}
              >
                <option value="zh-CN">中文</option>
                <option value="en">English</option>
              </select>
            </label>
            <button title={t("打开")} onClick={() => setDialog("open")}>
              <FolderOpen size={16} />
            </button>
            <button
              title={t("保存工程")}
              disabled={saveDisabled}
              onClick={save}
            >
              <Save size={16} />
            </button>
            <span className="divider" />
            <button title={t("设置")} onClick={() => setDialog("settings")}>
              <Settings size={16} />
            </button>
            <button title={t('关于')} aria-label={t('关于')} onClick={() => window.dispatchEvent(new Event('sceneloom-about'))}>
              <Info size={16} />
            </button>
          </div>
          <span className="local-badge">
            <i />
            <span title={projectFile}>
              {projectFile
                ? projectFile.split(/[\\/]/).at(-1)
                : t("未命名项目")}
              {projectDirty ? " *" : ""}
            </span>
          </span>
          <div className="layout-controls">
            <button title={`${t('专注模式')} (F8)`} aria-label={t('专注模式')} aria-pressed={focused} aria-keyshortcuts="F8" onClick={toggleFocus}><Maximize2 size={15}/></button>
            <button
              title={t("显示工程面板")}
              aria-label={t("显示工程面板")}
              aria-expanded={leftOpen&&!focused}
              onClick={toggleProjectPanel}
            >
              <PanelLeft size={15} />
            </button>
            <button
              title={t("显示属性面板")}
              aria-label={t("显示属性面板")}
              aria-expanded={!focused && rightOpen && dockTab === "properties"}
              onClick={() => toggleDock("properties")}
            >
              <PanelRight size={15} />
            </button>
            <button
              title={t(ribbonOpen ? "折叠功能区" : "展开功能区")}
              aria-label={t(ribbonOpen ? "折叠功能区" : "展开功能区")}
              aria-expanded={ribbonOpen}
              onClick={() => setRibbonOpen(!ribbonOpen)}
            >
              {ribbonOpen ? (
                <ChevronsUp size={15} />
              ) : (
                <ChevronsDown size={15} />
              )}
            </button>
          </div>
        </nav>
        <section className="ribbon" data-tab={tab}>
          {tab === "project" && (
            <div className="ribbon-group">
              <div className="ribbon-actions">
                <Button
                  large
                  icon={FolderOpen}
                  onClick={() => setDialog("open")}
                >
                  {t("打开数据")}
                </Button>
                <div className="ribbon-stack">
                  <Button
                    icon={Save}
                    disabled={saveDisabled}
                    onClick={save}
                  >
                    {t("保存工程")}
                  </Button>
                  <Button
                    icon={FolderOpen}
                    disabled={renderViewActive}
                    onClick={() => setDialog("package")}
                  >
                    {t("打包工程")}
                  </Button>
                  <Button
                    icon={Save}
                    disabled={!dataset || busy || renderViewActive}
                    onClick={openPointExport}
                  >
                    {t("导出编辑点云")}
                  </Button>
                </div>
              </div>
            </div>
          )}
          {tab === "view" ? (
            <ViewRibbon
              panels={panelDefinitions}
              activePanel={
                historyLayout.floating &&
                historyLayout.visible &&
                !renderViewActive
                  ? "history"
                  : rightOpen
                    ? dockTab
                    : null
              }
              leftOpen={leftOpen&&!focused}
              logOpen={logOpen}
              renderViewActive={renderViewActive}
              t={t}
              onProject={toggleProjectPanel}
              onPanel={toggleDock}
              onLogs={() => (logOpen ? setLogOpen(false) : openLogs())}
            />
          ) : renderViewActive ? (
            <div className="ribbon-group">
              <div className="ribbon-actions">
                <span className="render-view-caption">
                  {t(
                    activeResource?.type === "tiles"
                      ? "3D Tiles 视图"
                      : "3DGS 编辑视图",
                  )}
                </span>
                <Button
                  icon={BoxSelect}
                  onClick={() => activateView("pointcloud")}
                >
                  {t("返回点云视图")}
                </Button>
              </div>
            </div>
          ) : tab === "measure" ? (
            <MeasurementRibbon
              tool={tool}
              onTool={setTool}
              disabled={!dataset}
              onResults={() => openDock("measurements")}
              t={t}
            />
          ) : tab === "render" ? (
            <>
              <div className="ribbon-group">
                <fieldset
                  className="ribbon-render-controls"
                  disabled={!dataset}
                >
                  <label className="ribbon-render-control">
                    {t("着色方式")}
                    <select
                      aria-label={t("着色方式")}
                      value={mode}
                      onChange={(e) => setMode(e.target.value)}
                    >
                      <option value="height">{t("高程")}</option>
                      <option
                        value="rgb"
                        disabled={!modeAvailable(dataset?.metadata, "rgb")}
                      >
                        {t("RGB 原色")}
                      </option>
                      <option
                        value="classification"
                        disabled={
                          !modeAvailable(dataset?.metadata, "classification")
                        }
                      >
                        {t("分类")}
                      </option>
                      <option
                        value="intensity"
                        disabled={
                          !modeAvailable(dataset?.metadata, "intensity")
                        }
                      >
                        {t("强度")}
                      </option>
                      <option
                        value="time"
                        disabled={!modeAvailable(dataset?.metadata, "time")}
                      >
                        {t("GPS 时间")}
                      </option>
                    </select>
                  </label>
                  <label className="ribbon-render-control">
                    {t("点大小")}
                    <span>{pointSize}px</span>
                    <input
                      aria-label={t("点大小")}
                      type="range"
                      min="1"
                      max="6"
                      step=".5"
                      value={pointSize}
                      onChange={(e) => setPointSize(+e.target.value)}
                    />
                  </label>
                  <label className="ribbon-render-control">
                    {t("显示点预算")}
                    <select
                      aria-label={t("显示点预算")}
                      value={budget}
                      onChange={(e) => setBudget(+e.target.value)}
                    >
                      {POINT_BUDGETS.map((n) => (
                        <option key={n} value={n}>
                          {t("{0} 点", { 0: format(n) })}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="ribbon-render-control">
                    {t("EDL 深度增强")}
                    <input
                      aria-label={t("EDL 深度增强")}
                      type="checkbox"
                      checked={edl}
                      onChange={(e) => setEdl(e.target.checked)}
                      style={{ width: "auto", accentColor: "#278c87" }}
                    />
                  </label>
                </fieldset>
              </div>
              <div className="ribbon-group">
                <div className="ribbon-actions">
                  <Button
                    large
                    icon={SlidersHorizontal}
                    disabled={!dataset}
                    onClick={() => openDock("render")}
                  >
                    {t("渲染设置")}
                  </Button>
                </div>
              </div>
            </>
          ) : tab === "edit" ? (
            <>
              <div className="ribbon-group">
                <div className="ribbon-actions">
                  <Button
                    large
                    icon={Tags}
                    title={t("管理标签集")}
                    onClick={() => {
                      runtime.current?.cancelActiveBrush?.();
                      setDialog("labels");
                    }}
                  >
                    {t("管理标签集")}
                  </Button>
                </div>
                <small className="group-caption">{t('标签')}</small>
              </div>
              <div className="ribbon-group">
                <div className="ribbon-actions">
                  <Button
                    large
                    icon={MousePointer2}
                    title={`${t("浏览")} (V)`}
                    aria-keyshortcuts="V"
                    className={tool === "navigate" ? "selected" : ""}
                    onClick={() => setTool("navigate")}
                  >
                    {t("浏览")}
                  </Button>
                  <RibbonSplitButton
                    label={t(
                      selectionTool === "polygon"
                        ? "多边形"
                        : selectionTool === "brush"
                          ? "分类画刷"
                          : "矩形",
                    )}
                    icon={
                      selectionTool === "polygon"
                        ? Lasso
                        : selectionTool === "brush"
                          ? Paintbrush
                          : BoxSelect
                    }
                    menuLabel={t("选择工具")}
                    shortcut={
                      selectionTool === "rectangle"
                        ? "R"
                        : selectionTool === "polygon"
                          ? "L"
                          : "B"
                    }
                    disabled={!dataset}
                    value={selectionTool}
                    selected={["rectangle", "polygon", "brush"].includes(tool)}
                    options={[
                      { value: "rectangle", label: t("矩形"), icon: BoxSelect },
                      { value: "polygon", label: t("多边形"), icon: Lasso },
                      {
                        value: "brush",
                        label: t("分类画刷"),
                        icon: Paintbrush,
                      },
                    ]}
                    onSelect={(value) => {
                      runtime.current?.cancelActiveBrush?.();
                      setSelectionTool(value);
                      setTool(value);
                    }}
                  />
                  <RibbonSplitButton label={t(rangeTool==='section'?'剖面':'局部截取')} icon={rangeTool==='section'?Columns2:Crop} shortcut={rangeTool==='section'?'C':'Shift+C'} disabled={!dataset||!!selection} value={rangeTool} selected={['region','section'].includes(tool)}
                    options={[{value:'region',label:t('局部截取'),icon:Crop},{value:'section',label:t('剖面'),icon:Columns2}]}
                    onSelect={startRange}/>
                </div>
                <small className="group-caption">{t('选择工具')}</small>
              </div>
              <div className="ribbon-group">
                <div className="ribbon-actions">
                  <Button
                    large
                    icon={Tags}
                    disabled={!selection || history.selectionBlocked}
                    title={t(
                      selection
                        ? "将目标类别应用到当前组合选区"
                        : "请先使用矩形、多边形或画刷选择点",
                    )}
                    className="primary"
                    onClick={() => apply("classify")}
                  >
                    {t("应用分类")}
                  </Button>
                  <div className="ribbon-stack">
                    <Button
                      icon={Trash2}
                      disabled={!selection || history.selectionBlocked}
                      onClick={() => apply("delete")}
                    >
                      {t("删除选区")}
                    </Button>
                    <Button
                      icon={Scan}
                      disabled={!selection || targetHidden}
                      className={invert ? "selected" : ""}
                      onClick={() => setInvert(!invert)}
                    >
                      {t("反选")}
                    </Button>
                  </div>
                </div>
                <small className="group-caption">{t('选区操作')}</small>
              </div>
              <div className="ribbon-group">
                <div className="ribbon-actions">
                  <button
                    disabled={!dataset}
                    className="ribbon-classification-target"
                    onClick={() => openDock("classification")}
                    title={t("打开点云分类面板")}
                    aria-label={t("目标类别：{0}（{1}）", {
                      0:
                        displayClasses.find((c) => c.id === category)?.name ||
                        category,
                      1: category,
                    })}
                  >
                    <span className="ribbon-target-caption">
                      <Tags size={14} />
                      {t("目标类别")}
                    </span>
                    <span className="ribbon-target-value">
                      <i
                        style={{
                          background:
                            classes.find((c) => c.id === category)?.color ||
                            "#65d8cb",
                        }}
                      />
                      <span>
                        {displayClasses.find((c) => c.id === category)?.name ||
                          category}
                      </span>
                      <small>({category})</small>
                    </span>
                  </button>
                </div>
                <small className="group-caption">{t('点云分类')}</small>
              </div>
              <div className="ribbon-group processing-tools">
                <div className="ribbon-actions ribbon-stack">
                  <Button icon={Scan} disabled={!dataset} onClick={() => configureBuiltin('csf')}>{t('提取地面点（CSF）')}</Button>
                  <Button icon={Scan} disabled={!dataset} onClick={()=>{runtime.current?.cancelActiveBrush?.();openDock('denoise');}}>{t('点云去噪')}</Button>
                  <Button icon={ClipboardList} disabled={!dataset} onClick={()=>{runtime.current?.cancelActiveBrush?.();openDock('statistics');}}>{t('属性统计')}</Button>
                  <Button icon={Scan} disabled={!dataset} onClick={()=>{runtime.current?.cancelActiveBrush?.();openDock('raster');}}>{t('点云栅格化')}</Button>
                </div>
                <small className="group-caption">{t('点云处理')}</small>
              </div>
              <div className="ribbon-group">
                <div className="ribbon-actions ribbon-stack">
                  <Button
                    icon={Undo2}
                    disabled={!history.canUndo}
                    title={t("撤销：{0}", { 0: history.eventLabel("undo", t) })}
                    onClick={undoInteraction}
                  >
                    {t("撤销")}
                  </Button>
                  <Button
                    icon={Redo2}
                    disabled={!history.canRedo}
                    title={t("重做：{0}", { 0: history.eventLabel("redo", t) })}
                    onClick={redoInteraction}
                  >
                    {t("重做")}
                  </Button>
                </div>
                <small className="group-caption">{t('编辑历史')}</small>
              </div>
              {pointProjectActions}
            </>
          ) : PluginRibbon ? (
            <>
              <PluginRibbon />
              {pointProjectActions}
            </>
          ) : null}
        </section>
        <main>
          <aside className="left-panel">
            <div className="panel-title">
              <Layers3 size={15} />
              {t("工程浏览器")}
              <PanelLeft size={14} />
            </div>
            <ProjectDataTree
              points={pointDatasets}
              sources={renderSources}
              dataset={dataset}
              activeView={activeView}
              busy={busy || saving}
              t={t}
              format={format}
              onVisibility={entry=>setPointDatasets(prev=>prev.map(item=>item.id===entry.id?{...item,visible:item.visible===false}:item))}
              onReferenceGain={(entry,value)=>setPointDatasets(prev=>prev.map(item=>item.id===entry.id?{...item,referenceGain:value}:item))}
              onPoint={(entry) => {
                if (entry.id === dataset?.id) {
                  activateView("pointcloud");
                  return;
                }
                open(entry.projectPath, "project", false);
              }}
              onSource={(entry) => {
                const view = renderViews.find(
                  (item) => item.path === entry.path,
                );
                if (view) activateView(view.id);
                else open(entry.path, entry.type, false);
              }}
              onAdd={(type) => {
                setDataType(type);
                setInput("");
                setDialog("open");
              }}
              onSave={requestProjectSave}
            />
            {renderViewActive && (
              <div className="info-note">
                {t(
                  activeResource?.type === "tiles"
                    ? "3D Tiles 按需加载，源数据保持不变。"
                    : "3DGS 使用独立编辑工具栏；各视图的编辑历史独立保存。",
                )}
              </div>
            )}
          </aside>
          <section className="viewport-section">
            <ViewTabs
              entries={[
                {
                  id: "pointcloud",
                  type: "pointcloud",
                  name: dataset?.metadata.name || t("主视图"),
                },
                ...renderViews.map((v) => ({ ...v, closable: true })),
              ]}
              activeId={activeView}
              onActivate={activateView}
              onClose={closeRenderView}
              t={t}
            />
            <div
              className="scene-view-pane"
              id="view-pane-pointcloud"
              role="tabpanel"
              aria-labelledby="view-tab-pointcloud"
              hidden={renderViewActive}
            >
              {dataset ? (
                <ExtensionWorkspace
                  component={PointCloudWorkspace}
                  active={!renderViewActive}
                  dataset={dataset}
                  pointLayers={pointDatasets}
                  targetHidden={targetHidden}
                  onShowTarget={() => setPointDatasets(prev => prev.map(item => item.id === dataset.id ? {...item, visible:true} : item))}
                  rangeTool={rangeTool}
                  runtime={runtime}
                  tool={tool}
                  setTool={(nextTool) => {
                    if (nextTool.startsWith("measure-")) setTab("measure");
                    if (['region','section'].includes(nextTool)) {setTab("edit");setRangeTool(nextTool);}
                    if (["brush", "rectangle", "polygon"].includes(nextTool)) {
                      setTab((currentTab) =>
                        studioPlugins.some((plugin) => plugin.id === currentTab)
                          ? currentTab
                          : "edit",
                      );
                      setSelectionTool(nextTool);
                    }
                    setTool(nextTool);
                  }}
                  selection={selection}
                  excludedClasses={history.excludedClasses}
                  setSelection={setSelection}
                  invert={invert}
                  workspace={workspace}
                  setWorkspace={setWorkspace}
                  onStats={setStats}
                  onError={fail}
                  onMeasurementResults={() => openDock("measurements")}
                  onInspect={(reference) => { setPointInfo({ datasetId: dataset.id, reference }); openDock("point-properties"); }}
                  targetCategoryName={
                    displayClasses.find((c) => c.id === category)?.name ||
                    String(category)
                  }
                  onApplyClassification={() => apply("classify")}
                  onClassificationPanel={() => openDock("classification")}
                  mode={mode}
                  displayClasses={displayClasses}
                  edl={edl}
                  pointSize={pointSize}
                  budget={budget}
                  operations={activeOperations}
                  category={category}
                  classColor={
                    classes.find((c) => c.id === category)?.color || "#65d8cb"
                  }
                  onBrushStart={() => setMode("classification")}
                  t={t}
                />
              ) : (
                <div className="viewport" data-testid="viewport">
                  <div className="welcome">
                    <div className="welcome-icon">
                      <img src="/logo.png" width="64" height="64" alt="" />
                    </div>
                    <small>SCENELOOM STUDIO</small>
                    <h1>{t("让空间数据，成为可探索的世界")}</h1>
                    <p>
                      {desktop ? t('将工程、数据文件或文件夹拖到窗口即可打开') : t("打开点云、3DGS、3D Tiles 或项目文件")}
                      <br />
                      {t("在同一项目中管理多份数据，按数据类型浏览与编辑。")}
                    </p>
                    <Button
                      icon={FolderOpen}
                      className="primary"
                      onClick={() => setDialog("open")}
                    >
                      {t("打开数据…")}
                    </Button>
                    <div className="start-project-actions">
                      <button
                        disabled={busy}
                        onClick={() => chooseOpen("project")}
                      >
                        {t("打开项目")}
                      </button>
                      <button disabled={busy} onClick={newProject}>
                        {t("新建项目")}
                      </button>
                      {!!recent.workspace?.resources?.length && (
                        <button disabled={busy} onClick={resumeWorkspace}>
                          {t("继续上次工作")}
                        </button>
                      )}
                    </div>
                    <RecentWork
                      recent={recent}
                      t={t}
                      busy={busy}
                      onChange={(v) => changeRecent(v).catch(fail)}
                      onOpen={(path, type) =>
                        path ? open(path, type) : chooseOpen(type)
                      }
                    />
                    <span>{t("本地处理 · 源数据保持不变")}</span>
                  </div>
                </div>
              )}
            </div>
            {renderViews.map((view) => (
              <div
                className="scene-view-pane"
                id={`view-pane-${view.id}`}
                key={view.id}
                role="tabpanel"
                aria-labelledby={`view-tab-${view.id}`}
                hidden={activeView !== view.id}
              >
                {visitedViews.includes(view.id) && (
                  <RenderResourceView
                    locale={locale}
                    resource={view}
                    active={activeView === view.id}
                    t={t}
                    onState={(data) =>
                      setRenderStats((prev) => ({ ...prev, [view.id]: data }))
                    }
                  />
                )}
              </div>
            ))}
            <LogPanel
              open={logOpen}
              onClose={() => setLogOpen(false)}
              t={t}
              locale={locale}
            />
          </section>
          <aside className="right-panel">
            <DockTabs
              entries={dockEntries}
              active={dockTab}
              t={t}
              onSelect={(id) => dispatchDock({ type: "select", id })}
              onClose={closeDock}
            />
            <div
              className="dock-pane"
              id="pane-render"
              role="tabpanel"
              aria-labelledby="dock-render"
              hidden={dockTab !== "render"}
            >
              <div className="panel-title">
                <SlidersHorizontal size={15} />
                {t("渲染设置")}
              </div>
              <RenderPanel
                style={renderStyle}
                metadata={renderMetadata}
                classes={displayClasses}
                onChange={updateRenderStyle}
                t={t}
              />
            </div>
            <div
              className="dock-pane"
              id="pane-properties"
              role="tabpanel"
              aria-labelledby="dock-properties"
              hidden={dockTab !== "properties"}
            >
              <div className="panel-title">
                <SlidersHorizontal size={15} />
                {t("属性")}
              </div>
              {renderViewActive && activeResource && (
                <>
                  <div className="property-heading">
                    {t(
                      activeResource.type === "tiles"
                        ? "3D Tiles 数据"
                        : "3DGS 数据",
                    )}
                  </div>
                  <dl>
                    <dt>{t("文件名")}</dt>
                    <dd className="project-path">{activeResource.name}</dd>
                    <dt>
                      {activeResource.type === "tiles"
                        ? t("已加载瓦片")
                        : "Gaussians"}
                    </dt>
                    <dd>
                      {format(
                        activeResource.type === "tiles"
                          ? renderStats[activeView]?.loaded || 0
                          : (renderStats[activeView]?.count ??
                              activeResource.count),
                      )}
                    </dd>
                    <dt>{t("文件大小")}</dt>
                    <dd>{(activeResource.bytes / 1048576).toFixed(1)} MB</dd>
                    <dt>{t("格式")}</dt>
                    <dd>{activeResource.encoding}</dd>
                    <dt>{t("源文件")}</dt>
                    <dd className="project-path" title={activeResource.path}>
                      {activeResource.path}
                    </dd>
                  </dl>
                  <div className="info-note">
                    {t(
                      activeResource.type === "tiles"
                        ? "相机自动保存在本机，源数据保持不变。"
                        : "显示设置和相机自动保存在本机，源 PLY 保持不变。",
                    )}
                  </div>
                </>
              )}
              <div hidden={renderViewActive}>
                <div className="property-heading">{t("数据概览")}</div>
                <dl>
                  <dt>{t("源点数")}</dt>
                  <dd>{dataset ? format(dataset.metadata.points) : "—"}</dd>
                  <dt>{t("当前显示")}</dt>
                  <dd data-testid="visible-points">{format(stats.visible)}</dd>
                  <dt>{t("可见节点")}</dt>
                  <dd>{stats.nodes || 0}</dd>
                  <dt>{t("待加载任务")}</dt>
                  <dd data-testid="loading-nodes">{stats.loading || 0}</dd>
                  <dt>{t("已应用操作")}</dt>
                  <dd data-testid="operation-count">{cursor}</dd>
                  <dt>{t("工程状态")}</dt>
                  <dd data-testid="save-state">
                    {dataset
                      ? saving
                        ? t("保存中")
                        : dirty || projectDirty || inactiveDirty.current.size > 0
                          ? t("尚未保存")
                          : t("已保存")
                      : "—"}
                  </dd>
                  {dataset?.projectPath && (
                    <>
                      <dt>{t("工程文件")}</dt>
                      <dd className="project-path" title={dataset.projectPath}>
                        {dataset.projectPath}
                      </dd>
                    </>
                  )}
                </dl>
                <div className="info-note">
                  {t(
                    "选择区域后赋予类别或删除。可通过撤销和重做调整编辑结果。",
                  )}
                </div>
              </div>
            </div>
            <div className="dock-pane" id="pane-point-properties" role="tabpanel" aria-labelledby="dock-point-properties" hidden={dockTab !== "point-properties" || pointLayout.floating}>
              <PointPropertiesPanel
                picked={pointInfo?.datasetId === dataset?.id ? pointInfo : null}
                dataset={dataset} runtime={runtime} operations={operations} cursor={cursor}
                classes={displayClasses} t={t}
                visible={!!dataset && !renderViewActive && !!pointLayout.visible && (pointLayout.floating || (rightOpen && dockTab === "point-properties"))}
                layout={pointLayout} onLayout={setPointLayout} onClose={() => closeDock("point-properties")}
              />
            </div>
            <div
              className="dock-pane history-dock-pane"
              id="pane-history"
              role="tabpanel"
              aria-labelledby="dock-history"
              hidden={dockTab !== "history" || historyLayout.floating}
            >
              <HistoryPanel
                history={history}
                saved={saved}
                datasetId={dataset?.id}
                t={t}
                visible={
                  !!dataset &&
                  !renderViewActive &&
                  !!historyLayout.visible &&
                  (historyLayout.floating ||
                    (rightOpen && dockTab === "history"))
                }
                layout={historyLayout}
                onLayout={setHistoryLayout}
                onClose={() => closeDock("history")}
                onJump={(position) => {
                  runtime.current?.cancelActiveBrush?.();
                  runtime.current?.cancelSelectionGesture?.();
                  history.jump(position);
                }}
              />
            </div>
            <div
              className="dock-pane"
              id="pane-classification"
              role="tabpanel"
              aria-labelledby="dock-classification"
              hidden={classFloating || dockTab !== "classification"}
            >
              <ClassificationPanel
                key={dataset?.id}
                onColor={(id,color)=>{
                  if(classes.find(c=>c.id===id)?.color.toLowerCase()===color)return;
                  const builtin=labelSet.id===LAS_LABEL_SET_ID;
                  setLabelSet({...labelSet,
                    ...(builtin?{id:crypto.randomUUID(),name:labelSet.name+' · '+t('副本'),version:1}:{version:labelSet.version+1}),
                    classes:classes.map(c=>c.id===id?{...c,color}:c),
                  });
                }}
                hiddenClasses={renderStyle.hiddenClasses}
                onHiddenClasses={hiddenClasses => patchRenderStyle({hiddenClasses})}
                floating={classFloating}
                visible={
                  !!dataset &&
                  !renderViewActive &&
                  dock.open.includes("classification")
                }
                onFloat={(value) => {
                  setClassFloating(value);
                  if (!value) openDock("classification");
                }}
                onClose={() => closeDock("classification")}
                labelSet={labelSet}
                classes={displayClasses}
                category={category}
                onCategory={(value) => {
                  runtime.current?.cancelActiveBrush?.();
                  setCategory(value);
                }}
                query={classQuery}
                onQuery={setClassQuery}
                onLabels={() => {
                  runtime.current?.cancelActiveBrush?.();
                  setDialog("labels");
                }}
                t={t}
              />
            </div>
            <div
              className="dock-pane"
              id="pane-tools"
              role="tabpanel"
              aria-labelledby="dock-tools"
              hidden={dockTab !== "tools"}
            >
              <Toolbox tools={tools} t={t} onRun={runRegisteredTool} />
            </div>
            <div
              className="dock-pane"
              id="pane-tasks"
              role="tabpanel"
              aria-labelledby="dock-tasks"
              hidden={dockTab !== "tasks"}
            >
              <TaskPanel
                tasks={taskManager.tasks}
                t={t}
                onCancel={(id) => taskManager.cancel(id).catch(fail)}
                onRefresh={() => taskManager.refresh().catch(fail)}
              />
            </div>
            <div
              className="dock-pane"
              id="pane-measurements"
              role="tabpanel"
              aria-labelledby="dock-measurements"
              hidden={dockTab !== "measurements" || renderViewActive}
            >
              <MeasurementsPanel
                workspace={workspace}
                setWorkspace={setWorkspace}
                dataset={dataset}
                t={t}
              />
            </div>
            {studioPlugins.map((plugin) => {
              const Panel = plugin.Panel;
              return (
                <div
                  key={plugin.id}
                  className="dock-pane"
                  id={"pane-" + plugin.id}
                  role="tabpanel"
                  aria-labelledby={"dock-" + plugin.id}
                  hidden={dockTab !== plugin.id}
                >
                  <Panel />
                </div>
              );
            })}
            <div className="dock-pane" id="pane-denoise" role="tabpanel" aria-labelledby="dock-denoise" hidden={dockTab!=='denoise'||renderViewActive}><DenoisePanel c={denoise} dataset={dataset} classes={classes} selection={selection} t={t}/></div>
            <div className="dock-pane" id="pane-statistics" role="tabpanel" aria-labelledby="dock-statistics" hidden={dockTab!=='statistics'||renderViewActive}><StatisticsPanel c={pointStatistics} dataset={dataset} stats={stats} t={t}/></div>
            <div className="dock-pane" id="pane-raster" role="tabpanel" aria-labelledby="dock-raster" hidden={dockTab!=='raster'||renderViewActive}><RasterPanel c={pointRaster} dataset={dataset} classes={classes} t={t}/></div>
            <div className="dock-pane" id="pane-csf" role="tabpanel" aria-labelledby="dock-csf" hidden={dockTab !== 'csf' || renderViewActive}>
              <CsfPanel c={csf} dataset={dataset} labelSet={labelSet} region={workspace.region} onLabels={() => setDialog('labels')} t={t} />
            </div>
          </aside>
        </main>
        <footer>
          <span>
            <i className="status-dot" />
            {t(notice || "就绪")}
          </span>
          <span>
            {renderViewActive && activeResource
              ? activeResource.type === "tiles"
                ? `3D Tiles · ${renderStats[activeView]?.loaded || 0}`
                : `3DGS · ${format(renderStats[activeView]?.count || activeResource.count)} Gaussians`
              : dataset
                ? (selection && !targetHidden ? t('预览选中 {0} 点', {0: stats.settled ? format(stats.selected || 0) : '…'}) + ' · ' : '') + t("可见 {0} / {1} 点", {
                    0: format(stats.visible),
                    1: format(stats.source),
                  })
                : t("Web 工作台 · 开发预览")}
          </span>
          <button
            className="task-toggle"
            aria-expanded={rightOpen && dockTab === "tasks"}
            onClick={() => toggleDock("tasks")}
          >
            <ClipboardList size={13} />
            {t("任务")}
            {taskManager.running > 0 && <span>{taskManager.running}</span>}
          </button>
          <button
            className="log-toggle"
            aria-expanded={logOpen}
            title="Ctrl+J"
            onClick={() => setLogOpen(!logOpen)}
          >
            <FileText size={13} />
            {t("日志")}
          </button>
        </footer>
        {error && (
          <div role="alert" className="error">
            {t(error)}
            <button aria-label={t("关闭错误")} onClick={() => setError("")}>
              <X size={16} />
            </button>
          </div>
        )}
        {closingGaussian && (
          <div className="modal-backdrop">
            <section
              className="modal"
              role="dialog"
              aria-modal="true"
              ref={gaussianRef} tabIndex={-1}
              aria-label={t("关闭 GS 视图")}
            >
              <h2>{t("关闭 GS 视图")}</h2>
              <p>{t("此视图有未保存的编辑。可取消关闭，然后保存 GS 工程。")}</p>
              <div className="modal-actions">
                <button onClick={() => setClosingGaussian(null)}>
                  {t("取消")}
                </button>
                <button onClick={() => closeRenderView(closingGaussian, true)}>
                  {t("放弃编辑并关闭")}
                </button>
              </div>
            </section>
          </div>
        )}
        {closingApp && (
          <CloseProjectDialog
            t={t}
            destination={closeDestination}
            setDestination={setCloseDestination}
            needsDestination={!projectFile && currentReferences.length > 1}
            pendingSelection={!!selection}
            gaussianDirty={Object.values(renderStats).some((s) => s.dirty)}
            busy={closeSaving}
            onSave={saveAndClose}
            onDiscard={discardAndClose}
            onCancel={() => setClosingApp(false)}
            onError={fail}
          />
        )}
        {dialog && (
          <div className="modal-backdrop">
            <section
              role="dialog"
              aria-modal="true"
              ref={dialogRef} tabIndex={-1} aria-labelledby="main-dialog-title"
              className={
                "modal " + (dialog === "labels" ? "label-set-modal" : "")
              }
            >
              <div className="modal-title">
                <h2 id="main-dialog-title">
                  {
                    {
                      open: t("打开空间数据"),
                      saveProject: t("保存多数据项目"),
                      exportPointCloud: t("导出编辑点云"),
                      builtinInput: t('选择工具输入'),
                      convert: t("转换并打开"),
                      settings: t("设置"),
                      category: t("新增点云类别"),
                      labels: t("分类标签集管理"),
                      tool: selectedTool
                        ? t(selectedTool.title)
                        : t("运行工具"),
                      package: t("打包工程"),
                    }[dialog]
                  }
                </h2>
                <button
                  disabled={busy}
                  aria-label={t("关闭对话框")}
                  onClick={() => setDialog(null)}
                >
                  <X size={19} />
                </button>
              </div>
              {dialog === "exportPointCloud" && dataset && (
                <ExportPointCloudDialog
                  busy={busy} setBusy={setBusy}
                  key={dataset.id}
                  dataset={dataset}
                  snapshot={snapshot}
                  selection={selection}
                  excludedClasses={history.excludedClasses}
                  invert={invert}
                  t={t}
                  onError={fail}
                  onStarted={(job) => {
                    taskManager.track(job);
                    openDock("tasks");
                    setDialog(null);
                  }}
                />
              )}
              {dialog === 'builtinInput' && <BuiltinInputDialog dataset={dataset} t={t} onError={fail} onCurrent={() => configureBuiltin(builtinInput)} onOpened={async ds => {
                if (exitDirty.current && !window.confirm(t('当前编辑将暂存为恢复记录，是否切换项目？'))) return;
                await preservePointSession();
                accept(ds); setDialog(null); setToolRequest({ action: builtinInput, id: crypto.randomUUID(), afterOpen: true });
              }} />}
              {dialog === "labels" && (
                <LabelSetDialog
                  current={labelSet}
                  observedIds={observedIds}
                  t={t}
                  onApply={(value) => {
                    runtime.current?.cancelActiveBrush?.();
                    setLabelSet(value);
                    if (
                      !value.classes.some(
                        (c) => c.id === category && !c.reserved,
                      )
                    )
                      setCategory(
                        value.classes.find((c) => !c.reserved)?.id ?? 0,
                      );
                    setClassQuery("");
                    setDialog(null);
                    setNotice("项目标签集已更新，点云 ID 保留");
                  }}
                />
              )}
              {dialog === "package" && (
                <PackageDialog
                  job={packageJob}
                  setJob={setPackageJob}
                  currentProject={dataset?.projectPath}
                  t={t}
                  onError={fail}
                  onPrepare={async (selected) => {
                    if (dataset && selected.includes(dataset.projectPath)) {
                      clearTimeout(timer.current);
                      await enqueue(dataset.id, 'session', snapshot());
                    }
                  }}
                />
              )}
              {dialog === "tool" && selectedTool && (
                <ToolDialog
                  tool={selectedTool}
                  t={t}
                  busy={busy}
                  setBusy={setBusy}
                  onError={fail}
                  onStarted={(result) => {
                    taskManager.track(result);
                    setDialog(null);
                    openDock("tasks");
                  }}
                />
              )}
              {dialog === "open" && (
                <OpenDataForm
                  type={dataType}
                  setType={setDataType}
                  input={input}
                  setInput={setInput}
                  busy={busy}
                  onOpen={() => open()}
                  onCancel={() => setDialog(null)}
                  onError={fail}
                  t={t}
                />
              )}
              {dialog === "saveProject" && (
                <>
                  <p>
                    {t(
                      "保存图层引用和显隐，并将各点云编辑、待应用选区和历史保存到对应工程。另存项目仍共享点云工程。",
                    )}
                  </p>
                  <label>
                    {t("项目文件路径")}
                    <input
                      autoFocus
                      aria-label={t("项目文件路径")}
                      placeholder="workspace.sceneloom.json"
                      value={projectDestination}
                      onChange={(event) =>
                        setProjectDestination(event.target.value)
                      }
                    />
                  </label>
                  {desktop && (
                    <button
                      disabled={busy}
                      onClick={async () => {
                        try {
                          const destination = await pickProjectDestination();
                          if (destination) setProjectDestination(destination);
                        } catch (error) {
                          fail(error);
                        }
                      }}
                    >
                      {t("选择保存位置")}
                    </button>
                  )}
                  <small>
                    {t(
                      "项目保存数据引用；源数据和各数据集的编辑工程需一同保留。",
                    )}
                  </small>
                  <div className="modal-actions">
                    <button disabled={busy} onClick={() => setDialog(null)}>
                      {t("取消")}
                    </button>
                    <button
                      className="primary"
                      disabled={busy || !projectDestination.trim()}
                      onClick={() => saveDataProject()}
                    >
                      {t("保存")}
                    </button>
                  </div>
                </>
              )}
              {dialog === "convert" && (
                <>
                  <p>
                    {t("此文件需要转换为 Potree 八叉树，才能按需加载与编辑。")}
                  </p>
                  <dl className="conversion-details">
                    <dt>{t("源文件")}</dt>
                    <dd>{conversion.source}</dd>
                    <dt>{t("文件大小")}</dt>
                    <dd>{(conversion.bytes / 1024 ** 3).toFixed(2)} GB</dd>
                    <dt>{t("转换数据位置")}</dt>
                    <dd>{conversion.output}</dd>
                  </dl>
                  <p className="info-note">
                    {t(
                      "无需再次选择位置。转换数据和临时分块会额外占用磁盘空间，原文件保留。",
                    )}
                  </p>
                  <div className="modal-actions">
                    <button onClick={() => {setSettingsTab('storage');setDialog("settings");}}>
                      {t("存储设置")}
                    </button>
                    <button onClick={() => setDialog(null)}>{t("取消")}</button>
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={startConversion}
                    >
                      {t("转换并打开")}
                    </button>
                  </div>
                </>
              )}
              {dialog === "settings" && (
                <>
                  <div className="settings-tabs" role="tablist" aria-label={t('设置分类')}>
                    {[['storage','存储设置'],['shortcuts','快捷键']].map(([id,label])=><button key={id} type="button" role="tab" id={'settings-tab-'+id} aria-selected={settingsTab===id} aria-controls={'settings-panel-'+id} tabIndex={settingsTab===id?0:-1} onClick={()=>setSettingsTab(id)} onKeyDown={e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?'storage':e.key==='End'?'shortcuts':id==='storage'?'shortcuts':'storage';setSettingsTab(next);document.getElementById('settings-tab-'+next)?.focus();}}}>{t(label)}</button>)}
                  </div>
                  {settingsTab==='shortcuts'?<div role="tabpanel" id="settings-panel-shortcuts" aria-labelledby="settings-tab-shortcuts"><ShortcutHelp t={t}/></div>:<div role="tabpanel" id="settings-panel-storage" aria-labelledby="settings-tab-storage">
                  <label>
                    {t("转换结果存储")}
                    <select
                      aria-label={t("转换结果存储")}
                      value={settings.storageMode}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          storageMode: e.target.value,
                        })
                      }
                    >
                      <option value="adjacent">
                        {t("源文件旁的 .sceneloom 目录")}
                      </option>
                      <option value="custom">{t("统一数据目录")}</option>
                    </select>
                  </label>
                  {settings.storageMode === "custom" && (
                    <label>
                      {t("统一数据目录")}
                      <input
                        aria-label={t("统一数据目录")}
                        value={settings.dataDirectory}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            dataDirectory: e.target.value,
                          })
                        }
                      />
                    </label>
                  )}
                  <p>{t("修改仅影响新的转换，已有资产仍按原关联位置加载。")}</p>
                  <div className="modal-actions">
                    <button
                      className="primary"
                      onClick={() =>
                        api("/settings", settings)
                          .then(() => {
                            setDialog(null);
                            setNotice("存储设置已保存");
                          })
                          .catch(fail)
                      }
                    >
                      {t("保存设置")}
                    </button>
                  </div>
                  </div>}
                </>
              )}
            </section>
          </div>
        )}
      </div>
    </StudioPlugins>
  );
}
createRoot(document.getElementById("root")).render(<AppShell><App /></AppShell>);
