import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportMeasurements, geoJSONAvailable } from '../../shared/measurement-export.mjs';
import { validateWorkspace } from '../../shared/workspace.mjs';
import { validateTilesView } from '../../shared/tiles-view.mjs';
import { editSignature } from '../../shared/history.mjs';
const make = (type, points) => ({ id: type, name: '样地,"A"\n测量', type, points, visible: false });
const measurements = [
  make('point', [[.1234567890123, 2, 3]]),
  make('distance', [[0, 0, 0], [3, 4, 12]]),
  make('polyline', [[0, 0, 0], [3, 0, 0], [3, 4, 0]]),
  make('height', [[0, 0, 2], [1, 0, 7]]),
  make('angle', [[1, 0, 0], [0, 0, 0], [0, 1, 0]]),
  make('area', [[0, 0, 0], [0, 3, 0], [4, 3, 0], [4, 0, 0]]),
  { ...make('volume', [[0, 0, 0], [1, 0, 0], [0, 1, 0]]), base: 2, cellSize: .5,
    result: { fill: 1, cut: 3, net: 2, sampledArea: .5, gridArea: 1, coverage: .5, method: 'highest-point-grid' } },
];
const options = { measurements, unit: 'm', context: { origin: [1000000, 2000000, 100], name: '样地' } };
const json = options => JSON.parse(exportMeasurements(options).content);

test('measurement JSON preserves raw records, precision, offsets, all geometry types and volume snapshots', () => {
  const before = structuredClone(measurements);
  const result = json(options);
  assert.equal(result.format, 'SceneLoomMeasurements');
  assert.equal(result.version, 1);
  assert.equal(result.source.crs, null);
  assert.equal(result.measurements.length, 7);
  const [point, distance, polyline, height, angle, area, volume] = result.measurements;
  assert.deepEqual(point.points, measurements[0].points);
  assert.deepEqual(point.sourcePoints, [[1000000.1234567890123, 2000002, 103]]);
  assert.equal(point.visible, false);
  assert.equal(point.geometry.type, 'Point');
  assert.equal(distance.values.length, 13);
  assert.equal(polyline.values.length, 7);
  assert.equal(height.values.height, 5);
  assert.equal(angle.values.angle, 90);
  assert.equal(area.values.area, 12);
  assert.equal(area.geometry.coordinates[0].length, 5);
  assert.deepEqual(area.geometry.coordinates[0][0], area.geometry.coordinates[0].at(-1));
  assert.equal(volume.sourceBase, 102);
  assert.deepEqual(volume.result, measurements.at(-1).result);
  assert.deepEqual(measurements, before);
  assert.equal(exportMeasurements(options).filename, '样地-measurements.json');
});

test('CSV exports quote Unicode, commas, quotes and line breaks; vertices retain source precision', () => {
  const result = exportMeasurements({ ...options, format: 'csv' });
  assert.ok(result.content.startsWith('\ufeffid,name,'));
  assert.ok(result.content.includes('"样地,""A""\n测量"'));
  assert.ok(result.content.includes('POINT Z (1000000.1234567891 2000002 103)'));
  assert.ok(result.content.includes('POLYGON Z (('));
  assert.ok(result.content.includes('LINESTRING Z ('));
  const vertices = exportMeasurements({ ...options, measurements: [measurements[1]], format: 'vertices' });
  assert.equal(vertices.filename, '样地-measurements-vertices.csv');
  assert.ok(vertices.content.includes('vertex_index,x,y,z'));
  assert.ok(vertices.content.includes(',1,1000000,2000000,100\r\n'));
  assert.ok(vertices.content.includes(',2,1000003,2000004,112\r\n'));
});

test('GeoJSON transforms projected coordinates, closes and orients polygons, preserving original Z and metrics', () => {
  assert.equal(geoJSONAvailable(''), false);
  assert.equal(geoJSONAvailable('EPSG:999999'), false);
  assert.equal(geoJSONAvailable('EPSG:3857'), true);
  const result = JSON.parse(exportMeasurements({ ...options, crs: 'EPSG:3857', format: 'geojson' }).content);
  assert.equal(result.type, 'FeatureCollection');
  assert.equal(result.features.length, 7);
  const point = result.features[0];
  assert.ok(Math.abs(point.geometry.coordinates[0] - 8.983153946) < 1e-7);
  assert.equal(point.geometry.coordinates.length, 2);
  assert.equal(point.properties.source_points[0][2], 103);
  assert.equal(result.features[1].properties.values.length, 13);
  const ring = result.features[5].geometry.coordinates[0];
  const signed = ring.slice(1).reduce((sum, p, i) => sum + ring[i][0] * p[1] - p[0] * ring[i][1], 0);
  assert.ok(signed > 0);
  assert.deepEqual(ring[0], ring.at(-1));
  assert.equal(result.features[6].properties.result.net, 2);
  assert.ok(!('crs' in result));
});

test('Tiles ENU frame restores ECEF and GeoJSON ellipsoidal height', () => {
  const context = { type: 'tiles', origin: [6378137, 0, 0], basis: [0, 1, 0, 0, 0, 1, 1, 0, 0], measurementAxes: 'local-east-north-up' };
  const input = { measurements: [make('point', [[0, 0, 25]])], context, crs: 'EPSG:4978' };
  assert.deepEqual(json(input).measurements[0].sourcePoints, [[6378162, 0, 0]]);
  const output = JSON.parse(exportMeasurements({ ...input, format: 'geojson' }).content);
  assert.deepEqual(output.features[0].geometry.coordinates, [0, 0, 25]);
  assert.equal(output.sceneloom.geometryHeight, 'WGS84-ellipsoidal-meters');
});

test('invalid/unknown CRS never creates false GeoJSON; unknown coordinates still export JSON/CSV', () => {
  assert.throws(() => exportMeasurements({ ...options, format: 'geojson' }));
  assert.throws(() => exportMeasurements({ ...options, crs: 'EPSG:999999', format: 'geojson' }));
  assert.throws(() => exportMeasurements({ measurements: [make('point', [[181, 95, 0]])], crs: 'EPSG:4326', format: 'geojson' }));
  assert.throws(() => exportMeasurements({ measurements: [make('distance', [[179, 0, 0], [-179, 0, 0]])], crs: 'EPSG:4326', format: 'geojson' }));
  assert.throws(() => exportMeasurements({ measurements: [] }));
  assert.throws(() => exportMeasurements({ ...options, context: { origin: [NaN, 0, 0] } }));
  assert.equal(json({ ...options, crs: 'local site' }).source.crs, 'local site');
});

test('coordinate settings validate and participate in project dirty state and tiles persistence', () => {
  validateWorkspace({ measurementCrs: 'EPSG:3857' });
  assert.throws(() => validateWorkspace({ measurementCrs: {} }));
  assert.throws(() => validateWorkspace({ measurementCrs: 'x'.repeat(8193) }));
  const base = { operations: [], cursor: 0, classes: [] };
  assert.notEqual(editSignature(base), editSignature({ ...base, workspace: { measurementCrs: 'EPSG:3857' } }));
  assert.notEqual(editSignature(base), editSignature({ ...base, workspace: { measurementCrs: '' } }));
  assert.equal(validateTilesView({ position: [1, 2, 3], target: [0, 0, 0], measurementCrs: 'EPSG:4978' }).measurementCrs, 'EPSG:4978');
});
