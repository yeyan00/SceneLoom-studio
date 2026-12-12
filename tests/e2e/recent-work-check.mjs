import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { startTestServer } from "../helpers/server.mjs";
import { createBrowser } from "../helpers/browser.mjs";
import { createPotreeFixture } from "../fixtures/generate.mjs";

const service = await startTestServer();
let browser;
try {
  const a = await createPotreeFixture(path.join(service.home, "cloud-a"));
  const b = await createPotreeFixture(path.join(service.home, "cloud-b"));
  for (const [folder, name] of [
    [a, "cloud-a"],
    [b, "cloud-b"],
  ]) {
    const file = path.join(folder, "metadata.json");
    const metadata = JSON.parse(await readFile(file, "utf8"));
    await writeFile(file, JSON.stringify({ ...metadata, name }));
  }
  browser = createBrowser("recent-work");
  browser.open(service.url);
  browser.run(`async (page) => {
    const check = (v, message) => { if (!v) throw Error(message); };
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', dialog => dialog.accept());
    await page.addInitScript(() => { window.confirm = () => { window.__projectConfirmCount = (window.__projectConfirmCount || 0) + 1; return true; }; });
    await page.evaluate(() => localStorage.setItem('sceneloom.locale', 'zh-CN')); await page.reload();
    const open = async (source) => {
      await page.locator('.welcome').getByRole('button', {name:'打开数据…',exact:true}).click();
      await page.getByLabel('数据路径',{exact:true}).fill(source);
      await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();
      await page.waitForFunction(() => !!document.querySelector('canvas'));
    };
    await open(${JSON.stringify(a)});
    await page.waitForFunction(async () => (await (await fetch('/api/recent-work')).json()).workspace?.resources.length === 1);
    await page.reload();
    await page.getByRole('button',{name:'继续上次工作',exact:true}).click();
    await page.waitForFunction(() => !!document.querySelector('canvas'));
    check(await page.getByTestId('project-data-tree').textContent().then(t => t.includes('cloud-a')), 'resume missing dataset');
    await page.getByRole('button',{name:'文件',exact:true}).click();
    check(await page.locator('.file-menu-content').textContent().then(t=>t.includes('最近数据')&&t.includes('最近项目')), 'file history missing');
    await page.locator('.file-menu-content').getByRole('button',{name:'打开数据',exact:true}).click();
    await page.getByLabel('数据路径',{exact:true}).fill(${JSON.stringify(b)});
    await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="project-data-tree"]').textContent.includes('cloud-b'));
    await page.waitForFunction(async () => (await (await fetch('/api/recent-work')).json()).workspace?.resources.length === 2);
    const collection = ${JSON.stringify(path.join(service.home, "only-a.sceneloom.json"))};
    await page.evaluate(async (collection) => {
      const state = await (await fetch('/api/recent-work')).json();
      const response = await fetch('/api/project-collection', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:collection,resources:[state.workspace.resources[0]]})});
      if (!response.ok) throw Error(await response.text());
    }, collection);
    await page.getByRole('button',{name:'文件',exact:true}).click();
    await page.locator('.file-menu-content').getByRole('button',{name:'打开项目',exact:true}).click();
    await page.getByLabel('数据路径',{exact:true}).fill(collection);
    await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="project-data-tree"]').textContent.includes('cloud-b'));
    check(await page.evaluate(() => window.__projectConfirmCount > 0), 'unsaved project switch did not prompt');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('.welcome .recent-work')?.textContent.includes('only-a.sceneloom.json'));
    check(await page.locator('.welcome .recent-work').textContent().then(t=>t.includes('only-a.sceneloom.json')), 'project history not restored');
    await page.setViewportSize({width:768,height:600});
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'start page overflow');
    await page.screenshot({path:${JSON.stringify(browser.artifacts.replaceAll("\\", "/") + "/recent-work.png")}});
    await page.evaluate(async () => {
      for (const group of ['projects', 'data']) {
        for (let i = 0; i < 8; i++) await fetch('/api/recent-work', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({action:'remember', group, type:group === 'projects' ? 'project' : 'pointcloud', path:'C:/recent-fixtures/very-long-parent-directory/very-long-source-name-for-layout-check-' + i + (group === 'projects' ? '.sceneloom.json' : '.las')})});
      }
    });
    await page.reload();
    const data = page.locator('.welcome [data-recent-group="data"]');
    const projects = page.locator('.welcome [data-recent-group="projects"]');
    await page.waitForFunction(() => document.querySelectorAll('.welcome [data-recent-group="data"] .recent-entry').length === 5);
    check(await projects.locator('.recent-entry').count() === 5, 'projects default count');
    await data.getByRole('button', {name:'查看全部', exact:false}).click();
    check(await data.locator('.recent-entry').count() === 10, 'data expansion count');
    check(await projects.locator('.recent-entry').count() === 5, 'data expansion also expanded projects');
    await data.getByRole('button', {name:'收起列表', exact:false}).click();
    check(await data.locator('.recent-entry').count() === 5, 'data collapse count');
    const title = await data.locator('.recent-open').first().getAttribute('title');
    check(title.includes('very-long-source-name') && title.includes('very-long-parent-directory'), 'full path tooltip missing');
    for (const width of [1280, 768, 390]) {
      await page.setViewportSize({width,height:720});
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'history layout overflow at ' + width);
      check(await data.locator('.recent-path').first().evaluate(el => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth), 'long path not truncated');
      await page.screenshot({path:${JSON.stringify(browser.artifacts.replaceAll("\\", "/"))} + '/recent-history-' + width + '.png'});
    }
    check(errors.length===0, errors.join(';'));
    return {passed:true, resume:true, history:true, projectReplacement:true};
  }`);
} finally {
  browser?.close();
  await service.close();
}
