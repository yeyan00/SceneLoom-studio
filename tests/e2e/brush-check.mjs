import path from "node:path";
import { writeFile } from "node:fs/promises";
import { startTestServer } from "../helpers/server.mjs";
import { createBrowser } from "../helpers/browser.mjs";
import { createPotreeFixture } from "../fixtures/generate.mjs";
const service = await startTestServer();
let browser;
try {
  const source =
    process.env.SCENELOOM_PERF_POTREE ||
    (await createPotreeFixture(path.join(service.home, "points")));
  browser = createBrowser("brush");
  browser.open(service.url);
  const report = browser.run(`async page => {
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const check=(ok,message)=>{if(!ok)throw Error(message)},button=name=>page.getByRole('button',{name,exact:true}).first();
    await page.setViewportSize({width:1600,height:1000});await page.evaluate(()=>localStorage.setItem('sceneloom.locale','zh-CN'));await page.reload();
    await button('打开数据').click();await page.getByLabel('数据路径').fill(${JSON.stringify(source)});await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();
    const settle=()=>page.waitForFunction(()=>{const d=JSON.parse(document.querySelector('canvas')?.dataset.diagnostics||'{}');return d.settled&&d.loading===0&&d.visiblePoints>0;});await settle();
    const selected=async()=>{const after=Date.now()+200;await page.waitForFunction(after=>{const d=JSON.parse(document.querySelector('canvas')?.dataset.diagnostics||'{}');return d.sampledAt>=after&&d.settled&&d.loading===0;},after);return page.locator('canvas').evaluate(c=>JSON.parse(c.dataset.diagnostics).selectedPoints);};
    const count=async()=>Number(await page.getByTestId('operation-count').textContent());
    await button('分类画刷').click();const box=await page.getByTestId('view-main').boundingBox(),x=box.x+box.width*.4,y=box.y+box.height*.5;
    await page.mouse.move(x,y);await page.keyboard.press('Equal');check(Number(await page.getByLabel('画刷直径').inputValue())>48,'size shortcut failed');await page.keyboard.press('Minus');
    await page.mouse.down();await page.mouse.move(x+box.width*.25,y,{steps:24});
    const liveCount=await selected();check(liveCount>0,'brush has no live selection feedback');check(await count()===0,'preview committed edits');
    const feedback = await page.locator('canvas').evaluate(c=>JSON.parse(c.dataset.brushMetrics||'[]'));
    check(feedback.length>0&&feedback.every(f=>f.cameraLocked),'brush feedback was starved or camera moved during a stroke');
    await page.keyboard.down('Space');check(!(await page.locator('[data-testid="view-main"] .selection-overlay').getAttribute('class')).includes('passive'),'space navigated during stroke');await page.keyboard.up('Space');
    await page.mouse.up();const strokeCount=await selected();check(await count()===0,'released stroke committed edits');
    await button('撤销').click();check(await selected()===0,'brush selection undo failed');await button('重做').click();check(await selected()===strokeCount,'brush selection redo failed');
    await button('应用分类').click();await settle();check(await count()===1,'brush classification not atomic');
    await button('撤销').click();check(await count()===0,'classification undo failed');check(await selected()===strokeCount,'classification undo lost selection');await button('重做').click();await settle();
    await page.mouse.move(x,y+30);await page.mouse.down();await page.mouse.move(x+80,y+30,{steps:5});await page.keyboard.press('Escape');await page.mouse.up();check(await selected()===0,'cancel retained preview');check(await count()===1,'cancel committed edits');
    const before=await page.locator('canvas').evaluate(c=>JSON.stringify(JSON.parse(c.dataset.diagnostics).mainCamera));
    await page.keyboard.down('Space');await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+30,y+10,{steps:4});await page.mouse.up();await page.keyboard.up('Space');
    await page.waitForFunction(before=>JSON.stringify(JSON.parse(document.querySelector('canvas').dataset.diagnostics).mainCamera)!==before,before);
    await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+100,y,{steps:4});await page.keyboard.press('Control+s');await page.mouse.up();
    await page.waitForFunction(()=>document.querySelector('[data-testid="save-state"]').textContent==='已保存');check(await count()===1,'save applied unconfirmed stroke');check(await selected()>0,'save discarded pending stroke');
    await page.mouse.down();await page.keyboard.press('Control+Enter');check(await count()===1,'shortcut applied during stroke');
    await page.keyboard.press('Escape');await page.mouse.up();
    await page.keyboard.press('Control+Enter');await settle();check(await count()===2,'pending stroke could not apply after save');
    await page.locator('[title="打开点云分类面板"]').click();await button('悬浮分类面板').click();await settle();
    for(const diameter of [16,48,160,512]) {
      await page.getByLabel('画刷直径').fill(String(diameter));await page.mouse.move(x,y);await page.mouse.down();
      for(let i=0;i<30;i++)await page.mouse.move(x+box.width*.3*i/29,y+Math.sin(i/5)*60);
      await page.mouse.up();check(await selected()>0,'brush diameter selected no points: '+diameter);await button('应用分类').click();await settle();
    }
    await page.getByLabel('画刷直径').fill('48');await page.mouse.move(x,y);await page.mouse.down();
    for(let i=0;i<240;i++){await page.mouse.move(x+box.width*.3*i/239,y+Math.sin(i/12)*90);if(i===100)await page.keyboard.press('Equal');}
    await page.mouse.up();await selected();check(await count()===6,'long stroke applied prematurely');await button('应用分类').click();await settle();
    await button('保存工程').click();await page.waitForFunction(()=>document.querySelector('[data-testid="save-state"]').textContent==='已保存');
    const saved=await page.evaluate(async source=>(await(await fetch('/api/open',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:source})})).json()).dataset,${JSON.stringify(source)});
    check(saved.session.cursor===7,'saved brush cursor mismatch');check(saved.session.operations.every(op=>op.selection.kind==='brush'),'brush geometry not persisted');check(saved.session.operations.at(-1).selection.samples.length>=200,'long variable-radius stroke truncated');
    await button('关闭点云分类面板').click();await page.reload();await button('打开数据').click();await page.getByLabel('数据路径').fill(saved.projectPath);await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();await settle();check(await count()===7,'reopen lost applied brush edits');
    await button('分类画刷').click();await page.getByLabel('限制选择深度').check();await page.getByLabel('以落笔点为深度中心').check();
    await page.getByLabel('深度厚度').fill('2');
    const center=await page.getByTestId('view-main').boundingBox();
    await page.mouse.click(center.x+center.width/2,center.y+center.height/2);
    const depthCount=await selected();check(depthCount>0,'picked depth missed its anchor');
    await button('应用分类').click();await settle();await button('保存工程').click();
    await page.waitForFunction(()=>document.querySelector('[data-testid="save-state"]').textContent==='已保存');
    const last=await page.evaluate(async path=>(await(await fetch('/api/open',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path})})).json()).dataset.session.operations.at(-1),saved.projectPath);
    check(last.selection.kind==='intersection'&&last.selection.children[1].depth.length===2,'picked depth was not persisted');
    await page.getByLabel('限制选择深度').uncheck();
    await page.locator('.language-picker select').selectOption('en');await button('Classification brush').click();await page.getByLabel('Brush diameter').fill('48');await page.keyboard.press('BracketRight');check(await page.getByLabel('Brush diameter').inputValue()==='48','shortcut intercepted numeric input');
    await page.setViewportSize({width:390,height:844});check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'brush mobile overflow');await page.screenshot({path:${JSON.stringify(path.join(browser.artifacts, "brush-mobile.png"))}});
    check(!errors.length,errors.join(';'));return {passed:true,liveCount,strokeCount,checks:['live selection feedback','explicit application','selection and edit undo/redo','cancel','temporary navigation','save does not apply','four diameters','240-sample variable radius','save/reopen','English mobile']};
  }`);
  await writeFile(path.join(browser.artifacts, "brush-report.txt"), report);
} finally {
  browser?.close();
  await service.close();
}
