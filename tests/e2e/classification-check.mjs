import path from "node:path";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { startTestServer } from "../helpers/server.mjs";
import { createBrowser } from "../helpers/browser.mjs";
import { createPotreeFixture } from "../fixtures/generate.mjs";
import { evaluatePoint } from "../../shared/edits.mjs";
const service = await startTestServer();
let browser;
try {
  const source = await createPotreeFixture(path.join(service.home, "cloud"));
  browser = createBrowser("classification");
  browser.open(service.url);
  browser.run(`async page=>{
    const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
    const check=(ok,message)=>{if(!ok)throw new Error(message)},button=name=>page.getByRole('button',{name,exact:true});
    await page.setViewportSize({width:1440,height:1000});await page.locator('.language-picker select').selectOption('zh-CN');
    await button('打开数据').click();await page.getByLabel('数据路径').fill(${JSON.stringify(source)});await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();
    const settle=()=>page.waitForFunction(()=>{const d=JSON.parse(document.querySelector('canvas[data-diagnostics]')?.dataset.diagnostics||'{}');return d.settled&&d.loading===0&&d.visiblePoints>0;});await settle();
    check(await page.locator('.left-panel [data-testid="pointcloud-classes"]').count()===0,'Classes still inside explorer');check(!await page.getByTestId('pointcloud-classes').isVisible(),'Classification auto-opened');
    await page.locator('[title="打开点云分类面板"]').click();await button('悬浮分类面板').click();await settle();
    check(await page.locator('.classification-floating').isVisible(),'No floating palette');
    const panel=page.getByTestId('pointcloud-classes');const before=await panel.boundingBox();const header=await panel.locator('.classification-heading').boundingBox();await page.mouse.move(header.x+40,header.y+15);await page.mouse.down();await page.mouse.move(header.x-40,header.y+40,{steps:5});await page.mouse.up();check((await panel.boundingBox()).x<before.x,'Palette did not drag');
    const choose=async id=>{await panel.getByLabel('搜索点云类别',{exact:true}).fill(String(id));await panel.locator('.class-list button').filter({has:page.locator('small',{hasText:new RegExp('^'+id+'$')})}).click();await panel.getByLabel('搜索点云类别',{exact:true}).fill('');};
    await choose(6);
    const visible=panel.getByLabel('显示类别 6',{exact:true});await visible.uncheck();
    await panel.getByText('目标类别已隐藏').waitFor();await panel.getByRole('button',{name:'仅显示目标类别'}).click();
    check(await visible.isChecked()&&!await panel.getByLabel('显示类别 2',{exact:true}).isChecked(),'class isolation failed');
    await panel.getByRole('button',{name:'全部显示'}).click();await settle();
    check(await panel.getByLabel('显示类别 2',{exact:true}).isChecked(),'class reset failed');
    await button('关闭点云分类面板').click();await page.keyboard.press('r');
    let b=await page.getByTestId('view-main').boundingBox();await page.mouse.move(b.x+b.width*.43,b.y+b.height*.4);await page.mouse.down();await page.mouse.move(b.x+b.width*.68,b.y+b.height*.7,{steps:8});await page.mouse.up();
    await page.getByRole('region',{name:'选区编辑操作',exact:true}).waitFor();check(await page.getByTestId('operation-count').textContent()==='0','Selection classified automatically');
    await page.keyboard.press('b');check(await page.locator('.selection-action-bar').isVisible(),'Switch lost pending state');
    b=await page.getByTestId('view-main').boundingBox();await page.mouse.move(b.x+b.width*.3,b.y+b.height*.55);await page.mouse.down();await page.mouse.move(b.x+b.width*.35,b.y+b.height*.55,{steps:5});await page.mouse.up();await settle();
    check(await page.getByTestId('operation-count').textContent()==='0','Brush applied without confirmation');check(await page.locator('.selection-action-bar').isVisible(),'Brush discarded pending selection');
    await page.keyboard.press('r');await page.waitForFunction(()=>JSON.parse(document.querySelector('canvas').dataset.diagnostics).selectedPoints>0);
    await button('应用分类到选区').click();await settle();check(await page.getByTestId('operation-count').textContent()==='1','Pending classification not applied');check(await page.locator('.selection-action-bar').count()===0,'Pending bar survived apply');
    await page.locator('[title="打开点云分类面板"]').click();await choose(7);await button('关闭点云分类面板').click();await settle();
    await page.keyboard.press('b');await settle();await page.locator('canvas').screenshot({path:${JSON.stringify(path.join(browser.artifacts, "classification-before-brush.png"))}});
    await page.keyboard.press('b');b=await page.getByTestId('view-main').boundingBox();await page.mouse.move(b.x+b.width*.3,b.y+b.height*.55);await page.mouse.down();await page.mouse.move(b.x+b.width*.35,b.y+b.height*.55,{steps:6});await page.mouse.up();await settle();await button('应用分类到选区').click();await settle();await page.mouse.move(20,20);
    await page.locator('canvas').screenshot({path:${JSON.stringify(path.join(browser.artifacts, "classification-after-brush.png"))}});
    check(await page.getByTestId('operation-count').textContent()==='2','Brush replaced classification history');
    await page.keyboard.press('Control+s');await page.waitForFunction(()=>document.querySelector('[data-testid="save-state"]').textContent==='已保存');
    await page.locator('[title="打开点云分类面板"]').click();await button('停靠分类面板').click();check(await page.getByRole('tab',{name:'点云分类',exact:true}).isVisible(),'Docking failed');await settle();await page.waitForTimeout(200);await page.screenshot({path:${JSON.stringify(path.join(browser.artifacts, "classification-docked.png"))}});
    await button('悬浮分类面板').click();await page.locator('.language-picker select').selectOption('en');await page.setViewportSize({width:390,height:844});check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Floating palette overflow');check(await page.getByRole('region',{name:'Point cloud classification panel',exact:true}).isVisible(),'English palette missing');await page.screenshot({path:${JSON.stringify(path.join(browser.artifacts, "classification-mobile.png"))}});
    check(errors.length===0,errors.join(';'));return {passed:true,checks:['floating/docked palette','drag','selection preserved through brush','explicit apply','rectangle survives brush','English/mobile'],errors};
  }`);
  const { dataset } = await service.api("/open", { path: source });
  const ops = dataset.session.operations;
  assert.equal(ops.length, 2);
  assert.equal(ops[0].selection.kind, "union");
  assert.equal(ops[0].category, 6);
  assert.equal(ops[1].selection.kind, "brush");
  assert.equal(ops[1].category, 7);
  const data = readFileSync(path.join(source, "octree.bin"));
  let retained = 0,
    painted = 0;
  for (let i = 0; i < data.length; i += 19) {
    const p = [0, 4, 8].map((k) => Math.fround(data.readInt32LE(i + k) * 0.01));
    const previous = evaluatePoint(...p, data[i + 12], ops.slice(0, 1)),
      current = evaluatePoint(...p, data[i + 12], ops);
    if (previous.category === 6 && current.category === 6) retained++;
    if (current.category === 7) painted++;
  }
  assert.ok(
    retained > 0 && painted > 0,
    "Rectangle and brush classes did not coexist",
  );
  const a = PNG.sync.read(
      readFileSync(
        path.join(browser.artifacts, "classification-before-brush.png"),
      ),
    ),
    b = PNG.sync.read(
      readFileSync(
        path.join(browser.artifacts, "classification-after-brush.png"),
      ),
    );
  assert.equal(a.width, b.width);
  assert.equal(a.height, b.height);
  let difference = 0;
  for (let y = Math.floor(a.height * 0.45); y < a.height * 0.65; y++)
    for (let x = Math.floor(a.width * 0.49); x < a.width * 0.62; x++)
      for (let c = 0; c < 3; c++)
        difference += Math.abs(
          a.data[(y * a.width + x) * 4 + c] - b.data[(y * b.width + x) * 4 + c],
        );
  assert.equal(
    difference,
    0,
    "Committed rectangle colors changed after independent brush",
  );
  console.log(
    JSON.stringify({ retained, painted, rectanglePixelsUnchanged: true }),
  );
} finally {
  try {
    browser?.close();
  } finally {
    await service.close();
  }
}
