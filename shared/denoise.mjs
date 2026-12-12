export const denoiseDefaults={method:'sor',k:16,alpha:1,radius:1,minNeighbors:6,memoryMiB:256,leafPoints:32768,metersPerUnit:1};
export function denoiseParameters(input={}){
  const p={...denoiseDefaults,...input};
  if(!['sor','radius'].includes(p.method)||!Number.isInteger(p.k)||p.k<2||p.k>512||
    !Number.isFinite(p.alpha)||p.alpha<0||p.alpha>20||!Number.isFinite(p.radius)||p.radius<=0||p.radius>10000||
    !Number.isInteger(p.minNeighbors)||p.minNeighbors<1||p.minNeighbors>1000000||
    !Number.isInteger(p.memoryMiB)||p.memoryMiB<64||p.memoryMiB>2048||!Number.isInteger(p.leafPoints)||p.leafPoints<64||p.leafPoints>262144||![1,.3048].includes(p.metersPerUnit))throw Error('无效的去噪参数');
  return Object.fromEntries(Object.keys(denoiseDefaults).map(key=>[key,p[key]]));
}
