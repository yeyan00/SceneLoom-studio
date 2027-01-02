import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startTestServer } from "../helpers/server.mjs";
import { createForestFixture } from "../fixtures/generate.mjs";
import { defaultRenderStyle } from "../../shared/render-style.mjs";
test("render style survives recovery/save/reopen and filtered commands retain their categories", async () => {
  const service = await startTestServer({ checkBuild: false });
  try {
    const source = await createForestFixture(path.join(service.home, "render-forest"));
    const { dataset: ds } = await service.api("/open", { path: source });
    const style = defaultRenderStyle();
    style.mode = "intensity"; style.hiddenClasses = [2,5];
    style.channels.height = { min: 112, max: 125, gamma: 1.75, ramp: "turbo", reverse: true };
    const session = { ...ds.session, sourceRevision: ds.revision, operations: [], cursor: 0, workspace: { renderStyle: style } };
    await service.api(`/datasets/${ds.id}/session`, { ...session, baseToken:ds.editToken });
    let opened = await service.api("/open", { path: source });
    assert.equal(opened.dataset.recovered, true);
    assert.deepEqual(opened.dataset.session.workspace.renderStyle, style);
    await service.api(`/datasets/${ds.id}/save`, { ...session, baseToken:opened.dataset.editToken });
    opened = await service.api("/open", { path: ds.projectPath });
    assert.equal(opened.dataset.recovered, false);
    assert.deepEqual(opened.dataset.session.workspace.renderStyle, style);
    const bad = structuredClone(session); bad.workspace.renderStyle.channels.height.min = 1000;
    await assert.rejects(service.api(`/datasets/${ds.id}/save`, bad));
    const points = [[-1,-1,0],[50,-1,0],[50,50,0],[-1,50,0]];
    const measurement = { id: "filtered-volume", type: "volume", name: "Ground", visible: true, points, base: 0, cellSize: 2, hiddenClasses: [5] };
    const { result: ground } = await service.api(`/datasets/${ds.id}/measure-volume`, { sourceRevision: ds.revision, operations: [], measurement });
    const { result: full } = await service.api(`/datasets/${ds.id}/measure-volume`, { sourceRevision: ds.revision, operations: [], measurement: { ...measurement, hiddenClasses: [] } });
    assert.ok(full.cut > ground.cut);
  } finally { await service.close(); }
});
