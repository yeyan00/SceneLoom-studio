import test from "node:test";
import assert from "node:assert/strict";
import {
  measurementValues,
  createVolumeGrid,
  validateBoundary,
  sourceMeasurementUnit,
} from "../../shared/measurements.mjs";
import { validateWorkspace } from "../../shared/workspace.mjs";
import { editSignature } from "../../shared/history.mjs";
test("measurement geometry uses spatial distance, signed Z height, vertex angle and horizontal polygon area", () => {
  assert.equal(
    measurementValues("distance", [
      [0, 0, 0],
      [3, 4, 12],
    ]).length,
    13,
  );
  assert.equal(
    measurementValues("height", [
      [1, 2, 9],
      [20, 40, 4],
    ]).height,
    -5,
  );
  assert.equal(
    measurementValues("angle", [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
    ]).angle,
    90,
  );
  assert.equal(
    measurementValues("polyline", [
      [0, 0, 0],
      [3, 0, 0],
      [3, 4, 0],
    ]).length,
    7,
  );
  assert.equal(
    measurementValues("area", [
      [1000000, 2000000, 5],
      [1000004, 2000000, 8],
      [1000004, 2000003, 10],
      [1000000, 2000003, 0],
    ]).area,
    12,
  );
  assert.throws(() =>
    validateBoundary([
      [0, 0, 0],
      [3, 3, 0],
      [0, 3, 0],
      [3, 0, 0],
    ]),
  );
  assert.throws(() =>
    measurementValues("angle", [
      [0, 0, 0],
      [0, 0, 0],
      [1, 0, 0],
    ]),
  );
});
test("volume integrates highest cells against datum, reports holes and refuses unbounded allocations", () => {
  const boundary = [
    [0, 0, 0],
    [2, 0, 0],
    [2, 2, 0],
    [0, 2, 0],
  ];
  const grid = createVolumeGrid(boundary, 1, 10);
  grid.add(0.2, 0.2, 12);
  grid.add(0.2, 0.2, 11);
  grid.add(1.2, 0.2, 8);
  grid.add(0.2, 1.2, 13);
  grid.add(5, 5, 999);
  const r = grid.finish();
  assert.equal(r.cut, 5);
  assert.equal(r.fill, 2);
  assert.equal(r.net, 3);
  assert.equal(r.coverage, 0.75);
  assert.equal(r.sampledArea, 3);
  assert.throws(() => createVolumeGrid(boundary, 0.00001, 0));
  assert.throws(() => createVolumeGrid(boundary, 1, 0).finish());
});
test("measurement edits participate in dirty signatures and workspace validation", () => {
  assert.equal(sourceMeasurementUnit({ units: "metres" }), "m");
  assert.equal(sourceMeasurementUnit({ units: "feet" }), "ft");
  assert.equal(sourceMeasurementUnit({ units: "degrees" }), "raw");
  const m = {
    id: "a",
    name: "distance",
    visible: true,
    type: "distance",
    points: [
      [0, 0, 0],
      [1, 0, 0],
    ],
  };
  validateWorkspace({ measurements: [m], measurementUnit: "m" });
  assert.throws(() =>
    validateWorkspace({ measurements: [{ ...m, points: [[NaN, 0, 0]] }] }),
  );
  assert.throws(() => validateWorkspace({ measurements: [m, m] }));
  const base = { operations: [], cursor: 0, classes: [] };
  assert.notEqual(
    editSignature(base),
    editSignature({ ...base, workspace: { measurements: [m] } }),
  );
});
