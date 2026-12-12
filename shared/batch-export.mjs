import {validateSection} from './sections.mjs';
export function batchParameters(value,section){
  if(!value||!['classification','sections'].includes(value.groupBy)||!['las','laz','csv'].includes(value.format)||
    !/^[\p{L}\p{N}_-]{1,60}$/u.test(value.prefix||''))throw Error('无效的批量导出参数');
  const p={groupBy:value.groupBy,format:value.format,prefix:value.prefix};
  if(p.groupBy==='sections'){
    validateSection(section);const {start,end,step,width}=value;
    if(![start,end,step,width].every(Number.isFinite)||step<=0||width<=0||end<start||!Number.isFinite(start-width/2)||!Number.isFinite(end+width/2)||!Number.isFinite(width/section.scale)||!Number.isFinite(end/section.scale)||Math.floor((end-start)/step+1e-9)+1>10000)throw Error('无效的批量切片范围');
    Object.assign(p,{start,end,step,width,count:Math.floor((end-start)/step+1e-9)+1,overlap:width>step});
  }
  return p;
}
