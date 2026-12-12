export function thinningParameters(value){
  if(value===undefined||value===null)return {version:1,method:'none'};
  if(typeof value!=='object'||Array.isArray(value))throw Error('无效的抽稀参数');
  if(value.method==='none'&&(value.version===undefined||value.version===1))return {version:1,method:'none'};
  if(value.version!==1||!['random','voxel'].includes(value.method))throw Error('无效的抽稀参数');
  if(value.method==='random'){
    if(!Number.isFinite(value.ratio)||value.ratio<0||value.ratio>1||!Number.isInteger(value.seed)||value.seed<0||value.seed>4294967295)throw Error('无效的抽稀参数');
    return {version:1,method:'random',ratio:value.ratio,seed:value.seed};
  }
  const memoryMiB=value.memoryMiB??128;
  if(!Number.isFinite(value.size)||value.size<=0||!Array.isArray(value.origin)||value.origin.length!==3||!value.origin.every(Number.isFinite)||!Number.isInteger(memoryMiB)||memoryMiB<64||memoryMiB>1024)throw Error('无效的抽稀参数');
  return {version:1,method:'voxel',size:value.size,origin:[...value.origin],memoryMiB};
}
