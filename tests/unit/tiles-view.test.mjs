import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateTilesView } from '../../shared/tiles-view.mjs';

const camera = { position: [1, 2, 3], target: [0, 0, 0] };
const measurement = { id: 'one', name: 'Distance', type: 'distance', visible: true, points: [[0, 0, 0], [3, 4, 0]] };

test('tiles view validates independent measurements and preserves legacy cameras', () => {
  assert.deepEqual(validateTilesView(camera), camera);
  const view = { ...camera, measurements: [measurement], measurementUnit: 'm' };
  const copy = validateTilesView(view);
  assert.deepEqual(copy, view);
  copy.measurements[0].points[0][0] = 99;
  assert.equal(measurement.points[0][0], 0);
  for (const patch of [
    { position: [NaN, 0, 0] }, { measurementUnit: 'km' }, { measurements: {} },
    { measurements: [measurement, measurement] },
    { measurements: [{ ...measurement, points: [[0, 0, 0]] }] },
    { measurements: [{ ...measurement, type: 'volume', points: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], cellSize: 1, base: 0 }] },
  ]) assert.throws(() => validateTilesView({ ...view, ...patch }));
});
