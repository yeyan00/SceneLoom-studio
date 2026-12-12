import {queryFields} from './point-attributes.mjs';

export function statisticsParameters(value,metadata){
  const field=queryFields(metadata).find(field=>field.id===value?.field?.id&&field.type===value.field.type&&(field.element||0)===(value.field.element||0));
  const bins=value?.bins??32;
  if(!field||!Number.isInteger(bins)||bins<2||bins>256)throw Error('无效的统计参数');
  return {field:{id:field.id,type:field.type,element:field.element||0},bins};
}
export function histogramSelection(field,bin){
  return {kind:'predicate',version:1,match:'all',conditions:[
    {field:field.id,type:field.type,element:field.element,op:'ge',value:bin.lower},
    {field:field.id,type:field.type,element:field.element,op:bin.upperInclusive?'le':'lt',value:bin.upper},
  ]};
}
// Inversion is limited to a frozen screen/brush depth domain. Reproduce that
// domain when composing a histogram predicate with an inverted input selection.
export function statisticsSelectionDomain(expr){
  if(expr.children){const left=statisticsSelectionDomain(expr.children[0]),right=statisticsSelectionDomain(expr.children[1]);
    if(expr.kind==='difference')return left;
    if(expr.kind==='union')return left&&right?{kind:'union',children:[left,right]}:null;
    return left&&right?{kind:'intersection',children:[left,right]}:left||right;
  }
  if(!expr.depth)return null;
  return {kind:'screen',matrix:expr.matrix,depth:expr.depth,polygon:[[-1e100,-1e100],[1e100,-1e100],[1e100,1e100],[-1e100,1e100]]};
}
