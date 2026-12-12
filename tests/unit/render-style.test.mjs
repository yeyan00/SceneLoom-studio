import test from "node:test";
import assert from "node:assert/strict";
import { decode, edit, brushPreview } from "../../src/pointcloud/worker.js";
import { defaultRenderStyle, validateRenderStyle, resolveRenderStyle, mappedRange, modeAvailable, rampGradient } from "../../shared/render-style.mjs";
import { evaluatePoint, validateOperation } from "../../shared/edits.mjs";
import { editSignature } from "../../shared/history.mjs";
import { validateWorkspace } from "../../shared/workspace.mjs";

test("scalar decode preserves uint16 intensity and sub-second GPS detail at a large epoch", () => {
  const metadata = { scale: [0.01, 0.01, 0.01], attributes: [
    { name: "position", size: 12 },
    { name: "intensity", size: 2, numElements: 1, type: "uint16", min: [0], max: [65535] },
    { name: "gps-time", size: 8, numElements: 1, type: "double", min: [1e9], max: [1e9 + 1] },
  ] };
  const bytes = new ArrayBuffer(44), view = new DataView(bytes);
  for (let i = 0; i < 2; i++) {
    view.setInt32(i * 22 + 8, 1234, true);
    view.setUint16(i * 22 + 12, i ? 65535 : 1024, true);
    view.setFloat64(i * 22 + 14, 1e9 + i * 0.001, true);
  }
  const result = decode(bytes, metadata, 2);
  assert.deepEqual([...result.intensity], [1024, 65535]);
  assert.equal(result.time[0], 0);
  assert.ok(Math.abs(result.time[1] - 0.001) < 1e-7);
  assert.ok(Math.abs(result.positions[2] - 12.34) < 1e-5);
  assert.equal(modeAvailable(metadata, "rgb"), false);
  assert.equal(modeAvailable(metadata, "time"), true);
});

test("render settings validate constant ranges, reject corrupt bounds and join project signatures", () => {
  const style = defaultRenderStyle();
  validateRenderStyle(style);
  style.channels.height.min = style.channels.height.max = -50;
  validateWorkspace({ renderStyle: style });
  assert.deepEqual(mappedRange(style, {}, "height"), [-50, -50]);
  for (const change of [
    (s) => s.hiddenClasses.push(256),
    (s) => s.channels.height.min = 51,
    (s) => s.channels.time.gamma = Infinity,
    (s) => s.channels.height.ramp = "bad",
    (s) => s.channels.time.min = 0,
  ]) {
    const invalid = structuredClone(style); change(invalid);
    assert.throws(() => validateRenderStyle(invalid));
  }
  const old = { operations: [], cursor: 0, classes: [] };
  assert.notEqual(editSignature(old), editSignature({ ...old, workspace: { renderStyle: style } }));
  assert.equal(resolveRenderStyle({ ...style, mode: "time" }, { attributes: [{ name: "position" }] }).mode, "height");
});

test("new render defaults preserve existing project choices and legend gamma changes midtones", () => {
  const defaults = resolveRenderStyle();
  assert.equal(defaults.pointSize, 3);
  assert.equal(defaults.channels.height.ramp, "turbo");
  const saved = defaultRenderStyle();
  saved.pointSize = 2; saved.channels.height.ramp = "terrain";
  assert.equal(resolveRenderStyle(saved).pointSize, 2);
  assert.equal(resolveRenderStyle(saved).channels.height.ramp, "terrain");
  const colors = (gamma, reverse = false) => [...rampGradient({ ramp: "gray", gamma, reverse }).matchAll(/rgb\((\d+),(\d+),(\d+)\)/g)].map((m) => Number(m[1]));
  const normal = colors(1), bright = colors(2), reverse = colors(2, true);
  assert.equal(normal[0], 0); assert.equal(normal[255], 255);
  assert.ok(bright[128] > normal[128]);
  assert.equal(reverse[0], 255); assert.equal(reverse[255], 0);
  assert.ok(Math.abs(reverse[128] + bright[128] - 255) <= 1);
});

const all = { id: "filtered", type: "classify", category: 7, invert: false,
  hiddenClasses: [5], selection: { kind: "screen", matrix: [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1], polygon: [[-1,-1],[1,-1],[1,1],[-1,1]] } };
test("frozen class filters evaluate the effective category at each history step, including inverted selection", () => {
  validateOperation(all);
  const first = { ...all, id: "first", category: 5, hiddenClasses: [] };
  assert.equal(evaluatePoint(0, 0, 0, 2, [first, all]).category, 5);
  assert.equal(evaluatePoint(0, 0, 0, 2, [all]).category, 7);
  assert.equal(evaluatePoint(0, 0, 0, 5, [{ ...all, type: "delete" }]).deleted, false);
  assert.equal(evaluatePoint(2, 0, 0, 5, [{ ...all, type: "delete", invert: true }]).deleted, false);
  const positions = new Float32Array([0,0,0, .2,0,0]), categories = new Uint8Array([2,5]);
  const result = edit(positions, categories, [all]);
  assert.deepEqual([...result.effective], [7,5]);
  const restored = edit(positions, categories, []);
  assert.deepEqual([...restored.effective], [2,5]);
  // Incremental brush preview must use the same filter as confirmed history.
  const brush = { ...all, selection: { kind: "brush", version: 1, matrix: all.selection.matrix, viewport: [100,100], samples: [[50,50,40]] } };
  const preview = brushPreview({ positions, categories }, restored, brush, "[]", null);
  assert.deepEqual([...preview.effective], [7,5]);
});
