import React, { useState } from 'react';
import {activePointScope} from '../../shared/point-scope.mjs';
import { desktop } from '../desktop.js';
import { api } from '../api.js';
import {batchParameters} from '../../shared/batch-export.mjs';
import {thinningParameters} from '../../shared/point-thinning.mjs';

export function ExportPointCloudDialog({ dataset, snapshot, selection:pending, excludedClasses:excluded, invert:inverted, onStarted, onError, t, busy, setBusy }) {
  const [file, setFile] = useState('');
  const [initial]=useState(()=>({...snapshot(),selection:pending,excludedClasses:excluded,invert:inverted}));
  const {selection,excludedClasses,invert}=initial;
  const [range,setRange]=useState(initial.workspace?.section?'section':initial.workspace?.region?'region':'all');
  const [excludeHidden,setExcludeHidden]=useState(true);
  const [groupBy,setGroupBy]=useState('single'),[format,setFormat]=useState('laz'),[prefix,setPrefix]=useState('points');
  const [slices,setSlices]=useState({start:0,end:10,step:1,width:1});
  const [thinning,setThinning]=useState({version:1,method:'none',ratio:.5,seed:1,size:1,origin:[0,0,0],memoryMiB:128});
  const batch=groupBy!=='single';let plan=null;try{if(batch)plan=batchParameters({groupBy,format,prefix,...slices},initial.workspace?.section);}catch{}
  async function choose() {
    try {
      const { save } = await import('@tauri-apps/plugin-dialog');
      const destination = batch?await (await import('@tauri-apps/plugin-dialog')).open({directory:true}):await save({
        defaultPath: 'edited-pointcloud.laz',
        filters: [{ name: 'Point cloud / section CSV', extensions: ['las', 'laz', 'csv'] }],
      });
      if (typeof destination==='string') setFile(batch?destination.replace(/[\\/]$/,'')+'/point-export-'+Date.now():destination);
    } catch (error) { onError(error); }
  }
  const state=initial;
  const query=range==='all'?null:{version:1,...activePointScope(state.workspace),
    selection:range==='section'?{kind:'section',version:1,section:state.workspace.section}:range==='selection'?selection:null,
    invert:range==='selection'?invert:false,hiddenClasses:range==='selection'?excludedClasses||[]:excludeHidden?state.workspace.renderStyle?.hiddenClasses||[]:[]};
  if(groupBy==='sections'&&query)delete query.rangeSelection;
  const summary=[dataset.metadata.name,t({all:'全部有效点',selection:'当前选区',section:'当前剖面',region:'当前局部区域'}[range]),
    query?.invert&&t('反选'),!query?t('忽略显示过滤'):t('已排除 {0} 类',{0:query.hiddenClasses.length}),
    t({none:'不抽稀',random:'可复现比例抽稀',voxel:'全局体素抽稀'}[thinning.method])].filter(Boolean);
  async function start() {
    setBusy(true);
    try {
      const job = await api(`/datasets/${dataset.id}/${batch?'batch-export':'export'}`, {
        sourceRevision: dataset.revision, operations: state.operations, cursor: state.cursor, file: file.trim(),
        query,section:state.workspace?.section||null,thinning:thinningParameters(thinning),
        ...(batch?{directory:file.trim(),batch:batchParameters({groupBy,format,prefix,...slices},state.workspace?.section)}:{}),
      });
      onStarted(job);
    } catch (error) { onError(error); }
    finally { setBusy(false); }
  }
  return <div className="pointcloud-export-dialog">
    <div className="export-summary" role="status"><strong>{summary.join(' · ')}</strong><br/>{t('包含已应用但尚未保存的编辑，不含已撤销操作。')}
      {selection&&<div>{t(range==='selection'?'未应用选区仅限定导出范围，不会提交编辑。':'未应用选区不会限制此次导出。')}</div>}
    </div>
    <label>{t('输出分组')}<select aria-label={t('输出分组')} value={groupBy} disabled={busy} onChange={e=>{if ((e.target.value!=='single')!==batch) setFile('');setGroupBy(e.target.value);if(e.target.value==='sections'&&range==='section')setRange('all');}}><option value="single">{t('单文件')}</option><option value="classification">{t('按类别')}</option>{initial.workspace?.section&&<option value="sections">{t('批量剖面切片')}</option>}</select></label>
    <label>{t('导出范围')}<select aria-label={t('导出范围')} value={range} onChange={e=>setRange(e.target.value)}><option value="all">{t('当前数据视图选中的点云（全部有效点）')}</option>{initial.workspace?.region&&<option value="region">{t('当前局部区域')}</option>}{initial.workspace?.section&&groupBy!=='sections'&&<option value="section">{t('当前剖面')}</option>}{selection&&<option value="selection">{t('当前选区')}</option>}</select></label>
    {range!=='selection'&&range!=='all'&&<label><input type="checkbox" checked={excludeHidden} onChange={e=>setExcludeHidden(e.target.checked)}/>{t('排除隐藏类别')}</label>}
    {batch&&<><label>{t('输出格式')}<select aria-label={t('输出格式')} value={format} onChange={e=>setFormat(e.target.value)}><option value="las">LAS</option><option value="laz">LAZ</option><option value="csv">CSV</option></select></label><label>{t('文件名前缀')}<input aria-label={t('文件名前缀')} value={prefix} onChange={e=>setPrefix(e.target.value)}/></label></>}
    {groupBy==='sections'&&<><p>{t('位移、步长和带宽使用剖面参考平面的 s/t 单位。批次沿原始画线垂线移动，不限于当前切片。')}</p>{[['start','起始位移'],['end','结束位移'],['step','切片步长'],['width','切片带宽']].map(([key,label])=><label key={key}>{t(label)}<input aria-label={t(label)} type="number" value={slices[key]} step="0.1" onChange={e=>setSlices(old=>({...old,[key]:Number(e.target.value)}))}/></label>)}{plan&&<p>{t('预计 {0} 片；重叠：{1}',{0:plan.count,1:plan.overlap?t('是'):t('否')})}</p>}</>}
    <label>{t('导出抽稀')}<select aria-label={t('导出抽稀')} value={thinning.method} disabled={busy} onChange={e=>setThinning(old=>({...old,method:e.target.value}))}><option value="none">{t('不抽稀')}</option><option value="random">{t('可复现比例抽稀')}</option><option value="voxel">{t('全局体素抽稀')}</option></select></label>
    {thinning.method==='random'&&<>{[['ratio','保留比例（0–1）'],['seed','随机种子']].map(([key,label])=><label key={key}>{t(label)}<input aria-label={t(label)} type="number" step={key==='ratio'?.01:1} value={thinning[key]} onChange={e=>setThinning(old=>({...old,[key]:Number(e.target.value)}))}/></label>)}</>}
    {thinning.method==='voxel'&&<><label>{t('体素边长（源单位）')}<input aria-label={t('体素边长（源单位）')} type="number" step="0.1" value={thinning.size} onChange={e=>setThinning(old=>({...old,size:Number(e.target.value)}))}/></label>{['X','Y','Z'].map((axis,k)=><label key={axis}>{t('体素原点 {0}',{0:axis})}<input aria-label={t('体素原点 {0}',{0:axis})} type="number" value={thinning.origin[k]} onChange={e=>setThinning(old=>({...old,origin:old.origin.map((v,i)=>i===k?Number(e.target.value):v)}))}/></label>)}<label>{t('抽稀内存预算（MiB）')}<input aria-label={t('抽稀内存预算（MiB）')} type="number" min="64" max="1024" value={thinning.memoryMiB} onChange={e=>setThinning(old=>({...old,memoryMiB:Number(e.target.value)}))}/></label></>}
    {thinning.method!=='none'&&<p>{t('先回放编辑、过滤和分组，再在每个输出组内抽稀。比例为概率保留；体素跨全部源 LOD 归并，保留距中心最近的原始点，平局按源身份决选。')}</p>}
    <label>{t(batch?'新的批量输出目录':'输出 LAS / LAZ 路径')}<input aria-label={t(batch?'新的批量输出目录':'输出 LAS / LAZ 路径')} value={file} onChange={event => setFile(event.target.value)} disabled={busy} /></label>
    {desktop && <button disabled={busy} onClick={choose}>{t('选择输出文件')}</button>}
    <p className="toolbox-hint">{t('删除点不输出；使用 Potree 中现有属性重建文件，不能恢复原始 LAS 中已丢失的元数据。目标文件必须不存在。')}</p>
    {(batch ? format !== 'csv' : !/\.csv$/i.test(file.trim())) && <p>{t('LAS/LAZ 不写入坐标系信息。请保留源坐标系记录，并在使用导出文件时核对。')}</p>}
    <p className="toolbox-hint">{t('导出不受显示点预算影响；导出当前数据视图选中点云的全部有效点时忽略显示过滤，局部区域、剖面或选区导出使用冻结条件。CSV 保留源坐标与可用属性。')}</p>
    {initial.workspace?.section&&(batch?format==='csv':/\.csv$/i.test(file.trim()))&&<p className="toolbox-hint">{t('s/t 为绘制参考深度缩放的屏幕坐标，透视下不等于真实空间距离。')}</p>}
    {batch&&<p>{t('成果发布到新目录下的 results，包含 manifest.json；空切片跳过并记录。')}</p>}
    <button disabled={busy || !file.trim()||(batch&&!plan)} onClick={start}>{t(busy ? '正在启动任务…' : '开始导出')}</button>
  </div>;
}
