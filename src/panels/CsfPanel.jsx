import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { csfDefaults, csfParameters, groundTargets } from '../../shared/terrain.mjs';
import {activePointScope} from '../../shared/point-scope.mjs';

export function useCsf(host) {
  const [parameters, setParameters] = useState({ ...csfDefaults });
  const [target, setTarget] = useState('');
  const [nonGround, setNonGround] = useState('');
  const [filtered, setFiltered] = useState(false), [categories, setCategories] = useState([]);
  const [wholeCloud,setWholeCloud]=useState(false);
  const [job, setJob] = useState(null), [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const grounds = host.labelSet.classes.filter(c => !c.reserved && c.semantic === 'ground');
  const groundCategory = target === '' ? (grounds.length === 1 ? grounds[0].id : null) : Number(target);
  const input = { sourceRevision: host.dataset?.revision, operations: host.operations, ...activePointScope(host.workspace,wholeCloud),
    labelSet: host.labelSet, groundCategory, nonGroundCategory: nonGround === '' ? null : Number(nonGround), parameters, categories: filtered ? categories : null };
  const key = JSON.stringify([host.dataset?.id, {...input,operations:host.operationKey}]);
  const live = useRef(null), task = useRef(null), snapshot = useRef('');
  live.current = { host, key, input };
  let valid = !!host.dataset && !host.history.targetHidden;
  try { groundTargets(host.labelSet, groundCategory, input.nonGroundCategory); } catch { valid = false; }
  if (filtered && !categories.length) valid = false;
  try { csfParameters(parameters); } catch { valid = false; }
  useEffect(() => {
    setJob(null); setResult(null); setBusy(false); setError(''); setTarget(''); setNonGround(''); setFiltered(false); setCategories([]);
    return () => { const old = task.current; task.current = null; if (old?.route) api(old.route + '/cancel', {}).catch(() => {}); };
  }, [host.dataset?.id]);
  async function start() {
    if (!valid || busy || job?.status === 'running') return;
    host.runtime.current?.cancelActiveBrush?.(); host.setTool('navigate');
    const marker = { route: null };
    task.current = marker; snapshot.current = key; setBusy(true); setResult(null); setError('');
    try {
      const created = await api(`/datasets/${host.dataset.id}/csf`, input);
      marker.route = `/datasets/${host.dataset.id}/csf/${created.id}`;
      if (task.current !== marker) { await api(marker.route + '/cancel', {}); return; }
      setJob(created); setBusy(false);
      while (task.current === marker) {
        await new Promise(resolve => setTimeout(resolve, 250));
        if (task.current !== marker) return;
        const next = await api(marker.route);
        if (task.current !== marker) return;
        setJob(next);
        if (next.status !== 'running') {
          if (next.status === 'succeeded') { const detail = await api(marker.route + '/result'); if (task.current === marker) setResult(detail); }
          else if (next.error) setError(next.error);
          return;
        }
      }
    } catch (e) { if (task.current === marker) { setError(e.message); setJob(null); } }
    finally { if (task.current === marker) setBusy(false); }
  }
  async function cancel() {
    const old = task.current;
    if (!old?.route) return;
    try { const next = await api(old.route + '/cancel', {}); if (task.current === old) setJob(next); }
    catch (e) { if (task.current === old) setError(e.message); }
  }
  async function apply() {
    if (!result || busy || host.history.targetHidden || key !== snapshot.current) return;
    const old = task.current; setBusy(true); setError('');
    try {
      const { command } = await api(old.route + '/apply', live.current.input);
      if (task.current !== old) return;
      if (live.current.key !== snapshot.current) throw new Error('编辑或区域已改变，请重新计算');
      live.current.host.runtime.current?.cancelActiveBrush?.();
      live.current.host.history.commit(command);
      live.current.host.setMode('classification');
      setResult(null); setJob(null); task.current = null;
    } catch (e) { if (task.current === old) setError(e.message); }
    finally { if (task.current === old || !task.current) setBusy(false); }
  }
  return { parameters, setParameters, wholeCloud,setWholeCloud,section:host.workspace.section, target: groundCategory ?? '', setTarget, nonGround, setNonGround,
    filtered, setFiltered, categories, setCategories, job, result, busy, error, valid, stale: !!result && (key !== snapshot.current || host.history.targetHidden), start, cancel, apply };
}
function Preview({ data, t }) {
  const canvas = useRef(null);
  useEffect(() => {
    const c = canvas.current, ctx = c.getContext('2d'), points = data?.points || [];
    c.width = 420; c.height = 280; ctx.fillStyle = '#161e28'; ctx.fillRect(0, 0, 420, 280);
    if (!points.length) return;
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const xmin = Math.min(...xs), ymin = Math.min(...ys), scale = Math.min(410 / Math.max(.01, Math.max(...xs) - xmin), 270 / Math.max(.01, Math.max(...ys) - ymin));
    for (const p of points) { ctx.fillStyle = p[3] === 1 ? '#d2ad79' : '#54b589'; ctx.fillRect(5 + (p[0] - xmin) * scale, 275 - (p[1] - ymin) * scale, 2, 2); }
  }, [data]);
  return <canvas className="processing-preview" aria-label={t('CSF 分类预览')} ref={canvas} />;
}
export function CsfPanel({ c, dataset, labelSet, region, onLabels, t }) {
  const locked = c.busy || c.job?.status === 'running';
  const grounds = labelSet.classes.filter(v => !v.reserved && v.semantic === 'ground');
  return <section className="processing-panel csf-panel" aria-label={t('CSF 地面点提取')}>
    <h3>{t('CSF 地面点提取')}</h3>
    <p>{dataset?.metadata.name || t('请先打开点云数据')}</p>
    <p>{t(c.wholeCloud?'计算当前数据视图选中的点云（全部有效点）':c.section?'计算当前剖面':region ? '计算当前局部区域' : '计算当前数据视图选中的点云（全部有效点）')}</p>
    <label><input type="checkbox" checked={c.wholeCloud} disabled={locked} onChange={e=>c.setWholeCloud(e.target.checked)}/>{t('处理当前数据视图选中的点云（忽略局部区域和剖面范围）')}</label>
    <p>{labelSet.name} <button onClick={onLabels}>{t('管理分类标签集')}</button></p>
    <label>{t('地面目标类别')}<select aria-label={t('地面目标类别')} value={c.target} disabled={locked} onChange={e => c.setTarget(e.target.value)}>
      <option value="">{t('请选择地面类别')}</option>{grounds.map(v => <option key={v.id} value={v.id}>{v.id} · {v.name}</option>)}
    </select></label>
    {!grounds.length && <p className="toolbox-hint">{t('请在标签集管理中为目标类别设置地面语义。')}</p>}
    <label>{t('非地面处理')}<select aria-label={t('非地面处理')} value={c.nonGround} disabled={locked} onChange={e => c.setNonGround(e.target.value)}>
      <option value="">{t('保留原分类')}</option>{labelSet.classes.filter(v => !v.reserved && v.semantic !== 'ground').map(v => <option key={v.id} value={v.id}>{v.id} · {v.name}</option>)}
    </select></label>
    {c.nonGround === '' && <p className="toolbox-hint">{t('保留模式不会清除原有的错误地面分类。')}</p>}
    <label>{t('源坐标单位')}<select aria-label={t('源坐标单位')} value={c.parameters.metersPerUnit} disabled={locked} onChange={e => c.setParameters({ ...c.parameters, metersPerUnit: Number(e.target.value) })}><option value="1">{t('米（平面坐标）')}</option><option value="0.3048">{t('国际英尺（平面坐标）')}</option></select></label>
    <p className="toolbox-hint">{t('请确认源坐标为平面线性坐标；经纬度须先投影转换。距离参数单位为米。')}</p>
    <label>{t('地形类型')}<select aria-label={t('地形类型')} value={c.parameters.rigidness} disabled={locked} onChange={e => c.setParameters({ ...c.parameters, rigidness: Number(e.target.value) })}>
      <option value="1">{t('陡坡')}</option><option value="2">{t('起伏地形')}</option><option value="3">{t('平坦地形')}</option>
    </select></label>
    {[['resolution', '布料分辨率（m）', .05, 100], ['threshold', '分类阈值（m）', .01, 20]].map(([key, label, min, max]) => <label key={key}>{t(label)}<input aria-label={t(label)} type="number" min={min} max={max} step="0.05" disabled={locked} value={c.parameters[key]} onChange={e => c.setParameters({ ...c.parameters, [key]: Number(e.target.value) })} /></label>)}
    <label><input type="checkbox" checked={c.parameters.smoothSlope} disabled={locked} onChange={e => c.setParameters({ ...c.parameters, smoothSlope: e.target.checked })} />{t('坡面后处理')}</label>
    <label>{t('计算方式')}<select aria-label={t('计算方式')} value={c.parameters.processing} disabled={locked} onChange={e => c.setParameters({ ...c.parameters, processing: e.target.value })}><option value="auto">{t('自动（大范围分块）')}</option><option value="tiled">{t('始终分块')}</option></select></label>
    {[['tileSize', '分块边长（m）', 16, 4096], ['tileBuffer', '分块缓冲（m）', 0, 100]].map(([key, label, min, max]) => <label key={key}>{t(label)}<input aria-label={t(label)} type="number" min={min} max={max} step="1" disabled={locked} value={c.parameters[key]} onChange={e => c.setParameters({ ...c.parameters, [key]: Number(e.target.value) })} /></label>)}
    <label><input type="checkbox" checked={c.filtered} disabled={locked} onChange={e => c.setFiltered(e.target.checked)} />{t('仅处理指定类别')}</label>
    {c.filtered && <select multiple aria-label={t('输入类别')} value={c.categories.map(String)} disabled={locked} onChange={e => c.setCategories(Array.from(e.target.selectedOptions, v => Number(v.value)))}>{labelSet.classes.map(v => <option key={v.id} value={v.id}>{v.id} · {v.name}</option>)}</select>}
    <p className="toolbox-hint">{t('处理全部未删除的有效点；大范围自动分块，缓冲区参与计算，只回写核心区。需要临时磁盘空间。')}</p>
    <p className="toolbox-hint">{t('缓冲至少为 8 倍布料分辨率；密集块自动细分，单块默认最多 200 万点、100 万布料节点。分块结果可能与整体计算略有差异。')}</p>
    <button disabled={locked || !c.valid} onClick={c.start}>{t('计算地面分类')}</button>
    {c.job?.status === 'running' && <><p role="status">{c.job.progress?.tileTotal ? t('CSF 分块进度：{0} / {1}', { 0: c.job.progress.tileDone, 1: c.job.progress.tileTotal }) : t('正在读取并计算 CSF…')}</p><button onClick={c.cancel}>{t('取消')}</button></>}
    {c.error && <p role="alert">{t(c.error)}</p>}
    {c.result && <><p>{t('地面 {0} 点，非地面 {1} 点', { 0: c.result.summary.groundPoints, 1: c.result.summary.nonGroundPoints })}</p>{c.result.summary.processing === 'tiled' && <p>{t('已完成 {0} 个分块，实际缓冲 {1} m', { 0: c.result.summary.tileCount, 1: c.result.summary.tileBuffer })}</p>}<Preview data={c.result.preview} t={t} /><p>{t('棕色：地面；绿色：非地面。预览为抽样，应用覆盖全部计算点。')}</p>{c.stale && <p role="status">{t('编辑或区域已改变，请重新计算')}</p>}<button disabled={c.busy || c.stale} onClick={c.apply}>{t('应用地面分类')}</button></>}
  </section>;
}
