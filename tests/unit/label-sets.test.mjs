import test from "node:test";
import assert from "node:assert/strict";
import {
  lasLabelSet,
  validateLabelSet,
  validateLabelSession,
  labelSetForSession,
  matchesClass,
} from "../../shared/label-sets.mjs";
import { editSignature } from "../../shared/history.mjs";

export const custom = () => ({
  id: "project-standard",
  name: "Custom project",
  version: 1,
  classes: [
    {
      id: 2,
      name: "Building",
      aliases: ["建筑", "house"],
      color: "#dfb6a1",
      semantic: "building",
    },
    {
      id: 42,
      name: "Terrain",
      aliases: ["地面"],
      color: "#cbb08b",
      semantic: "ground",
    },
    {
      id: 5,
      name: "Canopy",
      aliases: ["树冠"],
      color: "#24764c",
      semantic: "vegetation",
    },
  ],
});
test("LAS R15 labels are named in English, alias searchable, reserved flags not class meanings", () => {
  const standard = lasLabelSet();
  validateLabelSet(standard);
  assert.equal(standard.classes[0].name, "Created, never classified");
  assert.equal(standard.classes[1].name, "Unclassified");
  assert.equal(standard.classes.find((c) => c.id === 8).reserved, true);
  assert.equal(standard.classes.find((c) => c.id === 12).semantic, "none");
  assert.ok(matchesClass(standard.classes[2], "地面"));
  assert.ok(matchesClass(standard.classes[2], "GROUND"));
  assert.ok(matchesClass(standard.classes[2], "2"));
  const clone = lasLabelSet();
  clone.classes[2].name = "House";
  assert.throws(() => validateLabelSet(clone), /只读/);
  validateLabelSet({
    classes: standard.classes,
    version: standard.version,
    name: standard.name,
    id: standard.id,
    standard: standard.standard,
  });
  const duplicate = custom();
  duplicate.classes.push({ ...duplicate.classes[0] });
  assert.throws(() => validateLabelSet(duplicate));
  const mismatch = { labelSet: custom(), classes: lasLabelSet().classes };
  assert.throws(() => validateLabelSession(mismatch));
});
test("custom and legacy IDs never imply semantic meaning; project snapshots and dirty state include aliases", () => {
  const set = custom();
  validateLabelSet(set);
  const legacy = labelSetForSession({
    classes: [{ id: 2, name: "Ground", color: "#000000" }],
  });
  assert.equal(labelSetForSession().id, lasLabelSet().id);
  const input = {
    labelSet: set,
    classes: set.classes,
    operations: [],
    cursor: 0,
  };
  const initial = editSignature(input);
  set.classes[0].aliases.push("roof");
  assert.notEqual(editSignature(input), initial);
  const copy = labelSetForSession({ labelSet: set });
  set.name = "Changed template";
  assert.equal(copy.name, "Custom project");
});
