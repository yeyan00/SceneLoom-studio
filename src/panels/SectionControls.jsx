import React,{useState} from 'react';
import {stepSection,validateNamedSections} from '../../shared/sections.mjs';

export function SectionControls({workspace,setWorkspace,setSelection,setTool,onError,t}){
  const [name,setName]=useState(''),[chosen,setChosen]=useState('');
  const section=workspace.section,list=workspace.namedSections||[],step=workspace.sectionStep??(section?section.width*section.scale:1);
  function fixed(){setSelection(null);setTool('navigate');return section;}
  function move(direction){try{const current=fixed(),next=stepSection(current,step,direction);setWorkspace(prev=>({...prev,section:next,cameras:undefined}));}catch(error){onError(error);}}
  function save(){try{
    const current=fixed(),entry={version:1,id:crypto.randomUUID(),name:name.trim(),section:structuredClone(current),step};
    const next=[...list,entry];validateNamedSections(next);setWorkspace(prev=>({...prev,namedSections:next}));setChosen(entry.id);setName('');
  }catch(error){onError(error);}}
  function restore(){const item=list.find(item=>item.id===chosen);if(!item)return;fixed();setWorkspace(prev=>({...prev,section:structuredClone(item.section),sectionStep:item.step,region:null,maximized:null,single:false,cameras:undefined}));}
  if(!section&&!list.length)return null;
  return <details className="section-controls"><summary>{t('剖面步进与保存')}</summary><div>
    {section&&<><p>{t('当前位置：{0}；带宽：{1}',{0:(section.displacement*section.scale).toPrecision(6),1:(section.width*section.scale).toPrecision(6)})}</p><label>{t('剖面步长（s/t 单位）')}<input aria-label={t('剖面步长（s/t 单位）')} type="number" min="0" step="0.1" value={step} onChange={e=>{const value=Number(e.target.value);if(value>0&&Number.isFinite(value)){fixed();setWorkspace(prev=>({...prev,sectionStep:value}));}}}/></label>
    <button onClick={()=>move(-1)}>{t('上一片')}</button><button onClick={()=>move(1)}>{t('下一片')}</button>
    <label>{t('剖面名称')}<input aria-label={t('剖面名称')} maxLength={80} value={name} onFocus={()=>fixed()} onChange={e=>setName(e.target.value)}/></label><button disabled={!name.trim()||list.length>=100||list.some(item=>item.name===name.trim())} onClick={save}>{t('保存命名剖面')}</button></>}
    <label>{t('命名剖面')}<select aria-label={t('命名剖面')} value={chosen} onChange={e=>setChosen(e.target.value)}><option value="">{t('选择已保存剖面')}</option>{list.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <button disabled={!list.some(item=>item.id===chosen)} onClick={restore}>{t('恢复剖面')}</button><button disabled={!list.some(item=>item.id===chosen)} onClick={()=>{setWorkspace(prev=>({...prev,namedSections:(prev.namedSections||[]).filter(item=>item.id!==chosen)}));setChosen('');}}>{t('删除命名剖面')}</button>
    <p>{t('步进沿冻结画线的垂线，使用参考平面 s/t 单位；透视下不等于真实空间距离。命名剖面随工程保存，不复制点云。')}</p>
  </div></details>;
}
