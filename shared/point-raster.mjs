import {statisticsParameters} from './point-statistics.mjs';
export function rasterGrid(metadata,resolution,bounds){
  if(!Number.isFinite(resolution)||resolution<=0||!Number.isFinite(resolution*resolution)||resolution*resolution===0)throw Error('无效的栅格参数');
  const box=bounds||[metadata.boundingBox.min[0],metadata.boundingBox.min[1],metadata.boundingBox.max[0],metadata.boundingBox.max[1]];
  if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite)||box[2]<box[0]||box[3]<box[1])throw Error('无效的栅格参数');
  const minCol=Math.floor(box[0]/resolution),minRow=Math.floor(box[1]/resolution),maxCol=Math.floor(box[2]/resolution),maxRow=Math.floor(box[3]/resolution);
  const width=maxCol-minCol+1,height=maxRow-minRow+1,tiles=Math.ceil(width/256)*Math.ceil(height/256);
  if(![minCol,minRow,maxCol,maxRow].every(Number.isSafeInteger)||![minCol*resolution,(maxRow+1)*resolution].every(Number.isFinite)||width>2147483647||height>2147483647||!Number.isSafeInteger(width*height)||tiles>1000000||tiles<1)throw Error('栅格规模超限，请增大分辨率或缩小范围');
  return {minCol,minRow,width,height,tiles,resolution,origin:[minCol*resolution,(maxRow+1)*resolution],bounds:box};
}
export function rasterParameters(value,metadata){
  const {field}=statisticsParameters({field:value?.field||{id:'coordinate.Z',type:'double',element:2}},metadata),grid=rasterGrid(metadata,value?.resolution,value?.bounds);
  const products=value?.products||['min','max','mean','count','density'],memoryMiB=value?.memoryMiB??128;
  if(!Array.isArray(products)||!products.length||products.length>6||new Set(products).size!==products.length||products.some(p=>!['min','max','mean','stddev','count','density'].includes(p))||!Number.isInteger(memoryMiB)||memoryMiB<64||memoryMiB>1024)throw Error('无效的栅格参数');
  if(typeof value?.crs!=='string'||value.crs.length>100)throw Error('栅格 CRS 请使用投影 EPSG 编号或留空');
  if(grid.tiles*products.length*16>memoryMiB*1024*1024/4)throw Error('栅格规模超限，请增大分辨率或缩小范围');
  return {field,grid,products,memoryMiB,crs:value.crs.trim()};
}
