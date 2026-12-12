import { validateMeasurement, validateMeasurementCrs } from './measurements.mjs';

export function validateTilesView(view) {
  if (!view || !['position', 'target'].every(key =>
    Array.isArray(view[key]) && view[key].length === 3 &&
    view[key].every(n => Number.isFinite(n) && Math.abs(n) < 1e12)))
    throw new Error('Invalid tiles camera');
  const result = { position: [...view.position], target: [...view.target] };
  if (view.measurementCrs !== undefined) {
    validateMeasurementCrs(view.measurementCrs);
    result.measurementCrs = view.measurementCrs;
  }
  if (view.measurements !== undefined) {
    if (!Array.isArray(view.measurements) || view.measurements.length > 500)
      throw new Error('Invalid tiles measurements');
    const ids = new Set();
    for (const item of view.measurements) {
      validateMeasurement(item);
      if (item.type === 'volume' || ids.has(item.id)) throw new Error('Invalid tiles measurements');
      ids.add(item.id);
    }
    result.measurements = structuredClone(view.measurements);
  }
  if (view.measurementUnit !== undefined) {
    if (!['raw', 'm', 'ft'].includes(view.measurementUnit)) throw new Error('Invalid tiles measurement unit');
    result.measurementUnit = view.measurementUnit;
  }
  return result;
}
