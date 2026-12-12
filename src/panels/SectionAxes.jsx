import React,{useEffect,useState} from 'react';
import * as THREE from 'three';

// Read the same orthographic s-Z camera used for drawing; navigation only changes
// this lightweight overlay, never the frozen selection geometry.
export function SectionAxes({runtime,section,t}){
  const [bounds,setBounds]=useState(null);
  useEffect(()=>{
    let previous='';
    const update=()=>{const engine=runtime.current,view=engine?.views.find(view=>view.id==='section');if(!view||!engine.metadata||!view.element.clientWidth)return;
      const camera=view.camera;camera.updateMatrixWorld();const lo=new THREE.Vector3(-1,-1,0).unproject(camera),hi=new THREE.Vector3(1,1,0).unproject(camera),offset=engine.metadata.offset[2],next=[lo.x,hi.x,lo.z+offset,hi.z+offset];
      const key=JSON.stringify(next);if(next.every(Number.isFinite)&&key!==previous){previous=key;setBounds(next);}
    };update();const timer=setInterval(update,150);return()=>clearInterval(timer);
  },[runtime,section]);
  if(!bounds)return null;
  const format=value=>Number(value.toPrecision(6)).toLocaleString();
  return <div className="section-axes" aria-label={t('剖面坐标刻度')}>
    <div className="section-axis-x">{[0,.25,.5,.75,1].map(f=><span key={f}>{format(bounds[0]+(bounds[1]-bounds[0])*f)}</span>)}</div>
    <div className="section-axis-z">{[1,.5,0].map(f=><span key={f}>{format(bounds[2]+(bounds[3]-bounds[2])*f)}</span>)}</div>
    <span className="section-axis-note">{t('s：参考平面单位；Z：源高程')}</span>
  </div>;
}
