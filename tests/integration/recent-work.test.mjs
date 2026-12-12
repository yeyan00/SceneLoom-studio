import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFile, writeFile, unlink } from "node:fs/promises";
import { startTestServer } from "../helpers/server.mjs";

test("recent work persists, deduplicates, caps history and retains missing paths", async () => {
  const service = await startTestServer();
  const post = async (value) => {
    const response = await fetch(service.url + "/api/recent-work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(value),
    });
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  try {
    const file = path.join(service.home, "data.las");
    await writeFile(file, "fixture");
    for (let i = 0; i < 12; i++)
      await post({
        action: "remember",
        group: "data",
        path: path.join(service.home, `${i}.las`),
        type: "pointcloud",
      });
    let state = await post({
      action: "remember",
      group: "data",
      path: file,
      type: "pointcloud",
    });
    assert.equal(state.data.length, 10);
    assert.equal(state.data[0].missing, false);
    state = await post({
      action: "remember",
      group: "data",
      path: file,
      type: "pointcloud",
    });
    assert.equal(state.data.length, 10);
    await unlink(file);
    state = await (await fetch(service.url + "/api/recent-work")).json();
    assert.equal(state.data[0].missing, true);
    await post({
      action: "workspace",
      resources: [{ type: "pointcloud", path: file }],
      activePath: file,
    });
    const disk = JSON.parse(
      await readFile(path.join(service.home, "state/recent-work.json"), "utf8"),
    );
    assert.equal(disk.workspace.activePath, file);
    state = await post({ action: "clear", group: "data" });
    assert.equal(state.data.length, 0);
    assert.equal(state.workspace.resources.length, 1);
  } finally {
    await service.close();
  }
});
