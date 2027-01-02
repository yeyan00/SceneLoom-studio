import assert from "node:assert/strict";
import path from "node:path";
import { promises as fs } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { chromium } from "@playwright/test";
import { createPotreeFixture } from "../fixtures/generate.mjs";
import { projectRoot } from "../helpers/server.mjs";

const home = path.join(
  projectRoot,
  "test-results",
  `interaction-recovery-${Date.now()}`,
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
const source = await createPotreeFixture(path.join(home, "cloud"));
let native;
async function launch() {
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
  native = { child, exited };
  for (let i = 0; i < 100; i++) {
    try {
      native.browser = await chromium.connectOverCDP(
        `http://127.0.0.1:${port}`,
      );
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  assert.ok(native.browser, "Native startup failed");
  const context = native.browser.contexts()[0],
    page = context.pages()[0];
  native.page = page;
  await page.waitForSelector(".ribbon");
  await page.locator(".language-picker select").selectOption("zh-CN");
  const origin = new URL(page.url()).origin;
  native.api = async (url, data) => {
    const response = await context.request.fetch(origin + "/api" + url, {
      method: data ? "POST" : "GET",
      data,
    });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  native.ribbon = (name) =>
    page.locator(".ribbon").getByRole("button", { name, exact: true });
  native.selected = async () => {
    const after = Date.now() + 150;
    await page.waitForFunction((after) => {
      const d = JSON.parse(
        document.querySelector("canvas")?.dataset.diagnostics || "{}",
      );
      return d.sampledAt > after && d.settled && d.loading === 0;
    }, after);
    return page
      .locator("canvas")
      .evaluate((c) => JSON.parse(c.dataset.diagnostics).selectedPoints);
  };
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
      JSON.parse(document.querySelector("canvas")?.dataset.diagnostics || "{}")
        .visiblePoints > 0,
  );
  return native;
}
function requestClose() {
  const ps =
    "$ErrorActionPreference='Stop'; Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class RecoveryClose { [DllImport(\"user32.dll\")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); }'; $h=(Get-Process -Id " +
    native.child.pid +
    ").MainWindowHandle; [void][RecoveryClose]::PostMessage($h,0x0010,[IntPtr]::Zero,[IntPtr]::Zero)";
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", ps],
    { windowsHide: true, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
}
async function ended() {
  const result = await Promise.race([
    native.exited.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 10000).unref()),
  ]);
  assert.equal(result, true, "Native close did not finish");
  await native.browser.close().catch(() => {});
}
async function save() {
  await native.ribbon("保存工程").click();
  await native.page.waitForFunction(
    () =>
      document.querySelector('[data-testid="save-state"]')?.textContent ===
      "已保存",
  );
}
try {
  await launch();
  const page = native.page;
  await page.keyboard.press("r");
  const box = await page.getByTestId("view-main").boundingBox();
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7, {
    steps: 6,
  });
  await page.mouse.up();
  await page.keyboard.press("b");
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.5, {
    steps: 12,
  });
  await page.mouse.up();
  const selected = await native.selected();
  assert.ok(selected > 0);
  let recovered;
  for (let i = 0; i < 50; i++) {
    recovered = (await native.api("/open", { path: source })).dataset;
    if (recovered.session.interaction?.past.length === 2) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(recovered.session.interaction?.past.length, 2);
  // Terminate the native process without WM_CLOSE, flush or a save callback.
  native.child.kill();
  await native.exited;
  await native.browser.close().catch(() => {});
  await launch();
  assert.equal(
    await native.selected(),
    selected,
    "Crash recovery lost selection",
  );
  assert.equal(
    await native.page.getByTestId("operation-count").textContent(),
    "0",
  );
  assert.equal(await native.ribbon("应用分类").isEnabled(), true);
  requestClose();
  let dialog = native.page.getByRole("dialog", {
    name: "保存工程后关闭",
    exact: true,
  });
  await dialog.waitFor();
  assert.equal(
    await dialog.getByLabel("项目文件路径", { exact: true }).count(),
    0,
  );
  assert.equal(
    await dialog
      .getByRole("button", { name: "保存并关闭", exact: true })
      .isEnabled(),
    true,
  );
  await dialog.getByRole("button", { name: "保存并关闭", exact: true }).click();
  await ended();
  await launch();
  assert.equal(
    await native.selected(),
    selected,
    "Save-and-close lost pending selection",
  );
  requestClose();
  await ended(); // Saved selection must not force another close prompt.
  await launch();
  await native.ribbon("应用分类").click();
  await save();
  await native.ribbon("撤销").click();
  assert.equal(
    await native.selected(),
    selected,
    "Undo should restore the saved application selection",
  );
  requestClose();
  dialog = native.page.getByRole("dialog", {
    name: "保存工程后关闭",
    exact: true,
  });
  await dialog.waitFor();
  await dialog
    .getByRole("button", { name: "放弃修改并关闭", exact: true })
    .click();
  await ended();
  await launch();
  assert.equal(
    await native.page.getByTestId("operation-count").textContent(),
    "1",
  );
  assert.equal(
    await native.page.locator(".selection-action-bar").count(),
    0,
    "Discard restored an unwanted recovery selection",
  );
  await native.ribbon("撤销").click();
  assert.equal(await native.selected(), selected);
  await native.page.waitForFunction(async id => {
    const session = await (await fetch(`/api/datasets/${id}/session`)).json();
    return session.cursor === 0 && !!session.interaction?.selection;
  }, recovered.id);
  await native.ribbon("重做").click();
  await native.page.waitForFunction(
    () =>
      document.querySelector('[data-testid="save-state"]')?.textContent ===
      "已保存",
  );
  requestClose();
  await ended();
  await launch();
  const clean = (await native.api('/open', {path:source})).dataset;
  assert.equal(clean.recovered, false, 'Closing immediately after redo revived the undone state');
  assert.equal(clean.session.cursor, 1);
  // Another writer owns the latest recovery. Neither Save nor Discard in
  // this window may replace it. Explicit discard must still allow exit.
  const external = await native.api(`/datasets/${clean.id}/session`, {
    ...clean.session, baseToken:clean.editToken,
    workspace:{...clean.session.workspace, navigationMode:'local'},
  });
  await native.ribbon('撤销').click();
  requestClose();
  dialog = native.page.getByRole('dialog', {name:'保存工程后关闭'});
  await dialog.getByRole('button', {name:'保存并关闭'}).click();
  await native.page.locator('.error').filter({hasText:'其他会话'}).waitFor();
  assert.equal(native.child.exitCode, null);
  await dialog.getByRole('button', {name:'放弃修改并关闭'}).click();
  await ended();
  await launch();
  const latest = (await native.api('/open', {path:source})).dataset;
  assert.equal(latest.recovered, true);
  assert.equal(latest.session.workspace.navigationMode, 'local');
  assert.equal(latest.session.cursor, 1);
  assert.ok(latest.editToken === external.editToken || latest.session.updatedAt >= external.updatedAt);
  requestClose();
  await native.page.getByRole('button', {name:'放弃修改并关闭'}).click();
  await ended();
  console.log(
    JSON.stringify({
      passed: true,
      abruptNativeCrashRecovery: true,
      savePendingAndClose: true,
      savedSelectionClosesWithoutPrompt: true,
      discardRestoresSavePoint: true,
      savedHistoryUndoRedo: true,
      quickCloseAfterRedo: true,
      staleWindowExitPreservesNewerRecovery: true,
      artifacts: home,
    }),
  );
} catch (error) {
  await native?.page
    ?.screenshot({ path: path.join(home, "failure.png") })
    .catch(() => {});
  throw error;
} finally {
  await native?.browser?.close().catch(() => {});
  if (native?.child.exitCode === null) {
    native.child.kill();
    await native.exited;
  }
}
