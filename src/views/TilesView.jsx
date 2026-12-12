import React, { useEffect, useRef, useState } from "react";
import { api, activity } from "../api.js";
import { useMeasurements } from '../editor/useMeasurements.jsx';
import { measurementTools } from '../editor/measurement-tools.jsx';
import { MeasurementsPanel } from '../panels/MeasurementsPanel.jsx';
import { minimumPoints } from '../../shared/measurements.mjs';

export function TilesView({ resource, active, t, onState }) {
  const host = useRef(),
    runtime = useRef(),
    current = useRef();
  const [selection, setSelection] = useState(null);
  const [tool, setTool] = useState('navigate');
  const [results, setResults] = useState(false);
  const [workspace, setWorkspace] = useState(() => ({
    measurements: resource.view?.measurements || [],
    measurementUnit: resource.view?.measurementUnit || 'raw',
    measurementCrs: resource.view?.measurementCrs || '',
  }));
  current.current = { active, onState, workspace };
  const [stats, setStats] = useState({}),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [wireframe, setWireframe] = useState(false);
  const [quality, setQuality] = useState(8);
  const unitInitialized = useRef(!!resource.view?.measurementUnit);
  const dataset = { id: resource.id, metadata: { offset: [0, 0, 0], unit: 'm' } };
  const measuring = useMeasurements({
    tool, runtime, dataset, workspace, setWorkspace, operations: [],
    onError: e => setError(e.message), onResults: () => setResults(true), t, active,
  });
  const gesture = useRef();
  useEffect(() => {
    let cancelled = false,
      engine;
    setError("");
    setStats({});
    import("./tiles-runtime.js")
      .then(({ TilesRuntime }) => {
        if (cancelled) return;
        engine = new TilesRuntime(host.current, resource, {
          onStats: (data) => {
            if (!cancelled) {
              setStats(data);
              current.current.onState?.(data);
            }
          },
          onError: (message) => {
            if (!cancelled) {
              setError(message);
              if (message)
                activity("3D Tiles load failed", "error", { message });
            }
          },
          onView: (view) =>
            api(`/tiles/${resource.id}/view-state`, view).catch((e) => {
              if (!cancelled) setError(e.message);
            }),
          onSelection: value => { if (!cancelled) setSelection(value); },
        });
        runtime.current = engine;
        engine.view = { ...engine.view, ...current.current.workspace };
        engine.setActive(current.current.active);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
      engine?.dispose();
      runtime.current = null;
    };
  }, [resource.id, attempt]);
  useEffect(() => {
    runtime.current?.setActive(active);
  }, [active]);
  useEffect(() => {
    runtime.current?.setWireframe(wireframe);
  }, [wireframe, stats.ready]);
  useEffect(() => {
    runtime.current?.setQuality(quality);
  }, [quality, stats.ready]);
  useEffect(() => {
    runtime.current?.setMeasurements(workspace);
  }, [workspace, stats.ready]);
  useEffect(() => {
    if (stats.ready && !unitInitialized.current) {
      unitInitialized.current = true;
      setWorkspace(value => ({ ...value, measurementUnit: stats.georeferenced ? 'm' : 'raw' }));
    }
  }, [stats.ready, stats.georeferenced]);
  useEffect(() => {
    if (runtime.current) runtime.current.controls.mouseButtons.LEFT = tool === 'navigate' ? 0 : null;
    gesture.current = null;
  }, [tool, stats.ready]);
  useEffect(() => { if (!active) setTool('navigate'); }, [active]);
  const ndc = event => {
    const rect = host.current.getBoundingClientRect();
    return [(event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2];
  };
  return (
    <div className="gaussian-workspace" data-testid="tiles-workspace" onKeyDown={event => {
      if (event.target.closest('input,select,textarea,button')) return;
      if (event.key === 'Escape') { measuring.cancel(); setTool('navigate'); }
      else if (event.key === 'Enter' && measuring.type) { event.preventDefault(); measuring.finish(); }
      else if (event.key === 'Backspace' && measuring.type) { event.preventDefault(); measuring.back(); }
    }}>
      <div className="workspace-tools gaussian-tools">
        <label>
          {t("LOD 精度")}
          <select
            aria-label={t("LOD 精度")}
            value={quality}
            onChange={(e) => setQuality(Number(e.target.value))}
          >
            {[2, 4, 8, 16, 32].map((value) => (
              <option key={value} value={value}>
                {value} px
              </option>
            ))}
          </select>
        </label>
        <button disabled={!stats.ready} onClick={() => runtime.current?.fit()}>
          {t("适应视图")}
        </button>
        <label>
          <input
            type="checkbox"
            checked={wireframe}
            onChange={(e) => setWireframe(e.target.checked)}
          />
          {t("线框")}
        </label>
        <label>
          {t('交互工具')}
          <select aria-label={t('3D Tiles 交互工具')} value={tool} disabled={!stats.ready} onChange={e => { setError(''); setTool(e.target.value); }}>
            <option value="navigate">{t('浏览')}</option>
            <option value="select">{t('网格拾取')}</option>
            {measurementTools.filter(([id]) => id !== 'volume').map(([id, label]) => <option key={id} value={`measure-${id}`}>{t(label)}</option>)}
          </select>
        </label>
        <button aria-pressed={results} onClick={() => setResults(value => !value)}>{t('测量结果')}</button>
        {measuring.type && <>
          <button disabled={measuring.points.length < minimumPoints[measuring.type]} onClick={() => measuring.finish()}>{t('完成测量')}</button>
          <button disabled={!measuring.points.length} onClick={measuring.back}>{t('移除末点')}</button>
          <button onClick={measuring.cancel}>{t('取消测量')}</button>
        </>}
        {selection && <>
          <button onClick={() => runtime.current?.focusSelection()}>{t('定位选中网格')}</button>
          <button onClick={() => runtime.current?.clearSelection()}>{t('清除网格选择')}</button>
        </>}
        <span className="gaussian-count">
          {resource.encoding} · {t("已加载瓦片")} {stats.loaded || 0} ·{" "}
          {t("可见瓦片")} {stats.visible || 0}
        </span>
      </div>
      <div className="tiles-content">
      <div className="tiles-viewport" ref={host} data-testid="tiles-viewport" tabIndex={0}
        onPointerDown={event => {
          host.current.focus({ preventScroll: true });
          if (event.button === 0 && event.target.tagName === 'CANVAS') gesture.current = [event.clientX, event.clientY, event.pointerId];
        }}
        onPointerCancel={() => { gesture.current = null; }}
        onPointerUp={event => {
          const start = gesture.current; gesture.current = null;
          if (!start || start[2] !== event.pointerId || event.button !== 0 || Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 5) return;
          if (tool === 'select') runtime.current?.select(ndc(event));
          else if (measuring.type) measuring.down(ndc(event), 'main', event);
        }}
        onPointerMove={event => { if (measuring.type) measuring.move(ndc(event), 'main'); }}>
        {measuring.overlay('main')}
        {!stats.ready && !error && (
          <div className="render-message" role="status">
            {t("正在加载 3D Tiles…")}
          </div>
        )}
        {error && (
          <div className="render-message" role="alert">
            <p>{t(error)}</p>
            <button onClick={() => setError('')}>{t('关闭')}</button>
            {!stats.ready && <button onClick={() => setAttempt((n) => n + 1)}>{t('重新加载')}</button>}
          </div>
        )}
      </div>
      {(results || selection) && <aside className="tiles-inspector">
        {selection && <section className="tiles-selection" aria-label={t('网格拾取')}>
          <strong>{t('选中网格')}: {selection.name}</strong>
          <p>{t('三角形数量')}: {selection.triangles.toLocaleString()}</p>
          <p>{t('源坐标')}: {selection.coordinates.map(n => Number(n.toFixed(3))).join(', ')}</p>
          <p>{t('局部坐标')}: {selection.local.map(n => Number(n.toFixed(3))).join(', ')}</p>
          <small>{t('选择粒度为当前加载的网格，不代表独立建筑或语义对象。')}</small>
        </section>}
        {results && <MeasurementsPanel workspace={workspace} setWorkspace={setWorkspace} dataset={dataset} t={t}
          exportContext={{ type: 'tiles', name: resource.name, origin: stats.origin, basis: stats.measurementBasis,
            ready: !!stats.origin && !!stats.measurementBasis, measurementAxes: stats.georeferenced ? 'local-east-north-up' : 'centered-source-xyz' }}
          note={t('测量随此瓦片视图保存；单位仅用于标注。拾取基于当前可见 LOD。')} />}
      </aside>}
      </div>
      <div className="gaussian-status">
        <span>{t(tool === 'navigate' ? '左键旋转 · 右键平移 · 滚轮缩放' : '左键拾取 · 右键平移 · 滚轮缩放 · Esc 浏览')}</span>
        {measuring.type && <span>{t('Enter 完成 · Backspace 移除末点')}</span>}
        <span>{t(stats.georeferenced ? '测量坐标：以瓦片中心为原点的局部东、北、天；高差沿局部天轴。' : '测量坐标：以瓦片中心为原点，Z 为高程轴。')}</span>
        <span>
          {stats.loadMs
            ? `${t("加载")} ${(stats.loadMs / 1000).toFixed(2)} s`
            : ""}
        </span>
      </div>
    </div>
  );
}
