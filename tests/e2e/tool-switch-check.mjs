import path from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import {startTestServer} from '../helpers/server.mjs';
import {createBrowser} from '../helpers/browser.mjs';
import {createPotreeFixture} from '../fixtures/generate.mjs';

const service=await startTestServer();let browser;
try {
  const sources=[];
  for(const name of ['Switch A','Switch B']){
    const folder=await createPotreeFixture(path.join(service.home,name)),metadata=JSON.parse(await readFile(path.join(folder,'metadata.json'),'utf8'));
    metadata.name=name;await writeFile(path.join(folder,'metadata.json'),JSON.stringify(metadata));sources.push(folder);
  }
  browser=createBrowser('tool-switch');browser.open(service.url);
  const report=browser.run(`async page=>{
    page.on('dialog',dialog=>dialog.accept());const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const check=(value,message)=>{if(!value)throw Error(message);},button=name=>page.getByRole('button',{name,exact:true}).first(),toolbar=page.getByRole('toolbar',{name:'点云工具栏'});
    await page.setViewportSize({width:1500,height:1000});await page.evaluate(()=>localStorage.setItem('sceneloom.locale','zh-CN'));await page.reload();
    const open=async source=>{await page.getByTestId('project-data-tree').getByRole('button',{name:'添加点云',exact:true}).click();await page.getByLabel('数据路径').fill(source);await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();await settle();};
    const diag=()=>page.locator('canvas[data-diagnostics]').getAttribute('data-diagnostics').then(JSON.parse),settle=async()=>{const after=Date.now()+100;await page.waitForFunction(after=>{const d=JSON.parse(document.querySelector('canvas[data-diagnostics]')?.dataset.diagnostics||'{}');return d.sampledAt>=after&&d.settled&&!d.loading&&d.visiblePoints>0;},after);};
    const click=async(x,y,id='main')=>{const b=await page.getByTestId('view-'+id).boundingBox();await page.mouse.click(b.x+b.width*x,b.y+b.height*y);};
    const move=async(x,y,id='main')=>{const b=await page.getByTestId('view-'+id).boundingBox();await page.mouse.move(b.x+b.width*x,b.y+b.height*y,{steps:5});};
    const draft=()=>page.getByTestId('view-main').evaluate(el=>el.querySelector('.selection-overlay polygon')?.getAttribute('points')||'');
    const emptyDraft=async()=>check((await draft()||'').trim()==='','unfinished outline survived switch');
    const saveScope=async()=>{await page.keyboard.press('Control+s');await page.waitForFunction(()=>document.querySelector('[data-testid="save-state"]').textContent==='已保存');const result=await(await page.request.post(${JSON.stringify(service.url+'/api/open')},{data:{path:${JSON.stringify(sources[0])}}})).json();return result.dataset.session.workspace;};
    await open(${JSON.stringify(sources[0])});
    // Polygon/rectangle drafts and captured pointers must not leak into another tool.
    await page.keyboard.press('l');await click(.3,.3);await click(.7,.3);await page.keyboard.press('r');await emptyDraft();await click(.5,.5);await page.keyboard.press('Enter');check(!await page.locator('.selection-action-bar').count(),'polygon unexpectedly committed after switch');
    await move(.3,.3);await page.mouse.down();await move(.7,.7);await page.keyboard.press('i');await page.mouse.up();await emptyDraft();check(!await page.locator('.selection-action-bar').count(),'rectangle committed on stale pointerup');
    // Same-tool reactivation and the Ribbon use the same fresh range state.
    await page.keyboard.press('c');await click(.2,.5);await click(.8,.5);await page.locator('.ribbon').getByRole('button',{name:'剖面',exact:true}).click();await emptyDraft();await click(.2,.5);check(await page.getByText('点击剖面中线终点',{exact:true}).count()>0,'same-tool restart reused endpoints');await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+C');await click(.25,.5);await click(.75,.5);await move(.5,.65);await page.keyboard.press('c');await emptyDraft();await click(.2,.5);await click(.8,.5);await click(.5,.54);await settle();check((await diag()).views===4,'range switch failed to create section');
    const fixed=await saveScope();check(!!fixed.section&&!fixed.region,'both range types active');
    // Cancelling a redraw preserves the completed range and original four-view layout.
    await page.keyboard.press('c');await click(.2,.5);await click(.8,.5);await page.locator('.ribbon').getByRole('button',{name:'剖面',exact:true}).click();await page.keyboard.press('Escape');await settle();check((await diag()).views===4,'cancelled redraw left main maximized');check(JSON.stringify((await saveScope()).section)===JSON.stringify(fixed.section),'cancelled redraw destroyed old section');
    await page.keyboard.press('Shift+C');await click(.3,.5);await click(.7,.5);await move(.5,.65);await page.keyboard.press('Control+z');await emptyDraft();await page.keyboard.press('v');await settle();check(JSON.stringify((await saveScope()).section)===JSON.stringify(fixed.section),'cancelled region preview changed old section');
    // A completed selection stays pending across selection tools and blocks new ranges.
    await page.keyboard.press('r');await move(.2,.3,'section');await page.mouse.down();await move(.8,.8,'section');await page.mouse.up();await settle();const selected=(await diag()).selectedPoints;check(selected>0,'no selection');
    await page.keyboard.press('c');check(await toolbar.getByRole('button',{name:'矩形工具',exact:true}).getAttribute('aria-pressed')==='true','range shortcut replaced pending selection');check((await diag()).selectedPoints===selected,'range shortcut lost selection');
    await page.keyboard.press('b');await move(.3,.5);await page.mouse.down();await move(.7,.5);await page.keyboard.press('l');await page.mouse.up();await settle();check((await diag()).selectedPoints===selected,'unfinished brush committed while switching');await emptyDraft();
    await page.locator('.selection-action-bar').getByRole('button',{name:'放弃选区',exact:true}).click();
    // Temporary navigation cannot remain stuck after a tool or modal transition.
    await page.keyboard.press('r');await page.keyboard.down('Space');await page.keyboard.press('l');check(!(await page.getByTestId('view-main').locator('.selection-overlay').getAttribute('class')).includes('passive'),'temporary navigation stuck after tool switch');await page.keyboard.up('Space');
    await click(.3,.3);await button('设置').click();await page.getByRole('button',{name:'关闭对话框',exact:true}).click();await emptyDraft();
    check(await button('设置').evaluate(el=>el===document.activeElement),'settings trigger did not regain focus');
    await page.keyboard.press('Enter');await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape');
    const overlay=page.getByTestId('view-main').locator('.selection-overlay');await overlay.focus();
    check(await overlay.evaluate(el=>el===document.activeElement),'drawing area did not receive focus');
    await page.keyboard.press('Enter');check(!await page.locator('.selection-action-bar').count(),'modal committed stale drawing');
    await button('属性选择').click();await page.keyboard.press('r');check(await page.locator('.attribute-select-panel').count()===0,'attribute panel survived tool switch');
    // A cancelled region preview restores its actual rendered boundary, not only React state.
    await button('清除剖面').click();await page.keyboard.press('Shift+C');await click(.3,.5);await click(.7,.5);await click(.5,.65);await settle();const region=await saveScope();check(!!region.region&&!region.section,'section remained active after region');
    await page.keyboard.press('Shift+C');await click(.35,.5);await click(.65,.5);await move(.5,.58);await page.keyboard.press('Control+z');await page.keyboard.press('v');await settle();check((await diag()).views===4,'region cancel lost layout');check(JSON.stringify((await saveScope()).region)===JSON.stringify(region.region),'preview region became persisted');
    // Switching between measurement and edit tools discards only the measurement draft.
    await button('清除区域').click();await button('点云测量').click();await page.locator('.ribbon').getByRole('button',{name:'多段线测距',exact:true}).click();
    const m=(await diag()).mainCamera,p=[20,20,8,1],q=[0,1,2,3].map(i=>p.reduce((s,v,j)=>s+v*m[j*4+i],0));await click((q[0]/q[3]+1)/2,(1-q[1]/q[3])/2);
    await page.locator('[data-measurement-draft="true"]').first().waitFor();await page.locator('.ribbon').getByRole('button',{name:'多段线测距',exact:true}).click();check(await page.locator('[data-measurement-draft="true"]').count()===0,'same measurement tool retained draft');await click((q[0]/q[3]+1)/2,(1-q[1]/q[3])/2);await page.locator('[data-measurement-draft="true"]').first().waitFor();await page.keyboard.press('r');check(await page.locator('[data-measurement-draft="true"]').count()===0,'measurement draft survived tool switch');
    // Dataset changes must not retain an open attribute panel or a previous gesture.
    await button('属性选择').click();await open(${JSON.stringify(sources[1])});check(!await page.locator('.attribute-select-panel').count(),'attribute panel crossed datasets');await page.keyboard.press('l');await click(.3,.3);
    await page.getByTestId('project-data-tree').getByRole('button',{name:/Switch A.*Potree/}).click();await settle();await page.keyboard.press('Enter');await emptyDraft();check(!await page.locator('.selection-action-bar').count(),'draft crossed datasets');
    check(!errors.length,errors.join(';'));return {passed:true,errors,checks:['polygon and rectangle draft isolation','pointer capture cancellation','same-tool restart via Ribbon','range-type switching','cancel redraw preserves committed scope','pending selection guard','brush cancellation','temporary navigation reset','modal cancellation','attribute panel lifecycle','region preview rollback','measurement cancellation','dataset isolation']};
  }`);
  await writeFile(path.join(browser.artifacts,'tool-switch-report.txt'),report);
} finally {try{browser?.close();}finally{await service.close();}}
