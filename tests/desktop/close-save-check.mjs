import assert from "node:assert/strict";
import path from "node:path";
import { promises as fs } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import net from "node:net";
import { chromium } from "@playwright/test";
import { createPotreeFixture } from "../fixtures/generate.mjs";
import { projectRoot } from "../helpers/server.mjs";

// Stage current JS with the unchanged native launcher; do not rebuild/overwrite release files.
const home = path.join(
  projectRoot,
  "test-results",
  `native-close-${Date.now()}`,
);
const executable = path.join(home, "SceneLoom.exe");
await fs.mkdir(path.join(home, "runtime"), { recursive: true });
const candidates = [
  "src-tauri/target/x86_64-pc-windows-msvc/release/sceneloom-studio.exe",
  "release/SceneLoom-Studio-0.1.1-win-x64/SceneLoom.exe",
];
let launcher;
for (const file of candidates)
  if (
    await fs.access(path.join(projectRoot, file)).then(
      () => true,
      () => false,
    )
  ) {
    launcher = file;
    break;
  }
assert.ok(
  launcher,
  "Native launcher missing; build the desktop application first",
);
await fs.copyFile(path.join(projectRoot, launcher), executable);
await fs.copyFile(process.execPath, path.join(home, "runtime/node.exe"));
for (const folder of ["server", "shared", "dist"])
  await fs.cp(path.join(projectRoot, folder), path.join(home, "app", folder), {
    recursive: true,
  });
await fs.writeFile(
  path.join(home, "app/package.json"),
  JSON.stringify({ type: "module" }),
);
const a = await createPotreeFixture(path.join(home, "fixtures", "a"));
const b = await createPotreeFixture(path.join(home, "fixtures", "b"));
const destination = path.join(home, "saved.sceneloom.json");
const portServer = net.createServer();
await new Promise((resolve) => portServer.listen(0, "127.0.0.1", resolve));
const port = portServer.address().port;
await new Promise((resolve) => portServer.close(resolve));
const child = spawn(executable, ["--test-cdp-port", String(port)], {
  cwd: home,
  windowsHide: true,
  stdio: "ignore",
});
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
  assert.ok(browser, "Native CDP startup failed");
  const context = browser.contexts()[0];
  page = context.pages()[0];
  await page.waitForSelector(".ribbon");
  await page.locator(".language-picker select").selectOption("zh-CN");
  const ribbon = (name) =>
    page.locator(".ribbon").getByRole("button", { name, exact: true });
  const settle = () =>
    page.waitForFunction(() => {
      const d = JSON.parse(
        document.querySelector("canvas")?.dataset.diagnostics || "{}",
      );
      return d.settled && d.loading === 0 && d.visiblePoints > 0;
    });
  const open = async (source) => {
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
    await settle();
  };
  const draw = async () => {
    await page
      .locator(".workspace-tools")
      .getByRole("button", { name: "矩形工具", exact: true })
      .click();
    const box = await page.getByTestId("view-main").boundingBox();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7, {
      steps: 8,
    });
    await page.mouse.up();
    await page.locator(".selection-action-bar").waitFor();
  };
  const nativeClose = () => {
    const ps =
      "$ErrorActionPreference='Stop'; Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class CloseTest { [DllImport(\"user32.dll\")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); }'; $h = (Get-Process -Id " +
      child.pid +
      ").MainWindowHandle; if ($h -eq 0) { throw 'Native window not found' }; [void][CloseTest]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)";
    const result = spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", ps],
      { windowsHide: true, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
  };
  await open(a);
  await draw();
  nativeClose();
  let dialog = page.getByRole("dialog", {
    name: "保存工程后关闭",
    exact: true,
  });
  await dialog.waitFor();
  assert.equal(
    await dialog
      .getByRole("button", { name: "保存并关闭", exact: true })
      .isDisabled(),
    false,
  );
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(child.exitCode, null);
  await ribbon("应用分类").click();
  await settle();
  await open(b);
  await draw();
  await ribbon("应用分类").click();
  await settle();
  nativeClose();
  dialog = page.getByRole("dialog", { name: "保存工程后关闭", exact: true });
  await dialog.waitFor();
  await dialog.getByLabel("项目文件路径", { exact: true }).fill(destination);
  await page.route(
    "**/api/project-collection",
    (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Simulated close save failure" }),
      }),
    { times: 1 },
  );
  await dialog.getByRole("button", { name: "保存并关闭", exact: true }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: "Simulated close save failure" })
    .waitFor();
  assert.equal(child.exitCode, null, "Save failure closed the native process");
  await page.screenshot({
    path: path.join(home, "save-failure-stays-open.png"),
  });
  await dialog.getByRole("button", { name: "保存并关闭", exact: true }).click();
  await Promise.race([
    exited,
    new Promise((_, reject) =>
      setTimeout(
        () => reject(Error("Native window did not close after save")),
        20000,
      ),
    ),
  ]);
  const collection = JSON.parse(await fs.readFile(destination, "utf8"));
  assert.equal(collection.resources.length, 2);
  for (const resource of collection.resources) {
    const entryFile = path.resolve(path.dirname(destination), resource.path);
    const entry = JSON.parse(await fs.readFile(entryFile, "utf8"));
    const db = new DatabaseSync(
      path.resolve(path.dirname(entryFile), entry.database),
      { readOnly: true },
    );
    try {
      const row = db
        .prepare(
          "SELECT payload_json FROM snapshots JOIN sessions ON snapshots.id=sessions.saved_snapshot_id WHERE sessions.dataset_id=?",
        )
        .get(entry.dataset.id);
      assert.ok(row, "Dataset was not explicitly saved before closing");
      assert.equal(JSON.parse(row.payload_json).cursor, 1);
    } finally {
      db.close();
    }
  }
  console.log(
    JSON.stringify({
      passed: true,
      nativeClose: true,
      pendingSelectionSaveEnabled: true,
      cancel: true,
      failureKeepsOpen: true,
      inactiveAndActiveDatasetsSaved: 2,
      artifacts: home,
    }),
  );
} catch (e) {
  await page
    ?.screenshot({ path: path.join(home, "failure.png") })
    .catch(() => {});
  throw e;
} finally {
  await browser?.close().catch(() => {});
  if (child.exitCode === null) {
    child.kill();
    await exited;
  }
}
