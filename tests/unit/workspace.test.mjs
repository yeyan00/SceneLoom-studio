import test from "node:test";
import assert from "node:assert/strict";
import { validateWorkspace } from "../../shared/workspace.mjs";

test("navigation modes accept legacy workspaces and reject unsupported saved values", () => {
  assert.doesNotThrow(() => validateWorkspace(undefined));
  const legacy = { single: true, maximized: "main" };
  assert.doesNotThrow(() => validateWorkspace(legacy));
  assert.equal(Object.hasOwn(legacy, "navigationMode"), false);
  for (const navigationMode of ["orbit", "local"]) {
    const restored = JSON.parse(JSON.stringify({ ...legacy, navigationMode }));
    assert.doesNotThrow(() => validateWorkspace(restored));
    assert.equal(restored.navigationMode, navigationMode);
  }
  for (const navigationMode of ["fly", "", null, false, 0, [], {}]) {
    assert.throws(() => validateWorkspace({ navigationMode }), /无效的浏览模式/);
  }
});
