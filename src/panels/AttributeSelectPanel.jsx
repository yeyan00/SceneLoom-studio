import React,{useState} from 'react';
import {queryFields} from '../../shared/point-attributes.mjs';
import {validatePredicate} from '../../shared/point-query.mjs';
import {combineSelection} from '../../shared/selection.mjs';
import {sectionLeaf} from '../../shared/sections.mjs';

export function AttributeSelectPanel({dataset,section,region,selection,setSelection,onError,onClose,t}){
  const fields=queryFields(dataset.metadata),[rows,setRows]=useState([{field:0,op:'gt',value:'0'}]),[match,setMatch]=useState('all'),[combine,setCombine]=useState('replace');
  const [scope,setScope]=useState(section?'section':region?'region':'all');
  const patch=(index,value)=>setRows(old=>old.map((row,i)=>i===index?{...row,...value}:row));
  const generate=()=>{try{
    const conditions=rows.map(row=>{const field=fields[row.field],wide=['uint64','int64'].includes(field.type);
      const parse=value=>{if(!value.trim())throw new Error('无效的属性条件');return wide?value.trim():Number(value);};
      return {field:field.id,type:field.type,element:field.element||0,op:row.op,value:['in','notIn','between'].includes(row.op)?row.value.split(',').map(parse):parse(row.value)};});
    const expr={kind:'predicate',version:1,match,conditions};validatePredicate(expr);
    const boundary=scope==='section'&&section?sectionLeaf(section):scope==='region'&&region?{kind:'region',version:1,region}:null;
    const bounded=boundary?{kind:'intersection',children:[boundary,expr]}:expr;
    setSelection(combineSelection(selection,bounded,combine),{label:'属性选择'});onClose();
  }catch(error){onError(error);}};
  return <div className="attribute-select-panel"><strong>{t('属性选择')} · {dataset.name||dataset.id}</strong>
    <label>{t('范围')}<select aria-label={t('属性选择范围')} value={scope} onChange={e=>setScope(e.target.value)}><option value="all">{t('当前数据视图选中的点云（全部有效点）')}</option>{section&&<option value="section">{t('当前剖面')}</option>}{region&&<option value="region">{t('当前局部区域')}</option>}</select></label>
    <label>{t('满足条件')}<select value={match} onChange={e=>setMatch(e.target.value)}><option value="all">{t('全部条件')}</option><option value="any">{t('任一条件')}</option></select></label>
    {rows.map((row,index)=><div className="attribute-condition" key={index}>
      <select aria-label={t('属性字段')+' '+(index+1)} value={row.field} onChange={e=>patch(index,{field:Number(e.target.value)})}>{fields.map((field,i)=><option key={i} value={i}>{field.label} ({field.type})</option>)}</select>
      <select aria-label={t('比较方式')+' '+(index+1)} value={row.op} onChange={e=>patch(index,{op:e.target.value})}>{[['eq','='],['ne','≠'],['lt','<'],['le','≤'],['gt','>'],['ge','≥'],['between',t('闭区间（逗号分隔）')],['in',t('属于集合（逗号分隔）')],['notIn',t('不属于集合（逗号分隔）')]].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
      <input aria-label={t('条件值')+' '+(index+1)} value={row.value} onChange={e=>patch(index,{value:e.target.value})}/>
      <button disabled={rows.length===1} onClick={()=>setRows(old=>old.filter((_,i)=>i!==index))}>{t('移除条件')}</button>
    </div>)}
    <button disabled={rows.length>=32} onClick={()=>setRows(old=>[...old,{field:0,op:'gt',value:'0'}])}>{t('增加条件')}</button>
    <label>{t('选区组合')}<select value={combine} onChange={e=>setCombine(e.target.value)}>{[['replace','替换'],['union','并集'],['difference','减选'],['intersection','交集']].map(([value,label])=><option key={value} value={value}>{t(label)}</option>)}</select></label>
    <p>{t('生成规则选区，覆盖全部有效点；高亮数量仅代表已加载点。缺失属性不命中。')}</p>
    <button className="primary" onClick={generate}>{t('生成选区')}</button><button onClick={onClose}>{t('关闭')}</button>
  </div>;
}
