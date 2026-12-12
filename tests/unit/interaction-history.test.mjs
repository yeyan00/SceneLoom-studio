import test from "node:test";
import assert from "node:assert/strict";
import { interactionHistoryReducer as reduce } from "../../shared/interaction-history.mjs";
import {
  serializeInteraction,
  restoreInteraction,
} from "../../shared/interaction-history.mjs";
import { editSignature } from "../../shared/history.mjs";

const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const rectangle = {
  kind: "screen",
  matrix,
  polygon: [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ],
};
const polygon = {
  kind: "screen",
  matrix,
  polygon: [
    [0, 0],
    [1, 0],
    [0, 1],
  ],
};
const brush = {
  kind: "brush",
  version: 1,
  matrix,
  viewport: [500, 500],
  samples: [
    [50, 50, 12],
    [90, 90, 12],
  ],
};
const roundtrip = (state) =>
  reduce(
    {},
    {
      type: "reset",
      operations: structuredClone(state.operations),
      cursor: state.cursor,
      interaction: JSON.parse(JSON.stringify(serializeInteraction(state))),
    },
  );

test("persisted selection and edit events survive every undo/redo position and retain the save point", () => {
  let state = reduce({}, { type: "reset", operations: [], cursor: 0 });
  const expected = [];
  for (const [leaf, label] of [
    [rectangle, "矩形选择"],
    [polygon, "多边形选择"],
    [brush, "画刷选择"],
  ]) {
    state = reduce(state, {
      type: "select",
      value: state.selection
        ? { kind: "union", children: [state.selection, leaf] }
        : leaf,
      label,
    });
    expected.push(state.selection);
  }
  state = roundtrip(state);
  assert.deepEqual(state.selection, expected[2]);
  assert.equal(
    serializeInteraction(state).nodes.length,
    5,
    "Shared subexpressions should be stored once",
  );
  state = reduce(state, {
    type: "commit",
    command: {
      id: "classify",
      type: "classify",
      category: 2,
      selection: state.selection,
    },
    clearSelection: true,
  });
  const saved = editSignature({
    ...state,
    interaction: serializeInteraction(state),
  });
  state = roundtrip(state);
  state = reduce(state, { type: "undo" });
  assert.equal(state.cursor, 0);
  assert.deepEqual(state.selection, expected[2]);
  assert.notEqual(
    editSignature({ ...state, interaction: serializeInteraction(state) }),
    saved,
  );
  state = roundtrip(state);
  for (let i = 1; i >= -1; i--) {
    state = roundtrip(reduce(state, { type: "undo" }));
    assert.deepEqual(state.selection, expected[i] || null);
    assert.equal(state.cursor, 0);
  }
  for (const selected of expected) {
    state = roundtrip(reduce(state, { type: "redo" }));
    assert.deepEqual(state.selection, selected);
  }
  state = roundtrip(reduce(state, { type: "redo" }));
  assert.equal(state.selection, null);
  assert.equal(
    editSignature({ ...state, interaction: serializeInteraction(state) }),
    saved,
  );
  state = roundtrip(reduce(state, { type: "undo" }));
  state = roundtrip(reduce(state, { type: "select", value: rectangle }));
  assert.equal(state.future.length, 0);
  assert.equal(
    state.operations.length,
    0,
    "New selection must invalidate the undone application branch",
  );
});

