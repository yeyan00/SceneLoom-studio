import assert from "node:assert/strict";
import path from "node:path";
import { promises as fs } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync, backup } from "node:sqlite";
import net from "node:net";
import { chromium } from "@playwright/test";
import { createPotreeFixture } from "../fixtures/generate.mjs";
import { projectRoot } from "../helpers/server.mjs";

const home = path.join(
  projectRoot,
  "test-results",
  `undo-save-close-${Date.now()}`,
);
await fs.mkdir(path.join(home, "runtime"), { recursive: true });
await fs.copyFile(
  path.join(projectRoot, "src-tauri/target/x86_64-pc-windows-msvc/release/sceneloom-studio.exe"),
  path.join(home, "SceneLoom.exe"),
);
await fs.copyFile(process.execPath, path.join(home, "runtime/node.exe"));
for (const folder of ["server", "shared", "dist"])
  await fs.cp(path.join(projectRoot, folder), path.join(home, "app", folder), {
    recursive: true,
  });
await fs.writeFile(path.join(home, "app/package.json"), '{"type":"module"}');
let source;
if (process.env.SCENELOOM_TEST_PROJECT) {
  const original = path.resolve(process.env.SCENELOOM_TEST_PROJECT);
  const entry = JSON.parse(
    await fs.readFile(path.join(original, "project.sceneloom.json"), "utf8"),
  );
  const copy = path.join(home, "project-copy");
  await fs.mkdir(copy);
  const db = new DatabaseSync(path.join(original, entry.database), {
    readOnly: true,
  });
  try {
    await backup(db, path.join(copy, "project.db"));
  } finally {
    db.close();
  }
  entry.database = "project.db";
  entry.dataset.source = path.resolve(original, entry.dataset.source);
  if (entry.originalSource?.path)
    entry.originalSource.path = path.resolve(
      original,
      entry.originalSource.path,
    );
  source = path.join(copy, "project.sceneloom.json");
  await fs.writeFile(source, JSON.stringify(entry));
} else source = await createPotreeFixture(path.join(home, "cloud"));

