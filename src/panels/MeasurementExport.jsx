import React, { useId, useState } from 'react';
import { exportMeasurements, geoJSONAvailable, sourceMeasurementCrs } from '../../shared/measurement-export.mjs';

export function MeasurementExport({ items, selected, setSelected, workspace, setWorkspace, dataset, context, unit, t }) {
  const [format, setFormat] = useState('json');
  const [scope, setScope] = useState('all');
  const [error, setError] = useState('');
  const examplesId = useId();
  const crs = workspace.measurementCrs ?? sourceMeasurementCrs(dataset?.metadata);
  const supported = geoJSONAvailable(crs);
  const count = items.filter(m => selected.includes(m.id)).length;
  function download() {
    try {
      setError('');
      const output = exportMeasurements({
        measurements: scope === 'all' ? items : items.filter(m => selected.includes(m.id)),
        unit, crs, format,
        context: context || { type: 'pointcloud', name: dataset?.name || dataset?.metadata?.name, revision: dataset?.revision, origin: dataset?.metadata?.offset },
      });
      const url = URL.createObjectURL(new Blob([output.content], { type: output.mime }));
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = output.filename;
      document.body.append(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) { setError(e.message); }
  }
  return <fieldset className="measurement-export">
    <legend>{t('导出测量结果')}</legend>
    <label>{t('源坐标参考')}
      <input aria-label={t('源坐标参考')} list={examplesId} value={crs} maxLength={8192}
        placeholder="EPSG:3857 / EPSG:4978 / +proj=..."
        onChange={e => setWorkspace(prev => ({ ...prev, measurementCrs: e.target.value }))} />
    </label>
    <datalist id={examplesId}>
      {['EPSG:4326', 'EPSG:3857', 'EPSG:4978'].map(value => <option key={value} value={value} />)}
    </datalist>
    <p>{t('填写源坐标的 CRS，非测量局部坐标；未知时留空。支持已定义 EPSG、PROJ 或 WKT。')}</p>
    <label>{t('导出格式')}
      <select aria-label={t('测量导出格式')} value={format} onChange={e => setFormat(e.target.value)}>
        <option value="json">SceneLoom JSON</option>
        <option value="csv">{t('CSV 结果表（含 WKT）')}</option>
        <option value="vertices">{t('CSV 顶点表')}</option>
        <option value="geojson" disabled={!supported}>GeoJSON (WGS84)</option>
      </select>
    </label>
    {!supported && <small>{t('GeoJSON 需要可转换的源坐标系；JSON 和 CSV 可保留未知或局部坐标。')}</small>}
    <label>{t('导出范围')}
      <select aria-label={t('测量导出范围')} value={scope} onChange={e => setScope(e.target.value)}>
        <option value="all">{t('全部结果')} ({items.length})</option>
        <option value="selected">{t('选中结果')} ({count})</option>
      </select>
    </label>
    <div className="measurement-export-actions">
      <button type="button" disabled={!items.length} onClick={() => setSelected(items.map(m => m.id))}>{t('全选导出项')}</button>
      <button type="button" disabled={!count} onClick={() => setSelected([])}>{t('清空导出选择')}</button>
      <button type="button" disabled={!items.length || (scope === 'selected' && !count) || context?.ready === false || (format === 'geojson' && !supported)} onClick={download}>{t('导出测量结果')}</button>
    </div>
    <small>{t('导出选择独立于显示状态；单位仅作标注，导出保留完整数值精度。')}</small>
    {format === 'geojson' && <p>{t('GeoJSON 转为 WGS84；非地心源坐标的 Z 保存在属性中，不假定为椭球高。')}</p>}
    {error && <p role="alert">{t(error)}</p>}
  </fieldset>;
}