test("persisted inversion and classification/deletion events remain atomic; corrupt graphs and timelines are rejected", () => {
  for (const type of ["delete", "classify"]) {
    let state = reduce({}, { type: "reset", operations: [], cursor: 0 });
    state = reduce(state, { type: "select", value: rectangle });
    state = reduce(state, { type: "invert", value: true });
    state = reduce(state, {
      type: "commit",
      command: { id: type, type },
      clearSelection: true,
    });
    state = roundtrip(reduce(roundtrip(state), { type: "undo" }));
    assert.deepEqual(state.selection, rectangle);
    assert.equal(state.invert, true);
    state = roundtrip(reduce(state, { type: "undo" }));
    assert.equal(state.invert, false);
    state = roundtrip(reduce(state, { type: "redo" }));
    state = roundtrip(reduce(state, { type: "redo" }));
    assert.equal(state.cursor, 1);
    assert.equal(state.invert, false);
    const encoded = serializeInteraction(state);
    assert.throws(() =>
      restoreInteraction(
        { ...encoded, version: 9 },
        state.operations,
        state.cursor,
      ),
    );
    assert.throws(() =>
      restoreInteraction(
        { ...encoded, selection: 99999 },
        state.operations,
        state.cursor,
      ),
    );
    assert.throws(() =>
      restoreInteraction(
        { ...encoded, selection: 0 },
        state.operations,
        state.cursor,
      ),
    );
    assert.throws(() => restoreInteraction(encoded, state.operations, 0));
    assert.throws(() =>
      restoreInteraction(
        { ...encoded, nodes: [{ kind: "union", children: [0, 0] }] },
        state.operations,
        state.cursor,
      ),
    );
  }
});

test("mixed selections and applied edits share chronological undo/redo, including persisted brush edits", () => {
  let state = reduce(
    {},
    { type: "reset", operations: [{ id: "old-brush" }], cursor: 1 },
  );
  const rect = {
    kind: "screen",
    polygon: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  };
  const polygon = {
    kind: "union",
    children: [
      rect,
      {
        kind: "screen",
        polygon: [
          [0, 0],
          [1, 0],
          [0, 1],
        ],
      },
    ],
  };
  const mixed = {
    kind: "union",
    children: [polygon, { kind: "brush", samples: [[2, 2, 3]] }],
  };
  for (const selection of [rect, polygon, mixed])
    state = reduce(state, { type: "select", value: selection });
  assert.equal(state.cursor, 1);
  for (const expected of [polygon, rect, null]) {
    state = reduce(state, { type: "undo" });
    assert.equal(state.selection, expected);
    assert.equal(state.cursor, 1);
  }
  state = reduce(state, { type: "undo" });
  assert.equal(state.cursor, 0);
  state = reduce(state, { type: "redo" });
  assert.equal(state.cursor, 1);
  for (const expected of [rect, polygon, mixed]) {
    state = reduce(state, { type: "redo" });
    assert.equal(state.selection, expected);
  }
  state = reduce(state, {
    type: "commit",
    command: { id: "apply", type: "classify" },
    clearSelection: true,
  });
  assert.equal(state.selection, null);
  assert.equal(state.cursor, 2);
  state = reduce(state, { type: "undo" });
  assert.equal(state.selection, mixed);
  assert.equal(state.cursor, 1);
  state = reduce(state, { type: "undo" });
  assert.equal(state.selection, polygon);
  assert.equal(state.cursor, 1);
  state = reduce(state, { type: "redo" });
  state = reduce(state, { type: "redo" });
  assert.equal(state.selection, null);
  assert.equal(state.cursor, 2);
});

test("selection inversion, branch edits, deletion and classification remain atomic", () => {
  let state = reduce({}, { type: "reset", operations: [], cursor: 0 });
  const selection = { kind: "brush" };
  state = reduce(state, { type: "select", value: selection });
  state = reduce(state, { type: "invert", value: true });
  state = reduce(state, {
    type: "commit",
    command: { id: "delete", type: "delete" },
    clearSelection: true,
  });
  assert.equal(state.invert, false);
  state = reduce(state, { type: "undo" });
  assert.equal(state.invert, true);
  assert.equal(state.selection, selection);
  state = reduce(state, { type: "undo" });
  assert.equal(state.invert, false);
  state = reduce(state, {
    type: "commit",
    command: { id: "class", type: "classify" },
    clearSelection: true,
  });
  assert.deepEqual(
    state.operations.map((o) => o.id),
    ["class"],
  );
  assert.equal(state.future.length, 0);
  state = reduce(state, { type: "undo" });
  assert.equal(state.selection, selection);
  state = reduce(state, { type: "redo" });
  assert.equal(state.selection, null);
  state = reduce(state, {
    type: "reset",
    operations: state.operations,
    cursor: 1,
  });
  assert.equal(state.past.length, 0);
  assert.equal(state.selection, null);
});
