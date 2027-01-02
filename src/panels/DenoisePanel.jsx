import React,{useEffect,useRef,useState} from 'react';
import {api} from '../api.js';
import {denoiseDefaults,denoiseParameters} from '../../shared/denoise.mjs';
import {activePointScope} from '../../shared/point-scope.mjs';

export function useDenoise(host){
  const [parameters,setParameters]=useState({...denoiseDefaults}),[scope,setScope]=useState('active'),[categories,setCategories]=useState([]),[restrictNeighbors,setRestrictNeighbors]=useState(true);
  const [job,setJob]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(null),[capturedKey,setCapturedKey]=useState(null),[wholeSelection,setWholeSelection]=useState(false);
  const [target,setTarget]=useState('');const noiseClasses=host.labelSet.classes.filter(c=>c.semantic==='noise'&&!c.reserved);
  const targetCategory=target===''?(noiseClasses[0]?.id??host.category):Number(target);
  const live=useRef(null),epoch=useRef(0);
  const query={version:1,invert:false,...activePointScope(host.workspace,scope==='all'),hiddenClasses:[]};
  if(scope==='selection'){
    query.selection=wholeSelection?live.current?.input.query.selection:host.selection;
    query.invert=wholeSelection?live.current?.input.query.invert:host.invert;
    query.hiddenClasses=wholeSelection?live.current?.input.query.hiddenClasses:host.excludedClasses||[];
  }
  const input={sourceRevision:host.dataset?.revision,operations:host.operations,query,categories:categories.length?categories:null,restrictNeighbors,parameters};
  // Candidate editing changes the selection, not the algorithm's frozen target.
  const freezeKey=JSON.stringify({...input,operations:host.operationKey});
  const stale=!!job&&(capturedKey!==freezeKey||host.history.targetHidden);
  const current=useRef(null);current.current={host,freezeKey};
  useEffect(()=>{epoch.current++;live.current=null;setJob(null);setCapturedKey(null);setWholeSelection(false);setBusy(false);setError(null);
    return()=>{epoch.current++;if(live.current?.route)api(live.current.route+'/cancel',{}).catch(()=>{});};
  },[host.dataset?.id]);
  const calculate=async()=>{
    if(!host.dataset||host.history.targetHidden)return;host.runtime.current?.commitActiveBrush?.();setBusy(true);setError(null);
    const token=++epoch.current,value=structuredClone(input),previous=job;
    live.current={input:value};
    try{
      const created=await api(`/datasets/${host.dataset.id}/denoise`,{...value,reuseJobId:previous?.id});
      const route=`/datasets/${host.dataset.id}/denoise/${created.id}`;
      if(token!==epoch.current){await api(route+'/cancel',{});return;}
      live.current={route,input:value};setJob(created);
      let result=created;while(result.status==='running'||result.status==='cancelling'){await new Promise(resolve=>setTimeout(resolve,200));if(token!==epoch.current)return;result=await api(route+'/result');if(token!==epoch.current)return;setJob(result);}
      if(result.status==='failed')throw Error(result.error);if(result.status==='cancelled')return;
      if(!current.current.host.active||!host.history.isCurrent()||current.current.freezeKey!==freezeKey){setJob(null);throw Error('输入已改变，请重新计算');}
      setCapturedKey(freezeKey);host.history.setSelection(result.selection,{label:'去噪候选'});host.history.setInvert(false);host.setTool('navigate');setWholeSelection(scope==='selection');
    }catch(e){if(token===epoch.current)setError(e.message);}finally{if(token===epoch.current)setBusy(false);}
  };
  const apply=async type=>{
    if(!job||stale||!host.selection||host.history.selectionBlocked)return;setBusy(true);setError(null);
    const token=epoch.current;
    try{
      await api(live.current.route+'/accept',live.current.input);
      if(token!==epoch.current)return;
      if(!current.current.host.active||current.current.host.dataset?.id!==host.dataset.id||current.current.freezeKey!==capturedKey)throw Error('输入已改变，请重新计算');
      if(!host.history.isCurrent())throw Error('输入已改变，请重新计算');
      host.history.commit({id:crypto.randomUUID(),type,category:targetCategory,invert:host.invert,selection:host.selection,...activePointScope(host.workspace,scope==='all'),hiddenClasses:host.excludedClasses||[]},{clearSelection:true});
      setJob(null);setCapturedKey(null);setWholeSelection(false);if(type==='classify')host.setMode('classification');
    }catch(e){if(token===epoch.current)setError(e.message);}finally{if(token===epoch.current)setBusy(false);}
  };
  let valid=!!host.dataset&&!host.history.targetHidden&&(scope!=='selection'||!!host.selection||wholeSelection);try{denoiseParameters(parameters);}catch{valid=false;}
  return {parameters,setParameters,scope,setScope,categories,setCategories,targetCategory,setTarget,restrictNeighbors,setRestrictNeighbors,job,busy,error,stale,valid,calculate,apply,
    cancel:async()=>{
      const owner=live.current;
      if(!owner?.route){epoch.current++;setBusy(false);setJob(null);return;}
      try{await api(owner.route+'/cancel',{});}catch(e){if(live.current===owner)setError(e.message);}
    },
    restore:()=>{if(job?.selection){host.history.setSelection(job.selection,{label:'去噪候选'});host.history.setInvert(false);}},
    canApply:!!job?.selection&&!busy&&!stale&&!!host.selection&&!host.history.selectionBlocked};
}
export function DenoisePanel({c,dataset,classes,selection,t}){
  const p=c.parameters,patch=(key,value)=>c.setParameters(old=>({...old,[key]:value}));
  return <section className="processing-panel" aria-label={t('点云去噪')}><h3>{t('点云去噪')}</h3>
    <strong>{t('当前数据视图选中的点云')} · {dataset?.name||dataset?.metadata?.name||dataset?.id||'—'}</strong>
    <label>{t('处理范围')}<select aria-label={t('去噪范围')} value={c.scope} disabled={c.busy} onChange={e=>c.setScope(e.target.value)}><option value="active">{t('当前活动范围')}</option><option value="all">{t('当前数据视图选中的点云（全部有效点）')}</option>{selection&&<option value="selection">{t('当前选区')}</option>}</select></label>
    <label>{t('去噪方法')}<select aria-label={t('去噪方法')} disabled={c.busy} value={p.method} onChange={e=>patch('method',e.target.value)}><option value="sor">SOR</option><option value="radius">{t('半径孤立点')}</option></select></label>
    <label>{t('源坐标线性单位')}<select aria-label={t('源坐标线性单位')} disabled={c.busy} value={p.metersPerUnit} onChange={e=>patch('metersPerUnit',Number(e.target.value))}><option value="1">{t('米')}</option><option value="0.3048">{t('国际英尺')}</option></select></label>
    <label>{t('去噪预设')}<select defaultValue="standard" disabled={c.busy} onChange={e=>{const value=e.target.value;patch('alpha',value==='gentle'?2:value==='strong'?.5:1);patch('minNeighbors',value==='gentle'?3:value==='strong'?12:6);}}><option value="gentle">{t('温和')}</option><option value="standard">{t('标准')}</option><option value="strong">{t('较强')}</option></select></label>
    {p.method==='sor'?<><label>{t('k（包含自身）')}<input aria-label={t('k（包含自身）')} type="number" min="2" max="512" value={p.k} disabled={c.busy} onChange={e=>patch('k',Number(e.target.value))}/></label><label>{t('标准差倍数 α')}<input aria-label={t('标准差倍数 α')} type="number" min="0" max="20" step="0.1" value={p.alpha} disabled={c.busy} onChange={e=>patch('alpha',Number(e.target.value))}/></label></>:<><label>{t('邻域半径（m）')}<input aria-label={t('邻域半径（m）')} type="number" min="0.001" step="0.1" value={p.radius} disabled={c.busy} onChange={e=>patch('radius',Number(e.target.value))}/></label><label>{t('最少邻点数（不含自身）')}<input aria-label={t('最少邻点数（不含自身）')} type="number" min="1" value={p.minNeighbors} disabled={c.busy} onChange={e=>patch('minNeighbors',Number(e.target.value))}/></label></>}
    <fieldset disabled={c.busy}><legend>{t('输入类别（不选则全部）')}</legend>{classes.map(item=><label key={item.id}><input type="checkbox" checked={c.categories.includes(item.id)} onChange={e=>c.setCategories(old=>e.target.checked?[...old,item.id]:old.filter(id=>id!==item.id))}/>{item.name} ({item.id})</label>)}</fieldset>
    <label><input type="checkbox" checked={c.restrictNeighbors} disabled={c.busy} onChange={e=>c.setRestrictNeighbors(e.target.checked)}/>{t('类别限制同时作用于目标和邻域')}</label>
    <details><summary>{t('高级参数')}</summary><label>{t('邻域内存预算（MiB）')}<input type="number" min="64" max="2048" value={p.memoryMiB} disabled={c.busy} onChange={e=>patch('memoryMiB',Number(e.target.value))}/></label></details>
    <p>{t('读取范围外有效邻点，仅输出目标范围候选；SOR 使用 k−1 个其他点的平均距离和全局总体标准差。邻点不足时保留并单独计数。')}</p>
    <button disabled={!c.valid||c.busy} onClick={c.calculate}>{t('计算去噪候选')}</button>{c.busy&&<button onClick={c.cancel}>{t('取消计算')}</button>}
    {c.job?.summary&&<><p>{t('候选 {0} 点 / 目标 {1} 点',{0:c.job.summary.candidates,1:c.job.summary.targetPoints})}</p><p>{t('邻点不足：{0}；复用邻域缓存：{1}',{0:c.job.summary.insufficientNeighbors,1:c.job.cached?t('是'):t('否')})}</p>
      <p>{t('候选已载入选区。用框选、多边形、画刷或属性选择加选/减选修正，再应用分类或删除。')}</p>
      <button disabled={c.busy||c.stale} onClick={c.restore}>{t('恢复算法候选')}</button><button disabled={!c.canApply} onClick={()=>c.apply('classify')}>{t('将候选标为当前类别')}</button><button disabled={!c.canApply} onClick={()=>c.apply('delete')}>{t('删除候选')}</button></>}
    <label>{t('候选目标类别')}<select aria-label={t('候选目标类别')} value={c.targetCategory} disabled={c.busy} onChange={e=>c.setTarget(e.target.value)}>{classes.map(item=><option key={item.id} value={item.id}>{item.name} ({item.id})</option>)}</select></label>
    {c.stale&&<p role="status">{t('输入已改变，请重新计算')}</p>}{c.error&&<p role="alert">{t(c.error)}</p>}
  </section>;
}
