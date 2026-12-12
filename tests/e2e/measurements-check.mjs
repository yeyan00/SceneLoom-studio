import path from "node:path";
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startTestServer } from "../helpers/server.mjs";
import { createBrowser } from "../helpers/browser.mjs";
import { createForestFixture } from "../fixtures/generate.mjs";
import { createTilesFixture } from "../fixtures/tiles.mjs";
const service = await startTestServer();
let browser;
try {
  const source = await createForestFixture(path.join(service.home, "forest"));
  const tiles=await createTilesFixture(path.join(service.home,"tiles"));
  browser = createBrowser("measurements");
  browser.open(service.url);
  browser.run(`async page=>{
    const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
    const check=(ok,message)=>{if(!ok)throw new Error(message)},button=name=>page.getByRole('button',{name,exact:true});
    await page.setViewportSize({width:1440,height:1000});await page.locator('.language-picker select').selectOption('zh-CN');
    await button('打开数据').click();await page.getByLabel('数据路径').fill(${JSON.stringify(source)});await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();
    const settle=()=>page.waitForFunction(()=>{const d=JSON.parse(document.querySelector('canvas[data-diagnostics]')?.dataset.diagnostics||'{}');return d.settled&&d.visiblePoints>0&&d.loading===0;});await settle();
    const toolbar=page.getByRole('toolbar',{name:'点云工具栏'});
    await page.keyboard.press('r');check(await toolbar.getByRole('button',{name:'矩形工具',exact:true}).getAttribute('aria-pressed')==='true','R shortcut failed');
    let box=await page.getByTestId('view-main').boundingBox();
    const drag=async(a,b)=>{await page.mouse.move(box.x+box.width*a[0],box.y+box.height*a[1]);await page.mouse.down();await page.mouse.move(box.x+box.width*b[0],box.y+box.height*b[1],{steps:5});await page.mouse.up();};
    await drag([.3,.3],[.65,.65]);await drag([.35,.35],[.7,.7]);check(await toolbar.getByRole('button',{name:'矩形工具',exact:true}).getAttribute('aria-pressed')==='true','Rectangle tool exited after drawing');
    await page.keyboard.press('l');await page.mouse.click(box.x+box.width*.3,box.y+box.height*.3);await page.mouse.click(box.x+box.width*.7,box.y+box.height*.3);await page.mouse.click(box.x+box.width*.5,box.y+box.height*.7);await page.keyboard.press('Backspace');await page.mouse.click(box.x+box.width*.6,box.y+box.height*.7);await page.keyboard.press('Enter');
    await page.waitForFunction(()=>JSON.parse(document.querySelector('canvas').dataset.diagnostics).selectedPoints>0);check(await toolbar.getByRole('button',{name:'多边形工具',exact:true}).getAttribute('aria-pressed')==='true','Polygon tool exited');
    await page.keyboard.down('Space');check((await page.locator('[data-testid="view-main"] .selection-overlay').getAttribute('class')).includes('passive'),'Space navigation failed');await page.keyboard.up('Space');
    await page.keyboard.press('v');check(await toolbar.getByRole('button',{name:'浏览工具',exact:true}).getAttribute('aria-pressed')==='true','V shortcut failed');
    await page.keyboard.press('Escape');await page.keyboard.press('c');check(await toolbar.getByRole('button',{name:'剖面工具',exact:true}).getAttribute('aria-pressed')==='true','C section shortcut failed');await page.keyboard.press('Escape');await page.keyboard.press('Shift+C');check(await toolbar.getByRole('button',{name:'局部截取工具',exact:true}).getAttribute('aria-pressed')==='true','Shift+C region shortcut failed');await page.keyboard.press('Escape');
    await button('点云测量').click();
    const world=[[2,2,10.6],[18,2,13.8],[18,8,14.4],[2,8,11.2]];
    async function clickWorld(p,double=false,hoverOnly=false){
      await page.waitForTimeout(120);
      const a=await page.evaluate(p=>{const m=JSON.parse(document.querySelector('canvas').dataset.diagnostics).mainCamera;const v=[...p,1],r=[0,1,2,3].map(i=>v.reduce((s,x,j)=>s+x*m[j*4+i],0));return [r[0]/r[3],r[1]/r[3]];},p);
      const b=await page.getByTestId('view-main').boundingBox(),x=b.x+(a[0]+1)*b.width/2,y=b.y+(1-a[1])*b.height/2;if(hoverOnly)await page.mouse.move(x,y);else if(double)await page.mouse.dblclick(x,y);else await page.mouse.click(x,y);
    }
    const list=page.locator('.measurements-panel article');
    for(const [type,label,count,finish] of [['point','点坐标',1,false],['distance','直线测距',2,false],['polyline','多段线测距',3,true],['height','测高',2,false],['area','面积',4,true],['angle','角度',3,false],['volume','体积',4,true]]){
      const before=await list.count();await page.locator('.ribbon').getByRole('button',{name:label,exact:true}).click();
      if(type==='volume'){await page.getByLabel('基准高程',{exact:true}).fill('112');await page.getByLabel('网格尺寸',{exact:true}).fill('1');await page.getByLabel('网格尺寸',{exact:true}).blur();}
      for(let i=0;i<count;i++) {
        await clickWorld(world[i],type==='polyline'&&i===count-1);
        if(type==='height'&&i===0){await clickWorld(world[1],false,true);const draft=page.getByTestId('view-main').locator('[data-measurement-type="height"][data-measurement-draft="true"]');await draft.locator('.measurement-height-guide').waitFor();check(await draft.locator('.measurement-height-guide').getAttribute('stroke-dasharray')==='6 4','Height preview guide is not dashed');check(await draft.locator('circle').count()===2,'Height preview exposed synthetic corner as a picked point');}
      }
      if(finish && type!=='polyline') await page.keyboard.press('Enter');
      try {await page.waitForFunction(n=>document.querySelectorAll('.measurements-panel article').length===n,before+1,{timeout:20000});}catch(e){throw new Error(type+': '+await page.locator('body').innerText());}
      check(await page.getByRole('alert').count()===0,'Measurement failed: '+type);
      if(type==='height'){const height=page.getByTestId('view-main').locator('[data-measurement-type="height"]:not([data-measurement-draft])');await height.locator('.measurement-height-guide').waitFor();check(await height.locator('.measurement-height-guide').getAttribute('stroke-dasharray')==='6 4','Height guide is not dashed');check(await height.locator('circle').count()===2,'Height measurement added a synthetic picked point');check(await height.locator('polyline:not([class])').count()===1,'Real measurement segment missing');await page.screenshot({path:${JSON.stringify(path.join(browser.artifacts, "measurement-height.png"))}});}
    }
    check((await list.last().textContent()).includes('覆盖率'),'Volume coverage missing');
    const first=list.first();await first.getByLabel('测量名称',{exact:true}).fill('Control point');await page.keyboard.press('r');check(await page.locator('.ribbon button.selected').textContent()==='体积','Typing activated tool');await first.getByLabel('测量名称',{exact:true}).fill('Control point');await first.getByLabel('测量名称',{exact:true}).blur();
    await first.getByRole('checkbox',{name:/^显示测量/}).uncheck();await page.locator('#pane-measurements').getByLabel('源坐标单位',{exact:true}).selectOption('m');await page.locator('#pane-measurements').getByLabel('源坐标单位',{exact:true}).blur();
    await page.keyboard.press('Control+s');await page.waitForFunction(()=>document.querySelector('[data-testid="save-state"]').textContent==='已保存');
    await page.screenshot({path:${JSON.stringify(path.join(browser.artifacts, "measurements-desktop.png"))}});
    await page.reload();await button('打开数据').click();await page.getByLabel('数据路径').fill(${JSON.stringify(source)});await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();await settle();await button('点云测量').click();await page.locator('.ribbon').getByRole('button',{name:'测量结果',exact:true}).click();
    check(await list.count()===7,'Measurements not restored');check(await list.first().getByLabel('测量名称',{exact:true}).inputValue()==='Control point','Name not saved');check(!await list.first().getByRole('checkbox',{name:/^显示测量/}).isChecked(),'Visibility not saved');check(await page.locator('#pane-measurements').getByLabel('源坐标单位',{exact:true}).inputValue()==='m','Unit not saved');
    const panel=page.locator('#pane-measurements'),exports=panel.locator('.measurement-export');
    const download=async(format,file)=>{await exports.getByLabel('测量导出格式',{exact:true}).selectOption(format);const pending=page.waitForEvent('download');await exports.getByRole('button',{name:'导出测量结果',exact:true}).click();await (await pending).saveAs(${JSON.stringify(browser.artifacts.replaceAll('\\', '/') + '/')}+file);};
    const savedState=await page.getByTestId('save-state').innerText();
    check(await exports.locator('option[value=geojson]').getAttribute('disabled')!==null,'Unknown CRS allowed GeoJSON: '+await exports.getByLabel('源坐标参考',{exact:true}).inputValue());
    await download('json','point-measurements.json');
    await download('csv','point-measurements.csv');
    await exports.getByLabel('测量导出范围',{exact:true}).selectOption('selected');
    check(await exports.getByRole('button',{name:'导出测量结果',exact:true}).isDisabled(),'Empty selection export enabled');
    await list.first().getByRole('checkbox',{name:/^选择导出/}).check();
    await download('vertices','point-vertices.csv');
    check(!await list.first().getByRole('checkbox',{name:/^显示测量/}).isChecked(),'Export selection changed visibility');
    check(await page.getByTestId('save-state').innerText()===savedState,'Downloads changed project dirty state');
    await exports.getByLabel('源坐标参考',{exact:true}).fill('EPSG:3857');
    await download('geojson','point-measurements.geojson');
    await exports.getByLabel('源坐标参考',{exact:true}).blur();
    await page.keyboard.press('Control+s');await page.waitForFunction(()=>document.querySelector('[data-testid="save-state"]').textContent==='已保存');
    await page.reload();await button('打开数据').click();await page.getByLabel('数据路径').fill(${JSON.stringify(source)});await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();await settle();await button('点云测量').click();await page.locator('.ribbon').getByRole('button',{name:'测量结果',exact:true}).click();
    check(await exports.getByLabel('源坐标参考',{exact:true}).inputValue()==='EPSG:3857','CRS not restored');
    await exports.scrollIntoViewIfNeeded();await page.screenshot({path:${JSON.stringify(path.join(browser.artifacts, 'measurement-export.png'))}});
    await list.last().getByRole('button',{name:'删除测量',exact:true}).click();check(await list.count()===6,'Measurement delete failed');
    await page.locator('.language-picker select').selectOption('en');check(await button('Point cloud measurement').isVisible(),'Measurement locale missing');await page.setViewportSize({width:390,height:844});check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Measurement mobile overflow');await page.screenshot({path:${JSON.stringify(path.join(browser.artifacts, "measurements-mobile.png"))}});
    await page.setViewportSize({width:1440,height:1000});await page.locator('.quick button').first().click();await page.getByLabel('Data path',{exact:true}).fill(${JSON.stringify(tiles)});await page.getByRole('dialog').getByRole('button',{name:'Open',exact:true}).click();await page.locator('.scene-view-pane:not([hidden]) .tiles-viewport').waitFor();check(await button('Point cloud measurement').isDisabled(),'Point measurement enabled on Tiles');await page.keyboard.press('r');check(await button('Point cloud measurement').isDisabled(),'Point shortcut changed render view');
    check(errors.length===0,errors.join(';'));return {passed:true,tools:7,checks:['shortcuts','continuous rectangle/polygon','polygon backspace/enter','temporary navigation','point snapping','full-cloud volume','save/reopen','visibility/name/delete','input isolation','English/mobile'],errors};
  }`);
  const output = JSON.parse(await readFile(path.join(browser.artifacts, 'point-measurements.json'), 'utf8'));
  assert.equal(output.measurements.length, 7);
  assert.equal(output.measurements[0].visible, false);
  const metadata = JSON.parse(await readFile(path.join(source, 'metadata.json'), 'utf8'));
  for (const m of output.measurements)
    assert.deepEqual(m.sourcePoints, m.points.map(p => p.map((n, i) => n + metadata.offset[i])));
  assert.ok(output.measurements.find(m => m.type === 'volume').result.coverage > 0);
  const csv = await readFile(path.join(browser.artifacts, 'point-measurements.csv'), 'utf8');
  assert.ok(csv.startsWith('\ufeffid,name,'));
  assert.ok(csv.includes('POLYGON Z (('));
  assert.ok(csv.includes('POINT Z ('));
  const vertices = await readFile(path.join(browser.artifacts, 'point-vertices.csv'), 'utf8');
  assert.equal(vertices.trim().split(/\r?\n/).length, 2);
  const geo = JSON.parse(await readFile(path.join(browser.artifacts, 'point-measurements.geojson'), 'utf8'));
  assert.equal(geo.features.length, 1);
  assert.equal(geo.features[0].geometry.type, 'Point');
  assert.equal(geo.features[0].geometry.coordinates.length, 2);
  assert.deepEqual(geo.features[0].properties.source_points, output.measurements[0].sourcePoints);
} finally {
  try {
    browser?.close();
  } finally {
    await service.close();
  }
}
