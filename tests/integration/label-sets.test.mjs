import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { startTestServer } from "../helpers/server.mjs";
import { createForestFixture } from "../fixtures/generate.mjs";
import { lasLabelSet } from "../../shared/label-sets.mjs";

const definition = () => ({
  id: "building-is-two",
  name: "Project standard A",
  version: 1,
  classes: [
    {
      id: 2,
      name: "Building",
      aliases: ["建筑"],
      semantic: "building",
      color: "#ff0000",
    },
    {
      id: 42,
      name: "Ground",
      aliases: ["地面"],
      semantic: "ground",
      color: "#00ff00",
    },
    {
      id: 5,
      name: "Trees",
      aliases: ["树木"],
      semantic: "vegetation",
      color: "#0000ff",
    },
  ],
});
test('save and recovery preserve labels split inside UTF-8 characters', async () => {
  const service = await startTestServer();
  try {
    const source = await createForestFixture(path.join(service.home, 'cloud'));
    const {dataset} = await service.api('/open', {path:source});
    let baseToken = dataset.editToken;
    for (const route of ['save', 'session']) {
      const labelSet = definition();
      labelSet.classes[1].name = '地面📍' + route;
      const bytes = Buffer.from(JSON.stringify({baseToken,sourceRevision:dataset.revision,
        workspace:{region:null}, labelSet, operations:[], cursor:0}));
      const first = bytes.indexOf('建筑') + 1, second = bytes.indexOf('📍') + 2;
      assert.ok(first > 1 && second > first);
      async function* chunks() {
        yield bytes.subarray(0,first);
        await new Promise(resolve => setTimeout(resolve,50));
        yield bytes.subarray(first,second);
        await new Promise(resolve => setTimeout(resolve,50));
        yield bytes.subarray(second);
      }
      const response = await fetch(`${service.url}/api/datasets/${dataset.id}/${route}`, {
        method:'POST', body:chunks(), duplex:'half', headers:{'Content-Type':'application/json'},
      });
      const result = await response.json();
      assert.ok(response.ok, result.error);
      baseToken = result.editToken;
      const saved = (await service.api('/open', {path:source})).dataset.session.labelSet;
      assert.deepEqual(saved.classes.find(c => c.id === 2).aliases, ['建筑']);
      assert.equal(saved.classes.find(c => c.id === 42).name, '地面📍' + route);
    }
  } finally { await service.close(); }
});
test("label library CRUD, revision conflicts and project snapshots survive packaging without library", async () => {
  const service = await startTestServer();
  try {
    const builtin = (await service.api("/label-sets")).labelSets[0];
    assert.equal(builtin.id, lasLabelSet().id);
    await assert.rejects(() =>
      service.api("/label-sets", {
        action: "delete",
        id: builtin.id,
        expectedVersion: 1,
      }),
    );
    const first = await service.api("/label-sets", {
      action: "save",
      labelSet: definition(),
      expectedVersion: 0,
    });
    assert.equal(first.labelSet.version, 1);
    const concurrent = await Promise.allSettled(
      [1, 2].map((n) =>
        service.api("/label-sets", {
          action: "save",
          labelSet: { ...first.labelSet, name: "Revision " + n },
          expectedVersion: 1,
        }),
      ),
    );
    assert.equal(concurrent.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(concurrent.filter((r) => r.status === "rejected").length, 1);
    const folder = await createForestFixture(path.join(service.home, "points"));
    const original = await readFile(path.join(folder, "octree.bin"));
    const { dataset: ds } = await service.api("/open", { path: folder });
    const state = {
      ...ds.session,
      sourceRevision: ds.revision,
      labelSet: first.labelSet,
      classes: first.labelSet.classes,
    };
    const saved = await service.api(`/datasets/${ds.id}/save`, { ...state, baseToken:ds.editToken });
    const modified = structuredClone(first.labelSet);
    modified.classes[0].aliases.push("roof");
    modified.version = 2;
    await service.api(`/datasets/${ds.id}/session`, {
      ...state, baseToken:saved.editToken,
      labelSet: modified,
      classes: modified.classes,
    });
    const recovered = (await service.api("/open", { path: ds.projectPath }))
      .dataset;
    assert.equal(recovered.recovered, true);
    assert.ok(recovered.session.labelSet.classes[0].aliases.includes("roof"));
    await service.api(`/datasets/${ds.id}/save`, { ...state, baseToken:recovered.editToken });
    const backup = await service.api(`/datasets/${ds.id}/backup`, {
      directory: path.join(service.home, "portable"),
    });
    await service.api("/label-sets", {
      action: "delete",
      id: first.labelSet.id,
      expectedVersion: 2,
    });
    const packed = (await service.api("/open", { path: backup.path })).dataset;
    assert.deepEqual(packed.session.labelSet, first.labelSet);
    assert.equal((await service.api("/label-sets")).labelSets.length, 1);
    assert.deepEqual(await readFile(path.join(folder, "octree.bin")), original);
    await assert.rejects(() =>
      service.api(`/datasets/${ds.id}/save`, { ...state, classes: [] }),
    );
    // Current source class 2 means building in this standard; no ground-42
    // points exist, so auto mode must estimate rather than use class 2.
  } finally {
    await service.close();
  }
});
