export const DEFAULT_POINT_BUDGET=1_000_000;
export const POINT_BUDGETS=[200000,600000,DEFAULT_POINT_BUDGET,1200000,2000000,2400000,3000000];

// Positions and rules remain in each source's local frame. The active source
// offset is the common scene origin; all reference layers carry this translation.
export function cloudTranslation(metadata,sceneOrigin){
  if(!Array.isArray(metadata?.offset)||metadata.offset.length!==3||!metadata.offset.every(Number.isFinite)||!Array.isArray(sceneOrigin)||sceneOrigin.length!==3||!sceneOrigin.every(Number.isFinite))throw Error('无效的点云坐标框架');
  const result=metadata.offset.map((v,k)=>v-sceneOrigin[k]);if(!result.every(Number.isFinite))throw Error('无效的点云坐标框架');return result;
}
export function pointLayerReference(item){return {type:'pointcloud',path:item.projectPath,visible:item.visible!==false,referenceGain:item.referenceGain??.55};}
export function validateLayerDisplay(resource){
  if(resource.visible!==undefined&&typeof resource.visible!=='boolean'||resource.referenceGain!==undefined&&(!Number.isFinite(resource.referenceGain)||resource.referenceGain<.1||resource.referenceGain>1))throw Error('无效的点云图层显示设置');
}
export function referenceDisplayKey(resource){return `${resource.type}:${resource.path}:${resource.visible!==false}:${resource.referenceGain??.55}`;}
