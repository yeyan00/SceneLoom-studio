import { spawn, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { createPotreeFixture, createLasFixture, createForestFixture } from '../fixtures/generate.mjs';
import { createGaussianFixture } from '../fixtures/gaussian.mjs';
import { createTilesFixture } from '../fixtures/tiles.mjs';
import { lasLabelSet } from '../../shared/label-sets.mjs';
import { scanPotree } from '../../server/potree-reader.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const artifacts = path.join(root, 'test-results', `desktop-${Date.now()}`);
const extracted = path.join(artifacts, '绿色版 portable');
await fs.mkdir(extracted, { recursive: true });
const version = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version;
const { readBranding } = await import('../../scripts/branding.mjs');
const branding = await readBranding();
const portable = path.join(root, 'release', `${branding.packagePrefix}-${version}-win-x64`);
const fromZip = process.argv.includes('--zip');
if (fromZip) {
  const zip = portable + '.zip';
  const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const quote = s => "'" + s.replaceAll("'", "''") + "'";
  const result = spawnSync(ps, ['-NoProfile', '-Command', `Expand-Archive -LiteralPath ${quote(zip)} -DestinationPath ${quote(extracted)} -Force`], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
} else {
  // Relocate program files only; never copy persistent settings or WebView2 caches.
  for (const name of [branding.executable, 'app', 'runtime', 'licenses', 'tools', 'engine', 'algorithms', 'README.txt', 'build-info.json'])
    await fs.cp(path.join(portable, name), path.join(extracted, name), { recursive: true });
}
const server = net.createServer();
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
await new Promise(r => server.close(r));
const child = spawn(path.join(extracted, branding.executable), ['--test-cdp-port', String(port)], { cwd: extracted, windowsHide: true, env: { ...process.env, PATH: path.join(process.env.SystemRoot, 'System32') } });
let browser, serviceUrl;
const report = { passed: false, source: portable + (fromZip ? '.zip' : ''), extracted, checks: [] };
try {
  for (let i = 0; i < 120; i++) {
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; } catch { await new Promise(r => setTimeout(r, 500)); }
  }
  assert.ok(browser, 'WebView2 CDP unavailable');
  const context = browser.contexts()[0];
  let page;
  for (let i = 0; i < 60; i++) {
    page = context.pages().find(p => p.url().startsWith('http://127.0.0.1:'));
    if (page) break;
    await new Promise(r => setTimeout(r, 500));
  }
  assert.ok(page, 'Desktop webview unavailable');
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => document.querySelector('.ribbon'));
  assert.equal(await page.title(), branding.title);
  const nativeTitle = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:window|title', { label: 'main' }));
  assert.equal(nativeTitle, branding.title);
  await page.locator('.language-picker select').selectOption('en');
  assert.equal(await page.title(), branding.title);
  await page.locator('.language-picker select').selectOption('zh-CN');
  const buildInfo = JSON.parse(await fs.readFile(path.join(extracted, 'build-info.json'), 'utf8'));
  const csfManifest = JSON.parse(await fs.readFile(path.join(extracted, 'algorithms/pointcloud.csf/algorithm.json'), 'utf8'));
  assert.equal(csfManifest.id, 'pointcloud.csf');
  await fs.access(path.join(extracted, 'algorithms/pointcloud.csf', csfManifest.entrypoints['win32-x64']));
  await fs.access(path.join(extracted, 'algorithms/pointcloud.csf/licenses/CSF-APACHE-2.0.txt'));
  await assert.rejects(fs.access(path.join(extracted, 'app/node_modules')));
  assert.equal(buildInfo.branding.name, branding.name);
  report.checks.push('configured executable name, native title and bilingual document title agree');
  serviceUrl = new URL(page.url()).origin;
  assert.equal((await fetch(serviceUrl + '/api/settings')).status, 403);
  assert.ok(await page.evaluate(() => !!window.__TAURI_INTERNALS__));
  report.checks.push('relocated Chinese/spaced path; bundled Node; authenticated local backend; native Tauri webview');
  const api = async (url, body) => {
    const r = await context.request.fetch(serviceUrl + '/api' + url, { method: body ? 'POST' : 'GET', data: body });
    assert.equal(r.status(), 200, await r.text()); return r.json();
  };
  const fixtures = path.join(artifacts, 'external-data');
  await fs.mkdir(fixtures, { recursive: true });
  const invalidProject = path.join(fixtures, 'invalid.sceneloom.json');
  await fs.writeFile(invalidProject, '{}');
  await page.locator('.language-picker select').selectOption('en');
  await page.locator('.ribbon').getByRole('button', { name: 'Open data', exact: true }).click();
  await page.getByLabel('Data path', { exact: true }).fill(invalidProject);
  await page.getByRole('dialog').getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'Invalid project file' }).waitFor();
  await page.locator('.language-picker select').selectOption('zh-CN');
  await page.getByRole('alert').filter({ hasText: '无效的工程文件' }).waitFor();
  await page.getByRole('button', { name: '关闭错误', exact: true }).click();
  await page.getByRole('button', { name: '关闭对话框', exact: true }).click();
  report.checks.push('backend project error translates into English and updates when switching to Chinese');
  const potree = await createPotreeFixture(path.join(fixtures, 'potree'));
  const gs = await createGaussianFixture(path.join(fixtures, 'gaussian.ply'));
  const tiles = process.env.SCENELOOM_TEST_TILES || await createTilesFixture(path.join(fixtures, 'tiles'));
  const tilesName = path.basename(tiles.endsWith('.json') ? path.dirname(tiles) : tiles);
  for (const source of [potree, gs, tiles]) await api('/open', { path: source });
  await page.reload();
  await page.locator('.language-picker select').selectOption('en');
  for (const source of [gs, tiles]) {
    await page.getByRole('button', { name: 'Open data', exact: true }).first().click();
    await page.getByRole('dialog').getByLabel('Data path', { exact: true }).fill(source);
    await page.getByRole('dialog').getByRole('button', { name: 'Open', exact: true }).click();
  }
  await page.locator('.left-panel').waitFor({ state: 'visible' });
  assert.equal(await page.getByTestId('pointcloud-classes').isVisible(), false);
  await page.getByRole('tab', { name: /gaussian\.ply/ }).click();
  assert.ok(await page.locator('.left-panel').isVisible(), 'GS hid project explorer');
  assert.equal(await page.getByTestId('pointcloud-classes').isVisible(), false);
  await page.waitForFunction(() => JSON.parse(document.querySelector('.gaussian-viewport')?.dataset.diagnostics || '{}').ready, null, { timeout: 60000 });
  report.gaussian = await page.locator('.gaussian-viewport').evaluate(e => JSON.parse(e.dataset.diagnostics));
  await page.screenshot({ path: path.join(artifacts, 'gaussian.png') });
  const textureErrors = [];
  page.on('console', m => { if (m.type() === 'error') textureErrors.push(m.text()); });
  await page.getByRole('tab', { name: new RegExp(tilesName) }).click();
  assert.ok(await page.locator('.left-panel').isVisible(), 'Tiles hid project explorer');
  assert.equal(await page.getByTestId('pointcloud-classes').isVisible(), false);
  await page.waitForFunction(() => JSON.parse(document.querySelector('.tiles-viewport')?.dataset.diagnostics || '{}').triangles > 0, null, { timeout: 30000 });
  if (process.env.SCENELOOM_TEST_TILES) await page.waitForTimeout(8000);
  report.tiles = await page.locator('.tiles-viewport').evaluate(e => JSON.parse(e.dataset.diagnostics));
  assert.deepEqual(textureErrors, []);
  await page.screenshot({ path: path.join(artifacts, 'tiles.png') });
  await page.getByRole('tab').first().click();
  await page.locator('.language-picker select').selectOption('en');
  await page.getByRole('button', { name: 'Open data', exact: true }).click();
  await page.getByRole('button', { name: 'Choose file', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Choose data directory', exact: true }).waitFor();
  await page.getByLabel('Data path', { exact: true }).fill(potree);
  await page.getByRole('dialog').getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('canvas[data-diagnostics]')].some(e => JSON.parse(e.dataset.diagnostics || '{}').visiblePoints > 0), null, { timeout: 30000 });
  assert.equal(await page.getByTestId('pointcloud-classes').isVisible(), false);
  await page.getByRole('button', { name: 'Point cloud', exact: true }).click();
  await page.locator('[title="Open point cloud classification panel"]').click();
  assert.ok(await page.getByTestId('pointcloud-classes').isVisible());
  await page.getByRole('button', { name: 'Selection tools', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Polygon', exact: true }).click();
  await page.locator('.ribbon-split').getByRole('button', { name: 'Polygon', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Selection tools', exact: true }).click();
  await page.screenshot({ path: path.join(artifacts, 'ribbon-menu.png') });
  await page.getByRole('menuitemradio', { name: 'Rectangle', exact: true }).click();
  report.checks.push('mixed ribbon layout; native WebView2 dropdown selection');
  await page.getByRole('button', { name: 'Point cloud rendering', exact: true }).click();
  assert.equal(await page.getByTestId('pointcloud-classes').isVisible(), true);
  const explorerToggle = page.getByRole('button', { name: 'Toggle explorer', exact: true });
  await explorerToggle.click();
  await page.getByRole('tab', { name: /gaussian\.ply/ }).click();
  assert.equal(await page.locator('.left-panel').isVisible(), false, 'View switch reset hidden explorer');
  await explorerToggle.click();
  await page.getByRole('tab').first().click();
  assert.ok(await page.locator('.left-panel').isVisible());
  report.checks.push('shared project explorer; classification labels only during point-cloud editing');
  await page.screenshot({ path: path.join(artifacts, 'potree.png') });
  report.checks.push('external Potree, Gaussian PLY and B3DM rendering');
  const las = await createLasFixture(path.join(fixtures, '中文 数据', '测试点云.las'));
  report.las = { source: las, points: 50000 };
  const job = await api('/convert', { source: las });
  let status;
  for (let i = 0; i < 240; i++) {
    status = await api('/jobs/' + job.id);
    if (!['running', 'cancelling'].includes(status.status)) break;
    await new Promise(r => setTimeout(r, 500));
  }
  assert.equal(status.status, 'succeeded', status.error || status.log);
  assert.equal(status.dataset.metadata.points, 50000);
  assert.equal((await api('/open', { path: las })).reused, true);
  report.las.output = status.dataset.folder;
  report.las.project = status.dataset.projectPath;
  report.checks.push('bundled C++ converter; Chinese/spaced LAS path; 50,000 points; reopen associates converted dataset');
  const forest = await createForestFixture(path.join(fixtures, '原生 算法森林'));
  const { dataset: forestDataset } = await api('/open', { path: forest });
  const csfLabels = { ...lasLabelSet(), id: 'desktop-ground-42', name: 'Desktop ground 42' };
  csfLabels.classes = csfLabels.classes.map(c => c.id === 2 ? { ...c, id: 42 } : c);
  await api('/datasets/' + forestDataset.id + '/save', {
    ...forestDataset.session, baseToken: forestDataset.editToken, sourceRevision: forestDataset.revision,
    labelSet: csfLabels, classes: csfLabels.classes,
  });
  await page.locator('.quick').getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByLabel('Data path', { exact: true }).fill(forestDataset.projectPath);
  await page.getByRole('dialog').getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Point cloud', exact: true }).click();
  await page.getByRole('button', { name: 'Extract ground (CSF)', exact: true }).click();
  assert.equal(await page.getByLabel('Target ground class', { exact: true }).inputValue(), '42');
  await page.getByLabel('Cloth resolution (m)', { exact: true }).fill('1');
  await page.getByRole('checkbox', { name: 'Slope post-processing', exact: true }).check();
  await page.getByRole('button', { name: 'Compute ground classification', exact: true }).click();
  const applyGround = page.getByRole('button', { name: 'Apply ground classification', exact: true });
  await applyGround.waitFor({ timeout: 30000 });
  assert.equal(await page.getByTestId('operation-count').innerText(), '0');
  await page.getByLabel('Classification threshold (m)', { exact: true }).fill('1');
  assert.ok(await applyGround.isDisabled());
  await page.getByLabel('Classification threshold (m)', { exact: true }).fill('0.5');
  await applyGround.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(artifacts, 'csf-preview.png') });
  await applyGround.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="operation-count"]').textContent === '1');
  const settleCloud = () => page.waitForFunction(() => {
    const d = JSON.parse(document.querySelector('canvas[data-diagnostics]')?.dataset.diagnostics || '{}');
    return d.settled && d.loading === 0 && d.visiblePoints > 0;
  });
  await settleCloud();
  await page.locator('.ribbon').getByRole('button', { name: 'Undo', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="operation-count"]').textContent === '0');
  await page.locator('.ribbon').getByRole('button', { name: 'Redo', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="operation-count"]').textContent === '1');
  await settleCloud();
  await page.locator('.ribbon').getByRole('button', { name: 'Save project', exact: true }).click();
  const collection = path.join(fixtures, 'mixed.sceneloom.json');
  await page.getByLabel('Project file path', {exact:true}).fill(collection);
  await page.getByRole('dialog').getByRole('button', {name:'Save', exact:true}).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="save-state"]').textContent === 'Saved');
  assert.ok(JSON.parse(await fs.readFile(collection, 'utf8')).resources.length > 1);
  const savedCsf = await api('/datasets/' + forestDataset.id + '/session');
  const csfCommand = savedCsf.operations[0];
  assert.equal(csfCommand.type, 'classifyPoints');
  assert.equal(csfCommand.category, 42);
  assert.equal(csfCommand.pointLabels.labelCount, 2);
  report.checks.push('bundled CSF package, native WebView preview, ground class 42, stale parameters, atomic apply, undo/redo and save');
  const exportFile = path.join(fixtures, '导出 分类.laz');
  const exportJob = await api('/datasets/' + forestDataset.id + '/export', {
    sourceRevision: forestDataset.revision, operations: [csfCommand], cursor: 1, file: exportFile,
  });
  let exported;
  for (let i = 0; i < 120; i++) {
    exported = await api('/jobs/' + exportJob.id);
    if (!['running', 'cancelling'].includes(exported.status)) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(exported.status, 'succeeded', exported.error);
  assert.equal(exported.result.points, forestDataset.metadata.points);
  assert.equal((await fs.readFile(exportFile)).toString('ascii', 0, 4), 'LASF');
  report.nativeEngine = { export: exported.result };
  const roundtripJob = await api('/convert', { source: exportFile });
  let roundtrip;
  for (let i = 0; i < 240; i++) {
    roundtrip = await api('/jobs/' + roundtripJob.id);
    if (!['running', 'cancelling'].includes(roundtrip.status)) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(roundtrip.status, 'succeeded', roundtrip.error);
  let ground42 = 0;
  await scanPotree(roundtrip.dataset.folder, roundtrip.dataset.metadata, (x, y, z, category) => { if (category === 42) ground42++; });
  assert.ok(ground42 > 800, 'CSF classifications were lost in packaged LAZ export/reimport');
  report.csf = { groundCategory: 42, groundPoints: ground42 };
  report.checks.push('CSF classification survives bundled LAZ export/reimport');
  await page.locator('.quick').getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByLabel('Data path', { exact: true }).fill(roundtrip.dataset.projectPath);
  await page.getByRole('dialog').getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.waitForFunction(id => {
    const d = JSON.parse(document.querySelector('canvas[data-diagnostics]')?.dataset.diagnostics || '{}');
    return d.layers?.some(layer => !layer.reference && layer.datasetId === id) && d.settled && d.loading === 0 && d.visiblePoints > 0;
  }, roundtrip.dataset.id);
  await page.getByRole('button', { name: 'Point cloud rendering', exact: true }).click();
  await page.getByLabel('Color mode', { exact: true }).selectOption('classification');
  await page.getByRole('toolbar', { name: 'Point cloud toolbar', exact: true }).locator('[aria-keyshortcuts="I"]').click();
  const bounds = await page.getByTestId('view-main').boundingBox();
  for (const [x, y] of [[.5,.5], [.4,.5], [.6,.5], [.5,.6], [.5,.4]]) {
    await page.mouse.click(bounds.x + bounds.width * x, bounds.y + bounds.height * y);
    try { await page.getByTestId('point-category').waitFor({ timeout: 2000 }); break; } catch {}
  }
  await page.getByTestId('point-category').waitFor();
  assert.ok(Number(await page.getByTestId('point-coordinate-0').innerText()) >= 1000000);
  await page.screenshot({ path: path.join(artifacts, 'point-properties.png') });
  report.checks.push('Precise point query on reimported LAZ');
  await page.getByRole('button', { name: 'Point cloud measurement', exact: true }).click();
  await page.locator('.ribbon').getByRole('button', { name: 'Point coordinates', exact: true }).click();
  const measurement = page.locator('#pane-measurements article');
  for (const [x, y] of [[.5,.5], [.4,.5], [.6,.5], [.5,.6], [.5,.4]]) {
    const view = await page.getByTestId('view-main').boundingBox();
    await page.mouse.click(view.x + view.width * x, view.y + view.height * y);
    try { await measurement.first().waitFor({ timeout: 2000 }); break; } catch {}
  }
  await measurement.first().waitFor();
  const exports = page.locator('#pane-measurements .measurement-export');
  assert.notEqual(await exports.locator('option[value="geojson"]').getAttribute('disabled'), null);
  await exports.getByLabel('Source coordinate reference', { exact: true }).fill('EPSG:3857');
  const downloads = {};
  for (const format of ['json', 'csv', 'vertices', 'geojson']) {
    await exports.getByLabel('Measurement export format', { exact: true }).selectOption(format);
    const pending = page.waitForEvent('download');
    await exports.getByRole('button', { name: 'Export measurements', exact: true }).click();
    const download = await pending;
    const file = path.join(artifacts, `measurement-${format}.${format === 'vertices' ? 'csv' : format}`);
    await download.saveAs(file);
    downloads[format] = await fs.readFile(file, 'utf8');
  }
  const output = JSON.parse(downloads.json);
  assert.ok(output.measurements.length > 0);
  assert.ok(output.measurements[0].sourcePoints[0][0] >= 1000000);
  assert.equal(output.source.crs, 'EPSG:3857');
  assert.ok(downloads.csv.startsWith('\ufeffid,name,'));
  assert.ok(downloads.csv.includes('POINT Z ('));
  assert.ok(downloads.vertices.includes('vertex_index,x,y,z'));
  assert.equal(JSON.parse(downloads.geojson).features[0].geometry.type, 'Point');
  await page.screenshot({ path: path.join(artifacts, 'measurement-export.png') });
  report.checks.push('measurement export; native WebView downloads JSON, CSV results/vertices and projected GeoJSON with source coordinates');
  await page.evaluate(async () => { const { invoke } = window.__TAURI_INTERNALS__; await invoke('plugin:window|destroy', { label: 'main' }); }).catch(error => {
    if (!/closed/i.test(error.message)) throw error;
  });
  await new Promise((resolve, reject) => { if (child.exitCode !== null) return resolve(); child.once('exit', resolve); setTimeout(() => reject(new Error('Desktop did not exit')), 15000).unref(); });
  await assert.rejects(fetch(serviceUrl + '/api/settings'));
  report.checks.push('native window shutdown ends local backend');
  report.passed = true;
} finally {
  await browser?.close().catch(() => {});
  if (child.exitCode === null) child.kill();
  await fs.writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ artifacts, ...report }, null, 2));
}
