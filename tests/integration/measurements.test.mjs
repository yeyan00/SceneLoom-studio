import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startTestServer } from "../helpers/server.mjs";
import { createForestFixture } from "../fixtures/generate.mjs";
test("measurement volume scans all LOD nodes, excludes deletions and persists with its dataset", async () => {
  const service = await startTestServer({ checkBuild: false });
  try {
    const source = await createForestFixture(path.join(service.home, "forest"));
    const { dataset: ds } = await service.api("/open", { path: source });
    const m = {
      id: "volume-test",
      type: "volume",
      name: "Forest surface",
      visible: true,
      points: [
        [-1, -1, 0],
        [50, -1, 0],
        [50, 50, 0],
        [-1, 50, 0],
      ],
      base: 0,
      cellSize: 2,
    };
    const request = {
      measurement: m,
      sourceRevision: ds.revision,
      operations: [],
    };
    const { result } = await service.api(
      `/datasets/${ds.id}/measure-volume`,
      request,
    );
    assert.equal(result.scannedPoints, ds.metadata.points);
    assert.equal(result.nodes, 2);
    assert.ok(result.cut > 0);
    assert.ok(result.coverage > 0 && result.coverage <= 1);
    const all = {
      kind: "screen",
      matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      polygon: [
        [-100, -100],
        [100, -100],
        [100, 100],
        [-100, 100],
      ],
    };
    // A huge orthographic clip also admits all Z values after scaling.
    all.matrix = [0.001, 0, 0, 0, 0, 0.001, 0, 0, 0, 0, 0.001, 0, 0, 0, 0, 1];
    await assert.rejects(() =>
      service.api(`/datasets/${ds.id}/measure-volume`, {
        ...request,
        operations: [
          {
            id: "delete-all",
            type: "delete",
            selection: all,
            invert: false,
            scope: null,
          },
        ],
      }),
    );
    const session = {
      ...ds.session,
      sourceRevision: ds.revision,
      operations: [],
      cursor: 0,
      workspace: {
        region: null,
        measurementUnit: "m",
        measurements: [{ ...m, result }],
      },
    };
    await service.api(`/datasets/${ds.id}/save`, { ...session, baseToken:ds.editToken });
    const reopened = await service.api("/open", { path: ds.projectPath });
    assert.deepEqual(
      reopened.dataset.session.workspace.measurements,
      session.workspace.measurements,
    );
    assert.equal(reopened.dataset.session.workspace.measurementUnit, "m");
  } finally {
    await service.close();
  }
});
