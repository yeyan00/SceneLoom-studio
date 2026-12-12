import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import { openProject, closeProjects } from "../../server/project-store.mjs";
import {
  interactionHistoryReducer as reduce,
  serializeInteraction,
} from "../../shared/interaction-history.mjs";

test("database recovery, explicit save, discard and reopen preserve selections, history branches and save point", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sceneloom-interaction-"));
  const options = {
    stateDir: root,
    id: "history",
    folder: path.join(root, "source"),
    revision: "v1",
    metadata: { points: 10 },
    projectDirectory: path.join(root, "project"),
  };
  const rectangle = {
    kind: "screen",
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    polygon: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  };
  const snapshot = (state) => ({
    operations: state.operations,
    cursor: state.cursor,
    interaction: serializeInteraction(state),
  });
  let state = reduce({}, { type: "reset", operations: [], cursor: 0 });
  try {
    let store = await openProject(options);
    store.save(snapshot(state), true);
    state = reduce(state, {
      type: "select",
      value: rectangle,
      label: "矩形选择",
    });
    store.save(snapshot(state), false);
    closeProjects();
    store = await openProject(options);
    let loaded = store.load();
    assert.equal(
      loaded.recovered,
      true,
      "Selection-only changes must trigger recovery",
    );
    state = reduce({}, { type: "reset", ...loaded.session });
    assert.deepEqual(state.selection, rectangle);
    assert.equal(state.past.length, 1);
    state = reduce(state, {
      type: "commit",
      command: {
        id: "classify",
        type: "classify",
        category: 2,
        selection: rectangle,
      },
      clearSelection: true,
    });
    store.save(snapshot(state), true);
    closeProjects();
    store = await openProject(options);
    loaded = store.load();
    assert.equal(loaded.recovered, false);
    state = reduce({}, { type: "reset", ...loaded.session });
    state = reduce(state, { type: "undo" });
    assert.deepEqual(state.selection, rectangle);
    assert.equal(state.cursor, 0);
    store.save(snapshot(state), false);
    const restored = store.discardRecovery();
    assert.equal(restored.recovered, false);
    assert.equal(restored.session.cursor, 1);
    state = reduce({}, { type: "reset", ...restored.session });
    assert.equal(state.selection, null);
    state = reduce(state, { type: "undo" });
    store.save(snapshot(state), true);
    state = reduce(state, { type: "redo" });
    store.save(snapshot(state), false);
    store.discardRecovery();
    closeProjects();
    store = await openProject(options);
    loaded = store.load();
    assert.equal(loaded.recovered, false);
    state = reduce({}, { type: "reset", ...loaded.session });
    assert.equal(state.cursor, 0);
    assert.deepEqual(state.selection, rectangle);
    assert.equal(
      state.future.length,
      1,
      "Save/discard must retain the saved redo branch",
    );
    assert.equal(reduce(state, { type: "redo" }).cursor, 1);
    const invalid = snapshot(state);
    invalid.interaction.selection = 1000;
    assert.throws(() => store.save(invalid, false));
    assert.equal(
      store.load().recovered,
      false,
      "Rejected payload must not overwrite saved/recovery state",
    );
  } finally {
    closeProjects();
    await rm(root, { recursive: true, force: true });
  }
});
