export function validatePointMask(ref) {
  if(!ref||ref.format!=='sceneloom-point-mask-v1'||!/^[a-f\d-]{36}$/i.test(ref.assetId||'')||
    !/^[a-f\d]{64}$/.test(ref.manifestHash||'')||typeof ref.sourceRevision!=='string'||!ref.sourceRevision)throw Error('Invalid point-mask reference');
}
export function maskReferences(value,found=new Map()) {
  if(!value||typeof value!=='object')return [...found.values()];
  if(value.kind==='pointMask'){validatePointMask(value.mask);found.set(value.mask.assetId,value.mask);return [...found.values()];}
  for(const child of Array.isArray(value)?value:Object.values(value))maskReferences(child,found);
  return [...found.values()];
}
export function maskHit(ref,index,masks) {
  const bytes=masks?.[ref.assetId];
  if(!bytes||!Number.isInteger(index)||index<0||index>=bytes.length*8)throw Error('Point mask is not loaded');
  return !!(bytes[index>>>3]&(1<<(index&7)));
}
