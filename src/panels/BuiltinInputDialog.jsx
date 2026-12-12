import React, { useState } from 'react';
import { api } from '../api.js';
export function BuiltinInputDialog({ dataset, t, onCurrent, onOpened, onError }) {
  const [path, setPath] = useState(''), [mode, setMode] = useState('saved'), [busy, setBusy] = useState(false);
  async function open() {
    setBusy(true);
    try {
      const result = await api('/open', { path: path.trim(), type: 'pointcloud' });
      if (!result.dataset) throw new Error('请选择已转换的 Potree 点云或点云工程');
      const ds = result.dataset, saved = ds.savedSession;
      // External input is explicit: never take its autosaved recovery state.
      const session = mode === 'saved' ? saved : { ...saved, operations: [], cursor: 0, interaction: undefined, workspace: {} };
      if (!session) throw new Error('工程没有已保存状态');
      await onOpened({ ...ds, session, recovered: false });
    } catch (e) { onError(e); }
    finally { setBusy(false); }
  }
  return <div className="pointcloud-export-dialog">
    <p>{t('选择工具输入')}</p>
    <button disabled={busy || !dataset} onClick={onCurrent}>{t('使用当前点云（包含未保存的有效编辑）')}</button>
    <label>{t('Potree 或点云工程路径')}<input aria-label={t('Potree 或点云工程路径')} value={path} disabled={busy} onChange={e => setPath(e.target.value)} /></label>
    <label>{t('外部工程输入状态')}<select aria-label={t('外部工程输入状态')} value={mode} disabled={busy} onChange={e => setMode(e.target.value)}><option value="saved">{t('已保存状态')}</option><option value="raw">{t('原始点云')}</option></select></label>
    <p className="toolbox-hint">{t('外部输入将在编辑器中打开；不使用自动恢复记录。LAS / LAZ 请先进行 Potree 转换。')}</p>
    <button disabled={busy || !path.trim()} onClick={open}>{t('打开并配置工具')}</button>
  </div>;
}
