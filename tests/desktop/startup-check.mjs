import { promises as fs } from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';

// Small startup-only deployment: no algorithm/model copies or test point clouds.
const root = path.resolve(import.meta.dirname, '../..');
const home = path.join(root, 'test-results', `startup-desktop-${Date.now()}`);
await fs.mkdir(path.join(home, 'runtime'), { recursive: true });
await fs.copyFile(path.join(root, 'src-tauri/target/x86_64-pc-windows-msvc/release/sceneloom-studio.exe'), path.join(home, 'SceneLoom.exe'));
for (const name of ['dist', 'server', 'shared'])
  await fs.cp(path.join(root, name), path.join(home, 'app', name), { recursive: true });
await fs.writeFile(path.join(home, 'app/package.json'), '{"type":"module"}');
const report = { passed: false, checks: [] };
let child, browser, page, origin;
async function start() {
  const listener = net.createServer(); await new Promise(r => listener.listen(0, '127.0.0.1', r));
  const port = listener.address().port; await new Promise(r => listener.close(r));
  child = spawn(path.join(home, 'SceneLoom.exe'), ['--test-cdp-port', String(port)], { cwd: home, stdio: 'ignore' });
  for (let i = 0; i < 150; i++) {
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; }
    catch { if (child.exitCode !== null) throw Error('Desktop exited'); await new Promise(r => setTimeout(r,100)); }
  }
  assert.ok(browser, 'WebView2 unavailable');
  for (let i = 0; i < 100; i++) {
    page = browser.contexts()[0].pages()[0];
    if (page) return;
    await new Promise(r => setTimeout(r, 50));
  }
  throw Error('Startup window unavailable');
}
async function stop() {
  if (page && child?.exitCode === null) {
    for (let i = 0; i < 20; i++) {
      try {
        await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:window|destroy', { label: 'main' }));
        break;
      } catch (error) {
        if (page.isClosed() || child.exitCode !== null) break;
        if (i === 19) throw error;
        await new Promise(r => setTimeout(r, 100));
      }
    }
  }
  await browser?.close().catch(() => {}); browser = null; page = null;
  if (child?.exitCode === null) await Promise.race([new Promise(r => child.once('exit', r)),new Promise((_,reject) => setTimeout(() => reject(Error('Desktop did not exit')),10000).unref())]);
}
try {
  // Missing Node must produce a useful local screen instead of a modal/blank window.
  await start();
  await page.locator('#startup-shell[data-error]').waitFor();
  assert.ok(page.url().includes('/startup.html'));
  assert.equal(await page.locator('.startup-retry').isVisible(), true);
  await page.screenshot({ path: path.join(home, 'startup-error.png') });
  report.checks.push('native startup page paints before backend; missing runtime shows inline error');
  await fs.copyFile(process.execPath, path.join(home, 'runtime/node.exe'));
  await page.locator('.startup-retry').click();
  await page.waitForURL('http://127.0.0.1:*/**');
  origin = new URL(page.url()).origin;
  await page.locator('.welcome').waitFor();
  await page.locator('#startup-shell').waitFor({ state: 'detached' });
  assert.equal((await fetch(origin + '/api/settings')).status, 403);
  await page.screenshot({ path: path.join(home, 'startup-ready.png') });
  report.checks.push('retry starts authenticated backend and opens the workspace');
  await stop();
  await assert.rejects(fetch(origin + '/api/settings'));
  report.checks.push('closing main window shuts down backend');
  await start();
  // Close during startup/navigation, before waiting for React or status checks.
  await stop();
  report.checks.push('closing during startup exits cleanly');
  report.passed = true;
} finally {
  await stop().catch(() => { child?.kill(); });
  await fs.writeFile(path.join(home, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ home, ...report }, null, 2));
}
