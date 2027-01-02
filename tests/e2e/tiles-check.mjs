import path from "node:path";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import { startTestServer } from "../helpers/server.mjs";
import { createBrowser } from "../helpers/browser.mjs";
import { downloadTilesSample } from "../fixtures/download-tiles.mjs";
import { createTilesFixture, createWideTilesFixture } from "../fixtures/tiles.mjs";
import { measurementValues } from '../../shared/measurements.mjs';
const service = await startTestServer();
let browser;
try {
  const paths = await Promise.all([
    createTilesFixture(path.join(service.home, "legacy-b3dm")),
    createTilesFixture(path.join(service.home, "modern-glb"), { b3dm: false }),
    createTilesFixture(path.join(service.home, "implicit-glb"), {
      b3dm: false,
      implicit: true,
    }),
    createWideTilesFixture(path.join(service.home, "wide-branches")),
  ]);
  for (const source of paths) {
    const r = await fetch(service.url + "/api/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: source }),
    });
    assert.equal(r.status, 200);
  }
  browser = createBrowser("tiles");
  browser.open(service.url);
  browser.run(`async(page)=>{
    const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setViewportSize({width:1600,height:1000});
    const open=async source=>{await page.getByRole('button',{name:/^(打开数据|Open data)$/}).first().click();await page.getByRole('dialog').locator('input').first().fill(source);await page.getByRole('dialog').getByRole('button',{name:/^(打开|Open)$/,exact:true}).click();};
    for(const source of ${JSON.stringify(paths)}) await open(source);
    const states=[];const host=()=>page.locator('.scene-view-pane:not([hidden]) .tiles-viewport');
    const ready=()=>page.waitForFunction(()=>{const h=document.querySelector('.scene-view-pane:not([hidden]) .tiles-viewport');const s=JSON.parse(h?.dataset.diagnostics||'{}');return s.ready&&s.visible>0&&s.triangles>0;},null,{timeout:30000});
    for(const name of ['legacy-b3dm','modern-glb','implicit-glb','wide-branches']){
      await page.getByRole('tab',{name:new RegExp(name)}).click();await ready();const state=await host().evaluate(h=>JSON.parse(h.dataset.diagnostics));if(Math.abs(state.origin[0]-6378137)>1)throw new Error('ECEF origin not rebased');
      const box=await host().boundingBox();await page.mouse.move(box.x+box.width*.5,box.y+box.height*.5);await page.mouse.down();await page.mouse.move(box.x+box.width*.6,box.y+box.height*.55,{steps:12});await page.mouse.up();await page.waitForTimeout(500);
      const moved=await host().evaluate(h=>JSON.parse(h.dataset.diagnostics));if(JSON.stringify(moved.position)===JSON.stringify(state.position))throw new Error('Camera did not orbit');
      await page.locator('.scene-view-pane:not([hidden]) input[type=checkbox]').check();await page.waitForTimeout(250);if(!await host().evaluate(h=>JSON.parse(h.dataset.diagnostics).wireframe))throw new Error('Wireframe failed');await page.locator('.scene-view-pane:not([hidden]) input[type=checkbox]').uncheck();
      await page.locator('.scene-view-pane:not([hidden]) .workspace-tools button').first().click();await page.waitForTimeout(350);
      await host().locator('canvas').screenshot({path:${JSON.stringify(path.join(browser.artifacts, "tiles-"))}+name+'.png'});states.push(moved);
      await page.getByRole('tab').first().click();await page.waitForTimeout(200);const hidden=await page.locator('.tiles-viewport').last().evaluate(h=>JSON.parse(h.dataset.diagnostics));await page.waitForTimeout(300);const after=await page.locator('.tiles-viewport').last().evaluate(h=>JSON.parse(h.dataset.diagnostics));if(hidden.frames!==after.frames)throw new Error('Hidden tiles still rendering');
    }
     await page.getByRole('tab',{name:/modern-glb/}).click();await ready();
     const pane=page.locator('.scene-view-pane:not([hidden])');
     const tools=pane.getByRole('combobox').nth(1);
     await tools.selectOption('select');
     let box=await host().boundingBox();
     const click=async(x,y)=>page.mouse.click(box.x+box.width*x,box.y+box.height*y);
     await click(.5,.5);await pane.locator('.tiles-selection').waitFor();
     const coordinates=await pane.locator('.tiles-selection p').allTextContents();
     const source=coordinates[1].split(':').at(-1).split(',').map(Number),local=coordinates[2].split(':').at(-1).split(',').map(Number);
     if(Math.abs(source[0]-6378137-local[2])>.002||Math.abs(source[1]-local[0])>.002||Math.abs(source[2]-local[1])>.002)throw new Error('ECEF to ENU conversion failed');
     await page.waitForFunction(()=>JSON.parse(document.querySelector('.scene-view-pane:not([hidden]) .tiles-viewport').dataset.diagnostics).selected);
     await pane.locator('.tiles-selection').getByText(/12/).waitFor();
     await pane.getByRole('button',{name:/^(定位选中网格|Focus selected mesh)$/}).click();
     await pane.getByRole('button',{name:/^(清除网格选择|Clear mesh selection)$/}).click();
     await pane.locator('.tiles-selection').waitFor({state:'detached'});
     await pane.getByRole('button',{name:/^(适应视图|Fit view)$/}).click();await page.waitForTimeout(350);
     box=await host().boundingBox();
     await tools.selectOption('measure-distance');await click(.48,.5);await click(.52,.5);
     const articles=pane.locator('.measurements-panel article');await articles.waitFor();
     if(await articles.count()!==1)throw new Error('Distance measurement not created');
     box=await host().boundingBox();
     await tools.selectOption('measure-height');await click(.5,.46);await click(.5,.54);await articles.nth(1).waitFor();
     await tools.selectOption('measure-polyline');await click(.48,.49);await click(.52,.51);
     await page.keyboard.press('Backspace');await click(.52,.51);await page.keyboard.press('Enter');await articles.nth(2).waitFor();
     await tools.selectOption('measure-area');await click(.48,.48);await click(.52,.48);await click(.5,.52);await page.keyboard.press('Enter');await articles.nth(3).waitFor();
     await tools.selectOption('measure-angle');await click(.48,.5);await click(.5,.48);await click(.52,.5);await articles.nth(4).waitFor();
     await tools.selectOption('measure-point');await click(.5,.5);await articles.nth(5).waitFor();
     await tools.selectOption('measure-distance');await click(.5,.5);await page.keyboard.press('Escape');
     if(await tools.inputValue()!=='navigate'||await articles.count()!==6)throw new Error('Cancel draft failed');
     await tools.selectOption('measure-point');await click(.02,.02);await pane.getByRole('alert').waitFor();
     if(await articles.count()!==6)throw new Error('Empty-space click invented a measurement');
     await pane.getByRole('alert').getByRole('button').click();
     await tools.selectOption('navigate');
     await articles.first().getByRole('textbox').fill('Tiles distance');
     await articles.first().getByRole('checkbox',{name:/^(显示测量|Show measurement)/}).uncheck();
     await page.waitForFunction(()=>document.querySelectorAll('.scene-view-pane:not([hidden]) [data-measurement-type]').length===5);
     await articles.first().getByRole('checkbox',{name:/^(显示测量|Show measurement)/}).check();
     await page.waitForFunction(()=>document.querySelectorAll('.scene-view-pane:not([hidden]) [data-measurement-type]').length===6);
     const exports=pane.locator('.measurement-export');
     await exports.getByLabel('源坐标参考',{exact:true}).fill('EPSG:4978');
     for(const [format,file] of [['json','tiles-measurements.json'],['geojson','tiles-measurements.geojson']]){
       await exports.getByLabel('测量导出格式',{exact:true}).selectOption(format);
       const pending=page.waitForEvent('download');await exports.getByRole('button',{name:'导出测量结果',exact:true}).click();
       await (await pending).saveAs(${JSON.stringify(browser.artifacts.replaceAll('\\', '/') + '/')}+file);
     }
     await page.waitForTimeout(400);
     await page.screenshot({path:${JSON.stringify(path.join(browser.artifacts, "tiles-measurements.png"))}});
     // Save the four references before reload; measurements belong to their tileset.
     await page.keyboard.press('Control+s');
     await page.getByLabel('项目文件路径',{exact:true}).fill(${JSON.stringify(path.join(service.home,'tiles.sceneloom.json'))});
     await page.getByRole('dialog').getByRole('button',{name:'保存',exact:true}).click();
     await page.getByRole('dialog').waitFor({state:'hidden'});
     await page.reload();
     await open(${JSON.stringify(paths[1])});await page.getByRole('tab',{name:/modern-glb/}).click();await ready();
     await pane.getByRole('button',{name:/^(测量结果|Measurement results)$/}).click();await articles.nth(5).waitFor();
     if(await articles.first().getByRole('textbox').inputValue()!=='Tiles distance')throw new Error('Measurements did not persist');
     if(await exports.getByLabel('源坐标参考',{exact:true}).inputValue()!=='EPSG:4978')throw new Error('Tiles CRS did not persist');
     await articles.last().getByRole('button').click();if(await articles.count()!==5)throw new Error('Delete measurement failed');
     await page.screenshot({path:${JSON.stringify(path.join(browser.artifacts, "tiles-desktop.png"))}});
    await page.locator('.language-picker select').selectOption('en');await page.getByLabel('Wireframe',{exact:true}).waitFor();await page.setViewportSize({width:540,height:900});await page.waitForTimeout(300);if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2))throw new Error('Mobile overflow');
     if(errors.length)throw new Error(errors.join(';'));return {passed:true,states,errors};
   }`);
  const savedViews = async () => JSON.parse(await readFile(path.join(service.home, 'state', 'tiles-views.json'), 'utf8'));
  const exported = JSON.parse(await readFile(path.join(browser.artifacts, 'tiles-measurements.json'), 'utf8'));
  const geographic = JSON.parse(await readFile(path.join(browser.artifacts, 'tiles-measurements.geojson'), 'utf8'));
  assert.equal(exported.measurements.length, 6);
  assert.equal(exported.source.crs, 'EPSG:4978');
  assert.equal(exported.source.measurementAxes, 'local-east-north-up');
  for (const record of exported.measurements)
    for (let i = 0; i < record.points.length; i++) {
      const p = record.points[i], q = record.sourcePoints[i];
      assert.ok(Math.abs(q[0] - 6378137 - p[2]) < 1e-8);
      assert.ok(Math.abs(q[1] - p[0]) < 1e-8);
      assert.ok(Math.abs(q[2] - p[1]) < 1e-8);
    }
  const poi = geographic.features.find(m => m.geometry.type === 'Point').geometry.coordinates;
  assert.equal(poi.length, 3);
  assert.ok(Math.abs(poi[0]) < .001 && Math.abs(poi[1]) < .001 && Math.abs(poi[2]) < 10);
  const measured = (await savedViews()).find(view => view.path === paths[1]).view.measurements;
  assert.equal(measured.length, 5);
  for (const item of measured) {
    assert.ok(item.points.every(p => p.every(n => Math.abs(n) <= 5.001)));
    assert.ok(item.points.every(p => p.some(n => Math.abs(Math.abs(n) - 5) < .001)), 'Pick must lie on cube surface');
  }
  const distance = measurementValues('distance', measured[0].points);
  assert.ok(distance.length > 0 && distance.length < 10);
  assert.ok(measurementValues('area', measured.find(m => m.type === 'area').points).area > 0);
  const localPath = await createTilesFixture(path.join(service.home, 'local-glb'), { b3dm: false, origin: [0, 0, 0] });
  browser.run(`async page=>{
    await page.locator('.scene-tab').filter({has:page.getByRole('tab',{name:/modern-glb/})}).locator('.close-view').click();
    await page.getByRole('button',{name:/^(打开数据|Open data)$/}).first().click();await page.getByRole('dialog').locator('input').first().fill(${JSON.stringify(localPath)});await page.getByRole('dialog').getByRole('button',{name:/^(打开|Open)$/,exact:true}).click();
    const pane=page.locator('.scene-view-pane:not([hidden])'),host=pane.locator('.tiles-viewport');
    await page.waitForFunction(()=>JSON.parse(document.querySelector('.scene-view-pane:not([hidden]) .tiles-viewport')?.dataset.diagnostics||'{}').ready);
    if(await host.evaluate(h=>JSON.parse(h.dataset.diagnostics).georeferenced))throw new Error('Local coordinates treated as ECEF');
    await pane.getByLabel('3D Tiles interaction tool',{exact:true}).selectOption('measure-point');
    const box=await host.boundingBox();await page.mouse.click(box.x+box.width*.5,box.y+box.height*.5);await pane.locator('.measurements-panel article').waitFor();return {localMeasurement:true};
  }`);
  const localView = (await savedViews()).find(view => view.path === localPath);
  assert.equal(localView.view.measurements.length, 1);
  assert.equal(localView.view.measurementUnit, 'raw');
  for (const name of ["legacy-b3dm", "modern-glb", "implicit-glb", "wide-branches"]) {
    const png = PNG.sync.read(
      await readFile(path.join(browser.artifacts, "tiles-" + name + ".png")),
    );
    let green = 0;
    for (let i = 0; i < png.data.length; i += 4)
      if (
        png.data[i + 1] > png.data[i] * 1.5 &&
        png.data[i + 1] > png.data[i + 2] * 1.3
      )
        green++;
    assert.ok(green > 1000, "Blank tiles rendering: " + name);
  }
  if (process.argv.includes("--public")) {
    const source = await downloadTilesSample();
    const response = await fetch(service.url + "/api/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: source }),
    });
    assert.equal(response.status, 200);
    browser.run(
      `async(page)=>{await page.setViewportSize({width:1600,height:1000});await page.reload();await page.getByRole('tab',{name:/tiles-dragon/}).click();await page.waitForFunction(()=>JSON.parse(document.querySelector('.scene-view-pane:not([hidden]) .tiles-viewport')?.dataset.diagnostics||'{}').triangles>0,null,{timeout:60000});await page.getByLabel('LOD error',{exact:true}).selectOption('2');const area=await page.locator('.scene-view-pane:not([hidden]) .tiles-viewport').boundingBox();await page.mouse.move(area.x+area.width*.5,area.y+area.height*.5);await page.mouse.wheel(0,-3000);await page.waitForFunction(()=>JSON.parse(document.querySelector('.scene-view-pane:not([hidden]) .tiles-viewport')?.dataset.diagnostics||'{}').loaded>=2,null,{timeout:30000});const host=page.locator('.scene-view-pane:not([hidden]) .tiles-viewport');const stats=await host.evaluate(h=>JSON.parse(h.dataset.diagnostics));if(stats.loaded<2)throw new Error('Public sample LOD did not refine');await page.locator('.scene-view-pane:not([hidden]) .workspace-tools button').first().click();await page.waitForTimeout(500);await page.screenshot({path:${JSON.stringify(path.join(browser.artifacts, "tiles-public.png"))}});return {publicSample:stats};}`,
    );
  }
} finally {
  try {
    browser?.close();
  } finally {
    await service.close();
  }
}
