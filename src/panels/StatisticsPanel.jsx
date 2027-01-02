import React,{useEffect,useRef,useState} from 'react';
import {api} from '../api.js';
import {queryFields} from '../../shared/point-attributes.mjs';
import {activePointScope} from '../../shared/point-scope.mjs';
import {histogramSelection,statisticsSelectionDomain} from '../../shared/point-statistics.mjs';
import {validateSelection} from '../../shared/selection.mjs';

export function usePointStatistics(host){
  const [scope,setScope]=useState('active'),[fieldIndex,setFieldIndex]=useState(2),[bins,setBins]=useState(32),[job,setJob]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[capturedKey,setCapturedKey]=useState('');
  const fields=host.dataset?queryFields(host.dataset.metadata):[],field=fields[fieldIndex]||fields[0];
  const hiddenClasses=scope==='selection'?host.excludedClasses:host.workspace.renderStyle?.hiddenClasses;
  const input={sourceRevision:host.dataset?.revision,operations:host.operations,query:{version:1,...activePointScope(host.workspace,scope==='all'),invert:scope==='selection'?host.invert:false,selection:scope==='selection'?host.selection:null,hiddenClasses:scope==='all'?[]:hiddenClasses||[]},parameters:{field,bins}};
  const key=JSON.stringify({...input,operations:host.operationKey}),stale=!!job?.result&&key!==capturedKey,epoch=useRef(0),active=useRef(null),latest=useRef(null);latest.current={host,input,key};
  useEffect(()=>{setJob(null);setBusy(false);setCapturedKey('');setFieldIndex(2);setError('');return()=>{epoch.current++;if(active.current)api('/jobs/'+active.current+'/cancel',{}).catch(()=>{});};},[host.dataset?.id]);
  const calculate=async()=>{
    host.runtime.current?.commitActiveBrush?.();const token=++epoch.current,value=structuredClone(latest.current.input),startKey=latest.current.key,datasetId=host.dataset.id;setBusy(true);setError('');
    try{
      let result=await api(`/datasets/${datasetId}/statistics`,value);active.current=result.id;
      if(token!==epoch.current){await api('/jobs/'+result.id+'/cancel',{});return;}setJob(result);
      while(['running','cancelling'].includes(result.status)){await new Promise(resolve=>setTimeout(resolve,200));if(token!==epoch.current)return;result=await api('/jobs/'+result.id);if(token!==epoch.current)return;setJob(result);}
      if(result.status==='failed')throw Error(result.error);if(result.status!=='succeeded')return;
      setCapturedKey(startKey);
    }catch(e){if(token===epoch.current)setError(e.message);}finally{if(token===epoch.current)setBusy(false);}
  };
  const selectBins=(start,end)=>{
    try{
      if(host.history.targetHidden)throw Error('编辑目标已隐藏，请先显示点云');
      if(!job?.result||stale)return;const histogram=job.result.histogram,first=histogram[Math.min(start,end)],last=histogram[Math.max(start,end)];
      const captured=JSON.parse(capturedKey),query=captured.query;let selection=histogramSelection(job.result.field,{lower:first.lower,upper:last.upper,upperInclusive:last.upperInclusive});
      const intersect=expr=>{if(expr)selection={kind:'intersection',children:[selection,expr]};};
      intersect(query.rangeSelection);if(query.scope)intersect({kind:'region',version:1,region:query.scope});
      if(query.selection){if(query.invert){intersect(statisticsSelectionDomain(query.selection));selection={kind:'difference',children:[selection,query.selection]};}else intersect(query.selection);}
      if(query.hiddenClasses.length)intersect({kind:'predicate',version:1,match:'all',conditions:[{field:'classification',type:'uint8',op:'notIn',value:query.hiddenClasses}]});
      validateSelection(selection);host.history.setSelection(selection,{label:'统计区间选区'});host.history.setInvert(false);
    }catch(e){setError(e.message);}
  };
  return {scope,setScope,fields,fieldIndex,setFieldIndex,bins,setBins,job,busy,error,stale,calculate,selectBins,
    valid:!!host.dataset&&(scope!=='selection'||!!host.selection)&&Number.isInteger(bins)&&bins>=2&&bins<=256,
    cancel:()=>active.current&&api('/jobs/'+active.current+'/cancel',{}).catch(e=>setError(e.message)),
    csvUrl:job?.result?`/api/datasets/${host.dataset?.id}/statistics/${job.id}/csv`:null};
}
export function StatisticsPanel({c,dataset,stats,t}){
  const result=c.job?.result,n=result?.numeric,[drag,setDrag]=useState(null);
  return <section className="processing-panel statistics-panel" aria-label={t('属性统计')}><h3>{t('属性统计')}</h3>
    <strong>{t('当前数据视图选中的点云')} · {dataset?.name||dataset?.id||'—'}</strong>
    <p>{t('已加载点：{0}；仅为显示缓存，不是无偏样本或全量统计。',{0:stats.cached||0})}</p>
    <label>{t('统计范围')}<select aria-label={t('统计范围')} disabled={c.busy} value={c.scope} onChange={e=>c.setScope(e.target.value)}><option value="active">{t('当前活动范围')}</option><option value="all">{t('当前数据视图选中的点云（全部有效点）')}</option><option value="selection">{t('当前选区')}</option></select></label>
    <label>{t('统计字段')}<select aria-label={t('统计字段')} disabled={c.busy} value={c.fieldIndex} onChange={e=>c.setFieldIndex(Number(e.target.value))}>{c.fields.map((field,i)=><option key={i} value={i}>{field.label} ({field.type})</option>)}</select></label>
    <label>{t('直方图分箱数')}<input aria-label={t('直方图分箱数')} type="number" min="2" max="256" disabled={c.busy} value={c.bins} onChange={e=>c.setBins(Number(e.target.value))}/></label>
    <button disabled={c.busy||!c.valid} onClick={c.calculate}>{t('全量统计')}</button>{c.busy&&<button onClick={c.cancel}>{t('取消计算')}</button>}
    {c.job?.progress&&c.busy&&<p role="status">{c.job.progress.phase} · {c.job.progress.done}/{c.job.progress.total}</p>}
    {c.stale&&<p role="status">{t('统计已过期，请刷新')}</p>}{c.error&&<p role="alert">{t(c.error)}</p>}
    {result&&<><p>{t('源版本')} · <code>{result.sourceRevision.slice(0,16)}</code></p>
      <dl><dt>{t('有效点数')}</dt><dd data-testid="statistics-valid">{result.validPoints}</dd><dt>{t('范围内已删除点数')}</dt><dd>{result.deletedPoints}</dd>
        {Object.entries({count:'数值有效数',missing:'缺失值数',min:'最小值',max:'最大值',mean:'均值',stddev:'总体标准差'}).map(([key,label])=><React.Fragment key={key}><dt>{t(label)}</dt><dd data-testid={'statistics-'+key}>{String(n[key]??'—')}</dd></React.Fragment>)}</dl>
      <p>{t('最值与整数分箱边界保留源精度；均值和总体标准差为浮点计算。已删除点按删除时的最后有效属性计入范围计数。')}</p>
      <h4>{t('类别计数')}</h4><div>{Object.entries(result.classes).map(([id,count])=><p key={id}>{id}: {count}</p>)}</div>
      <h4>{t('直方图')}</h4><p>{t('单击分箱或拖过多个分箱生成规则选区。')}</p>
      <div className="statistics-histogram" onPointerLeave={()=>setDrag(null)}>{result.histogram.map((bin,i)=><button key={i} disabled={c.stale||c.busy} aria-label={t('统计分箱 {0}',{0:i+1})} title={`${bin.lower} ≤ x ${bin.upperInclusive?'≤':'<'} ${bin.upper}: ${bin.count}`}
        onPointerDown={e=>{e.preventDefault();setDrag(i);}} onPointerUp={()=>{if(drag!==null)c.selectBins(drag,i);setDrag(null);}} onClick={e=>{if(e.detail===0)c.selectBins(i,i);}}><span style={{height:Math.max(2,100*bin.count/Math.max(1,...result.histogram.map(b=>b.count)))+'%'}}/>{bin.count}</button>)}</div>
      <a href={c.csvUrl} download="point-statistics.csv">{t('导出统计 CSV')}</a>
    </>}
  </section>;
}
