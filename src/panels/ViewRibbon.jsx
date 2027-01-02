import React from 'react';
import { FileText, Layers3, Wrench, Mountain, Eraser, Grid3X3, ChartColumn, Palette } from 'lucide-react';
import { RibbonButton } from '../components/Ribbon.jsx';

export function ViewRibbon({ panels,activePanel,leftOpen,logOpen,onProject,onPanel,onLogs,renderViewActive,t }) {
  const icons={csf:Mountain,denoise:Eraser,raster:Grid3X3,statistics:ChartColumn,render:Palette};
  const shortLabels={classification:'分类',csf:'地面提取',denoise:'去噪',raster:'栅格化'};
  const items=new Map(panels.map(panel=>[panel.id,panel]));
  items.set('project',{id:'project',label:'项目数据',icon:Layers3,pressed:leftOpen,action:onProject});
  items.set('logs',{id:'logs',label:'日志面板',icon:FileText,pressed:logOpen,action:onLogs});
  const groups=[
    ['工作区',['project','properties','tools','history']],
    ['查看与编辑',['point-properties','measurements','render','classification']],
    ['点云工具',['csf','denoise','statistics','raster']],
    ['任务与日志',['tasks','logs']],
  ];
  const known=new Set(groups.flatMap(([,ids])=>ids));
  for(const id of items.keys())if(!known.has(id))groups[2][1].push(id);
  return groups.map(([caption,ids])=>{
    const entries=ids.map(id=>items.get(id)).filter(Boolean);
    if(!entries.length)return null;
    return <div className="ribbon-group view-ribbon-group" key={caption} role="group" aria-label={t(caption)}>
      <div className="ribbon-actions ribbon-stack">{entries.map(({id,label,icon,pointOnly,pressed=activePanel===id,action})=>
        <RibbonButton key={id} icon={icons[id] || icon || Wrench} disabled={pointOnly && renderViewActive}
          className={pressed?'selected':''} aria-pressed={pressed} aria-label={action?t(label):t('{0}面板',{0:t(label)})} title={action?t(label):t('{0}面板',{0:t(label)})}
          onClick={action || (()=>onPanel(id))}>{t(shortLabels[id] || label)}</RibbonButton>
      )}</div>
      <small className="group-caption">{t(caption)}</small>
    </div>;
  });
}
