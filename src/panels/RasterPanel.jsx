import React,{useEffect,useRef,useState} from 'react';
import {api} from '../api.js';
import {desktop} from '../desktop.js';
import {queryFields} from '../../shared/point-attributes.mjs';
import {activePointScope} from '../../shared/point-scope.mjs';
import {rasterParameters} from '../../shared/point-raster.mjs';

export function usePointRaster(host){
  const [scope,setScope]=useState('active'),[fieldIndex,setFieldIndex]=useState(2),[resolution,setResolution]=useState(1),[products,setProducts]=useState(['min','max','mean','count','density']),[memoryMiB,setMemoryMiB]=useState(128),[crs,setCrs]=useState(''),[categories,setCategories]=useState([]),[custom,setCustom]=useState(false),[bounds,setBounds]=useState([0,0,1,1]);
  const [job,setJob]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[capturedKey,setCapturedKey]=useState(''),[page,setPage]=useState(null),[tile,setTile]=useState(null),[directory,setDirectory]=useState('');
  const fields=host.dataset?queryFields(host.dataset.metadata):[],field=fields[fieldIndex]||fields[0];let plan=null;
  const parameters={field,resolution,products,memoryMiB,crs,...(custom?{bounds}:{} )};try{if(host.dataset)plan=rasterParameters(parameters,host.dataset.metadata);}catch{}
  const hiddenClasses=scope==='selection'?host.excludedClasses:host.workspace.renderStyle?.hiddenClasses;
  const input={sourceRevision:host.dataset?.revision,operations:host.operations,query:{version:1,...activePointScope(host.workspace,scope==='all'),selection:scope==='selection'?host.selection:null,invert:scope==='selection'?host.invert:false,hiddenClasses:scope==='all'?[]:hiddenClasses||[]},categories,parameters,sourceCrs:host.workspace.measurementCrs||host.dataset?.metadata?.crs||host.dataset?.metadata?.projection||''};
  const key=JSON.stringify({...input,operations:host.operationKey}),stale=!!job?.result&&key!==capturedKey,epoch=useRef(0),active=useRef(null),latest=useRef(null);latest.current={input,key};
  useEffect(()=>{setJob(null);setBusy(false);setPage(null);setTile(null);setError('');setCapturedKey('');const box=host.dataset?.metadata?.boundingBox;if(box)setBounds([box.min[0],box.min[1],box.max[0],box.max[1]]);return()=>{epoch.current++;if(active.current)api('/jobs/'+active.current+'/cancel',{}).catch(()=>{});};},[host.dataset?.id]);
  const calculate=async()=>{
    host.runtime.current?.commitActiveBrush?.();const token=++epoch.current,value=structuredClone(latest.current.input),startKey=latest.current.key,datasetId=host.dataset.id;setBusy(true);setError('');setPage(null);setTile(null);
    try{let result=await api(`/datasets/${datasetId}/raster`,value);active.current=result.id;
      if(token!==epoch.current){await api('/jobs/'+result.id+'/cancel',{});return;}setJob(result);
      while(['running','cancelling'].includes(result.status)){await new Promise(resolve=>setTimeout(resolve,200));if(token!==epoch.current)return;result=await api('/jobs/'+result.id);if(token!==epoch.current)return;setJob(result);}
      if(result.status==='failed')throw Error(result.error);if(result.status!=='succeeded')return;
      const tiles=await api(`/datasets/${datasetId}/raster/${result.id}/tiles?offset=0`);if(token!==epoch.current)return;
      setCapturedKey(startKey);setPage(tiles);setTile(tiles.rows[0]?.tile??null);
    }catch(e){if(token===epoch.current)setError(e.message);}finally{if(token===epoch.current)setBusy(false);}
  };
  const loadPage=async offset=>{const token=epoch.current;try{const value=await api(`/datasets/${host.dataset.id}/raster/${job.id}/tiles?offset=${offset}`);if(token===epoch.current){setPage(value);setTile(value.rows[0]?.tile??null);}}catch(e){if(token===epoch.current)setError(e.message);}};
  const choose=async()=>{try{const {open}=await import('@tauri-apps/plugin-dialog'),value=await open({directory:true});if(typeof value==='string')setDirectory(value.replace(/[\\/]$/,'')+'/raster-'+Date.now());}catch(e){setError(e.message);}};
  const publish=async()=>{try{const created=await api(`/datasets/${host.dataset.id}/raster/${job.id}/export`,{directory});host.onStarted?.(created);}catch(e){setError(e.message);}};
  return {scope,setScope,fields,fieldIndex,setFieldIndex,resolution,setResolution,products,setProducts,memoryMiB,setMemoryMiB,crs,setCrs,categories,setCategories,custom,setCustom,bounds,setBounds,plan,job,busy,error,stale,page,tile,setTile,calculate,loadPage,directory,setDirectory,choose,publish,
    valid:!!plan&&!!host.dataset&&(scope!=='selection'||!!host.selection),cancel:()=>active.current&&api('/jobs/'+active.current+'/cancel',{}).catch(e=>setError(e.message)),
    reportError:setError,base:job?.result?`/api/datasets/${host.dataset?.id}/raster/${job.id}`:null};
}
function RasterPreview({url,min,max,onError}){
  const ref=useRef(null),[error,setError]=useState('');useEffect(()=>{if(!url)return;setError('');const controller=new AbortController();(async()=>{try{const response=await fetch(url,{signal:controller.signal});if(!response.ok)throw Error('Raster preview unavailable');const bytes=await response.arrayBuffer();if(bytes.byteLength!==64*64*4)throw Error('Invalid raster preview');const view=new DataView(bytes),canvas=ref.current;if(!canvas)return;const ctx=canvas.getContext('2d'),image=ctx.createImageData(64,64);
    for(let i=0;i<4096;i++){const value=view.getFloat32(i*4,true),t=Math.max(0,Math.min(1,(value-min)/(max-min||1)));image.data.set(Number.isFinite(value)?[Math.round(30+220*t),Math.round(70+150*t),Math.round(200-150*t),255]:[0,0,0,0],i*4);}ctx.putImageData(image,0,0);
  }catch(e){if(e.name!=='AbortError'){setError(e.message);onError(e.message);}}})();return()=>controller.abort();},[url,min,max]);
  return <><canvas className="raster-preview" aria-label="Raster tile preview" ref={ref} width="64" height="64"/>{error&&<p role="alert">{error}</p>}</>;
}
const productLabels={min:'最低值',max:'最高值',mean:'均值',stddev:'总体标准差',count:'点数',density:'点密度'};
export function RasterPanel({c,dataset,classes,t}){
  return <section className="processing-panel raster-panel" aria-label={t('点云栅格化')}><h3>{t('点云栅格化')}</h3><strong>{t('当前数据视图选中的点云')} · {dataset?.name||dataset?.id||'—'}</strong>
    <label>{t('栅格范围')}<select aria-label={t('栅格范围')} disabled={c.busy} value={c.scope} onChange={e=>c.setScope(e.target.value)}><option value="active">{t('当前活动范围')}</option><option value="all">{t('当前数据视图选中的点云（全部有效点）')}</option><option value="selection">{t('当前选区')}</option></select></label>
    <label>{t('栅格字段')}<select aria-label={t('栅格字段')} disabled={c.busy} value={c.fieldIndex} onChange={e=>c.setFieldIndex(Number(e.target.value))}>{c.fields.map((field,i)=><option key={i} value={i}>{field.label} ({field.type})</option>)}</select></label>
    <label>{t('栅格分辨率（源单位）')}<input aria-label={t('栅格分辨率（源单位）')} type="number" step="0.1" value={c.resolution} disabled={c.busy} onChange={e=>c.setResolution(Number(e.target.value))}/></label>
    <fieldset disabled={c.busy}><legend>{t('栅格产品')}</legend>{Object.entries(productLabels).map(([value,label])=><label key={value}><input type="checkbox" checked={c.products.includes(value)} onChange={e=>c.setProducts(old=>e.target.checked?[...old,value]:old.filter(p=>p!==value))}/>{t(label)}</label>)}</fieldset>
    <fieldset disabled={c.busy}><legend>{t('输入类别（不选则全部）')}</legend>{classes.map(item=><label key={item.id}><input type="checkbox" checked={c.categories.includes(item.id)} onChange={e=>c.setCategories(old=>e.target.checked?[...old,item.id]:old.filter(id=>id!==item.id))}/>{item.name} ({item.id})</label>)}</fieldset>
    <p>{t('Z 最低/最高值为原始表面聚合。DTM 请明确选择地面类别；未插值，空格为 NoData。')}</p>
    <label>{t('栅格 CRS（可留空）')}<input aria-label={t('栅格 CRS（可留空）')} disabled={c.busy} value={c.crs} placeholder="EPSG:32650" onChange={e=>c.setCrs(e.target.value)}/></label>
    <p>{t('CRS 仅声明，不转换坐标；留空不写投影。首期支持 WGS84 UTM、3857 和 3395。密度单位为点/源单位²，数值聚合使用 float64。')}</p>
    <label><input type="checkbox" disabled={c.busy} checked={c.custom} onChange={e=>c.setCustom(e.target.checked)}/>{t('自定义栅格 XY 范围')}</label>{c.custom&&c.bounds.map((v,i)=><label key={i}>{['X min','Y min','X max','Y max'][i]}<input aria-label={['X min','Y min','X max','Y max'][i]} type="number" value={v} disabled={c.busy} onChange={e=>c.setBounds(old=>old.map((n,k)=>k===i?Number(e.target.value):n))}/></label>)}
    <details><summary>{t('高级参数')}</summary><label>{t('栅格内存预算（MiB）')}<input type="number" value={c.memoryMiB} disabled={c.busy} min="64" max="1024" onChange={e=>c.setMemoryMiB(Number(e.target.value))}/></label></details>
    {c.plan&&<p>{t('网格 {0} × {1}；未压缩像元约 {2} MiB',{0:c.plan.grid.width,1:c.plan.grid.height,2:(c.plan.grid.width*c.plan.grid.height*c.products.length*8/1048576).toFixed(1)})}</p>}
    <button disabled={!c.valid||c.busy} onClick={c.calculate}>{t('计算栅格')}</button>{c.busy&&<button onClick={c.cancel}>{t('取消计算')}</button>}{c.job?.progress&&c.busy&&<p role="status">{c.job.progress.phase} · {c.job.progress.done}/{c.job.progress.total}</p>}
    {c.stale&&<p role="status">{t('栅格已过期，请重新计算')}</p>}{c.error&&<p role="alert">{t(c.error)}</p>}
    {c.job?.result&&<><p data-testid="raster-points">{t('栅格输入 {0} 点；有效格 {1}；占用瓦片 {2}',{0:c.job.result.points,1:c.job.result.validCells,2:c.job.result.occupiedTiles})}</p>
      <label>{t('预览瓦片')}<select aria-label={t('预览瓦片')} value={c.tile??''} onChange={e=>c.setTile(Number(e.target.value))}>{c.page?.rows.map(row=><option value={row.tile} key={row.tile}>{row.tile} · {row.min} — {row.max}</option>)}</select></label>
      {c.tile!==null&&<RasterPreview url={c.base+'/preview?tile='+c.tile} min={c.job.result.min} max={c.job.result.max} onError={c.reportError}/>}<p>{t('瓦片预览为 4×4 格均值缩略图；导出保留完整分辨率。')}</p>
      <button disabled={!c.page||c.page.offset===0} onClick={()=>c.loadPage(Math.max(0,c.page.offset-50))}>{t('上一页')}</button><button disabled={!c.page||c.page.offset+c.page.rows.length>=c.page.total} onClick={()=>c.loadPage(c.page.offset+50)}>{t('下一页')}</button>
      <div>{c.job.result.products.map(p=><p key={p.product}><a href={c.base+'/file?product='+p.product} download={p.file}>{t('下载 GeoTIFF')} · {t(productLabels[p.product])}</a></p>)}</div>
      <label>{t('新的栅格输出目录')}<input aria-label={t('新的栅格输出目录')} value={c.directory} onChange={e=>c.setDirectory(e.target.value)}/></label>{desktop&&<button onClick={c.choose}>{t('选择目录')}</button>}<button disabled={c.busy||c.stale||!c.directory.trim()} onClick={c.publish}>{t('导出栅格成果')}</button>
    </>}
  </section>;
}
