import { validateLabelSet } from './label-sets.mjs';

export const csfDefaults = Object.freeze({ resolution: 2, threshold: .5, rigidness: 2, smoothSlope: false, metersPerUnit: 1,
  processing: 'auto', tileSize: 256, tileBuffer: 20, maxTilePoints: 2000000 });
export function csfParameters(input = {}) {
  const p = { ...csfDefaults, ...input };
  if (!Number.isFinite(p.resolution) || p.resolution < .05 || p.resolution > 100 ||
      !Number.isFinite(p.threshold) || p.threshold <= 0 || p.threshold > 20 ||
      ![1, 2, 3].includes(p.rigidness) || typeof p.smoothSlope !== 'boolean' || ![1, .3048].includes(p.metersPerUnit) ||
      !['auto', 'tiled'].includes(p.processing) || !Number.isFinite(p.tileSize) || p.tileSize < 16 || p.tileSize > 4096 ||
      !Number.isFinite(p.tileBuffer) || p.tileBuffer < 0 || p.tileBuffer > 100 ||
      !Number.isInteger(p.maxTilePoints) || p.maxTilePoints < 1000 || p.maxTilePoints > 10000000) throw new Error('无效的 CSF 参数');
  return { resolution: p.resolution, threshold: p.threshold, rigidness: p.rigidness, smoothSlope: p.smoothSlope, metersPerUnit: p.metersPerUnit,
    processing: p.processing, tileSize: p.tileSize, tileBuffer: p.tileBuffer, maxTilePoints: p.maxTilePoints };
}
export function groundTargets(labelSet, groundCategory, nonGroundCategory = null) {
  validateLabelSet(labelSet);
  const ground = labelSet.classes.find(c => c.id === groundCategory && !c.reserved && c.semantic === 'ground');
  const other = nonGroundCategory === null || labelSet.classes.some(c => c.id === nonGroundCategory && !c.reserved && c.semantic !== 'ground');
  if (!ground || !other || groundCategory === nonGroundCategory) throw new Error('请选择标签集中的地面类别及有效的非地面处理方式');
  return { groundCategory, nonGroundCategory };
}
export function validatePointClassification(op) {
  const a = op?.pointLabels;
  if (!op || op.type !== 'classifyPoints' || op.payloadVersion !== 1 || typeof op.id !== 'string' || !op.id || op.id.length > 100 ||
      !Number.isInteger(op.category) || op.category < 0 || op.category > 255 ||
      !(op.nonGroundCategory === null || (Number.isInteger(op.nonGroundCategory) && op.nonGroundCategory >= 0 && op.nonGroundCategory <= 255 && op.nonGroundCategory !== op.category)) ||
      !a || !/^[a-f\d-]{36}$/i.test(a.assetId || '') || !/^[a-f\d]{64}$/.test(a.sourceRevision || '') ||
      !/^[a-f\d]{64}$/.test(a.manifestHash || '') || a.labelCount !== 2 || op.selection || op.hiddenClasses)
    throw new Error('无效的点级分类命令');
}
export function pointClassification(op, category, identity) {
  const labels = identity?.pointLabels?.[op.pointLabels.assetId];
  if (!labels || !Number.isInteger(identity.index) || identity.index < 0 || identity.index >= labels.length)
    throw new Error('点级分类资产未加载');
  const value = labels[identity.index];
  if (!Number.isInteger(value) || value < 0 || value > 2) throw new Error('无效的点级分类标签');
  return value === 1 ? op.category : value === 2 && op.nonGroundCategory !== null ? op.nonGroundCategory : category;
}
