import test from "node:test";
import assert from "node:assert/strict";
import {
  interactionHistoryReducer as reduce,
  serializeInteraction,
} from "../../shared/interaction-history.mjs";
import {
  historyTimeline,
  savedHistoryPosition,
  historyEventLabel,
} from "../../shared/history-timeline.mjs";
import { editSignature } from "../../shared/history.mjs";

const selection = (n) => ({
  kind: "screen",
  matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  polygon: [
    [0, 0],
    [n, 0],
    [n, n],
  ],
});
const snapshot = (state) =>
  editSignature({ ...state, interaction: serializeInteraction(state) });
test("history jumps match sequential undo and redo for selections, classification and deletions", () => {
  let state = reduce({}, { type: "reset" });
  state = reduce(state, {
    type: "select",
    value: selection(1),
    label: "矩形选择",
  });
  state = reduce(state, {
    type: "commit",
    command: { type: "classify", category: 2 },
    clearSelection: true,
  });
  state = reduce(state, {
    type: "select",
    value: selection(2),
    label: "画刷选择",
  });
  state = reduce(state, {
    type: "commit",
    command: { type: "delete" },
    clearSelection: true,
  });
  const saved = snapshot(state);
  for (let target = 0; target <= 4; target++) {
    let expected = state;
    for (let i = 4; i > target; i--)
      expected = reduce(expected, { type: "undo" });
    const actual = reduce(state, { type: "jump", position: target });
    assert.deepEqual(actual, expected);
    assert.equal(savedHistoryPosition(historyTimeline(actual), saved), 4);
    assert.deepEqual(reduce(actual, { type: "jump", position: 4 }), state);
  }
  let branch = reduce(state, { type: "jump", position: 2 });
  branch = reduce(branch, { type: "select", value: selection(3) });
  assert.equal(savedHistoryPosition(historyTimeline(branch), saved), null);
  assert.equal(branch.future.length, 0);
  assert.equal(
    historyEventLabel(historyTimeline(state).events[3], (s) => s),
    "删除选中点",
  );
});

test("save markers survive selection DAG serialization and legacy command jumps", () => {
  let state = reduce(
    {},
    {
      type: "reset",
      operations: [{ type: "delete" }, { type: "classify", category: 2 }],
      cursor: 1,
    },
  );
  const saved = snapshot(state);
  const timeline = historyTimeline(state);
  assert.equal(timeline.position, 1);
  assert.equal(timeline.events.length, 2);
  assert.equal(
    savedHistoryPosition(
      historyTimeline(reduce(state, { type: "jump", position: 0 })),
      saved,
    ),
    1,
  );
  state = reduce(state, { type: "select", value: selection(1) });
  state = reduce(state, {
    type: "select",
    value: { kind: "union", children: [state.selection, selection(2)] },
  });
  assert.equal(
    savedHistoryPosition(historyTimeline(state), snapshot(state)),
    3,
  );
  assert.equal(reduce(state, { type: "jump", position: -1 }), state);
});

test("large timelines jump directly and retain every recoverable event", () => {
  const a = selection(1),
    b = selection(2);
  const events = Array.from({ length: 10000 }, (_, i) => ({
    kind: "selection",
    before: i ? (i % 2 ? a : b) : null,
    after: i % 2 ? b : a,
    beforeInvert: false,
    afterInvert: false,
  }));
  const state = {
    operations: [],
    cursor: 0,
    past: events,
    future: [],
    selection: b,
    invert: false,
  };
  const start = performance.now();
  const first = reduce(state, { type: "jump", position: 0 });
  const last = reduce(first, { type: "jump", position: 10000 });
  assert.deepEqual(last, state);
  assert.ok(
    performance.now() - start < 1000,
    "jump should process a timeline in one pass",
  );
});