let savedEntry;
for (let round = 0; round < 2; round++) {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  const child = spawn(
    path.join(home, "SceneLoom.exe"),
    ["--test-cdp-port", String(port)],
    { cwd: home, windowsHide: true, stdio: "ignore" },
  );
  const exited = new Promise((resolve) => child.once("exit", resolve));
  let browser, page;
  try {
    for (let i = 0; i < 100; i++) {
      try {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
    assert.ok(browser, "Native startup failed");
    const context = browser.contexts()[0];
    page = context.pages()[0];
    await page.waitForSelector(".ribbon");
    await page.locator(".language-picker select").selectOption("zh-CN");
    const origin = new URL(page.url()).origin;
    const api = async (url, data) => {
      const response = await context.request.fetch(origin + "/api" + url, {
        method: data ? "POST" : "GET",
        data,
      });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    if (!round && !process.env.SCENELOOM_TEST_PROJECT) {
      const { dataset } = await api("/open", { path: source });
      const matrix = [
        0.025, 0, 0, 0, 0, 0.025, 0, 0, 0, 0, 0.05, 0, -0.8, -0.8, -0.4, 1,
      ];
      const rectangle = {
        kind: "screen",
        matrix,
        polygon: [
          [-0.8, -0.8],
          [0.8, -0.8],
          [0.8, 0.8],
          [-0.8, 0.8],
        ],
      };
      const brush = {
        kind: "brush",
        version: 1,
        matrix,
        viewport: [500, 500],
        samples: [
          [150, 100, 12],
          [150, 400, 24],
        ],
      };
      await api(`/datasets/${dataset.id}/save`, {
        ...dataset.session, baseToken: dataset.editToken,
        sourceRevision: dataset.revision,
        operations: [brush, rectangle, rectangle].map((selection, i) => ({
          id: "persisted-" + i,
          type: "classify",
          category: 6,
          invert: false,
          selection,
        })),
        cursor: 3,
      });
    }
    await page
      .locator(".quick")
      .getByRole("button", { name: "打开", exact: true })
      .click();
    await page.getByLabel("数据路径", { exact: true }).fill(source);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "打开", exact: true })
      .click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.waitForFunction(
      () =>
        JSON.parse(
          document.querySelector("canvas[data-diagnostics]")?.dataset
            .diagnostics || "{}",
        ).visiblePoints > 0,
      null,
      { timeout: 90000 },
    );
    const ribbon = (name) =>
      page.locator(".ribbon").getByRole("button", { name, exact: true });
    let cursor = Number(
      await page.getByTestId("operation-count").textContent(),
    );
    if (!round) {
      if (!cursor) {
        // The supplied project may already have been saved after undoing all edits.
        for (let i = 0; i < 3 && (await ribbon("重做").isEnabled()); i++)
          await ribbon("重做").click();
        cursor = Number(
          await page.getByTestId("operation-count").textContent(),
        );
      }
      assert.ok(cursor > 0, "Fixture needs persisted edits to undo");
      for (let i = 0; i < cursor; i++) await ribbon("撤销").click();
      await page
        .getByTestId("operation-count")
        .filter({ hasText: /^0$/ })
        .waitFor({ state: "attached" });
    } else {
      assert.equal(cursor, 0, "Saved undo cursor was not restored");
      assert.equal(
        await ribbon("重做").isEnabled(),
        true,
        "Saving lost the redo history",
      );
      await ribbon("重做").click();
      await page
        .getByTestId("operation-count")
        .filter({ hasText: /^1$/ })
        .waitFor({ state: "attached" });
      await ribbon("撤销").click();
    }
    assert.equal(
      await page.locator(".selection-action-bar").count(),
      0,
      "Persisted undo unexpectedly restored a pending selection",
    );
    await ribbon("保存工程").click();
    await page
      .getByTestId("save-state")
      .filter({ hasText: /^已保存$/ })
      .waitFor({ state: "attached" });
    assert.equal(
      await ribbon("重做").isEnabled(),
      true,
      "Save should preserve redo",
    );
    const session = (await api("/open", { path: source })).dataset;
    savedEntry = session.projectPath;
    assert.equal(session.session.cursor, 0);
    assert.ok(session.session.operations.length > 0);
    const ps =
      "$ErrorActionPreference='Stop'; Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class UndoCloseTest { [DllImport(\"user32.dll\")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); }'; $h=(Get-Process -Id " +
      child.pid +
      ").MainWindowHandle; [void][UndoCloseTest]::PostMessage($h,0x0010,[IntPtr]::Zero,[IntPtr]::Zero)";
    const result = spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", ps],
      { windowsHide: true, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    const outcome = await Promise.race([
      exited.then(() => "closed"),
      page
        .getByRole("dialog", { name: "保存工程后关闭", exact: true })
        .waitFor()
        .then(() => "prompted")
        .catch(() => exited.then(() => "closed")),
      new Promise((resolve) =>
        setTimeout(() => resolve("timeout"), 15000).unref(),
      ),
    ]);
    assert.equal(
      outcome,
      "closed",
      "Saving an undone standalone project still prompted on native close",
    );
  } catch (error) {
    await page
      ?.screenshot({ path: path.join(home, `failure-${round}.png`) })
      .catch(() => {});
    throw error;
  } finally {
    await browser?.close().catch(() => {});
    if (child.exitCode === null) {
      child.kill();
      await exited;
    }
  }
}
const entry = JSON.parse(await fs.readFile(savedEntry, "utf8"));
const db = new DatabaseSync(
  path.resolve(path.dirname(savedEntry), entry.database),
  { readOnly: true },
);
try {
  const row = db
    .prepare(
      "SELECT payload_json FROM snapshots JOIN sessions ON snapshots.id=sessions.saved_snapshot_id WHERE sessions.dataset_id=?",
    )
    .get(entry.dataset.id);
  assert.equal(JSON.parse(row.payload_json).cursor, 0);
} finally {
  db.close();
}
console.log(
  JSON.stringify({
    passed: true,
    nativeCloseWithoutPrompt: true,
    savedUndoAndReopenedRedo: true,
    originalProjectUnchanged: !!process.env.SCENELOOM_TEST_PROJECT,
    artifacts: home,
  }),
);
