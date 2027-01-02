import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {startTestServer} from '../helpers/server.mjs';
import {createForestFixture} from '../fixtures/generate.mjs';

const rounds=Number(process.argv[2]||10);
assert.ok(Number.isSafeInteger(rounds)&&rounds>=10);
const service=await startTestServer();
let browser,step=0;
try {
  const source=await createForestFixture(path.join(service.home,'cycle'));
  const file=path.join(source,'octree.bin'),bytes=await readFile(file);
  const total=bytes.length/13, ground=861, canopy=total-ground;
  browser=await chromium.launch({channel:'chrome'});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  const btn=name=>page.getByRole('button',{name,exact:true}).first();
  const panel=page.getByTestId('pointcloud-classes');
  const box=id=>panel.getByLabel(`显示类别 ${id}`,{exact:true});
  const row=id=>box(id).locator('..').locator('button');
  const check=async (n,selected=0,visible=total)=>{
    const handle=await page.waitForFunction(([n,s,v])=>{
      const d=JSON.parse(document.querySelector('canvas[data-diagnostics]')?.dataset.diagnostics||'{}');
      return document.querySelector('[data-testid=operation-count]')?.textContent===String(n)&&d.settled&&!d.loading&&d.visiblePoints===v&&d.selectedPoints===s;
    },[n,selected,visible]);
    await handle.dispose();
  };
  async function open(n,pending=false){
    await page.goto(service.url);
    await btn('打开数据').click();await page.getByLabel('数据路径').fill(source);
    await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();
    await check(n,pending?canopy:0);await btn('点云编辑').click();
    await page.locator('[title="打开点云分类面板"]').click();await btn('矩形工具').click();
  }
  const persisted=async()=> (await service.api('/open',{path:source})).dataset;
  const save=async()=>{
    const response=page.waitForResponse(r=>r.url().endsWith('/save'));
    await page.keyboard.press('Control+s');assert.ok((await response).ok());
    await page.waitForFunction(()=>document.querySelector('[data-testid=save-state]')?.textContent==='已保存');
  };
  const expected=[];
  let current=5,branches=0,redos=0,recoveries=0;
  await open(0);
  for(step=0;step<rounds;step++){
    const isolate=step%3===0;
    const hidden=isolate?Array.from({length:256},(_,k)=>k).filter(k=>k!==current):[2];
    if(isolate)await row(current).click({button:'right'});else await box(2).uncheck();
    await check(step,0,canopy);
    const b=await page.getByTestId('view-main').boundingBox();
    await page.mouse.move(b.x+3,b.y+3);await page.mouse.down();
    await page.mouse.move(b.x+b.width-3,b.y+b.height-3);await page.mouse.up();
    const recovering=step%50===9;
    const recovery=recovering?page.waitForResponse(r=>r.url().endsWith('/session')&&r.request().postDataJSON()?.interaction?.selection!=null&&r.request().postDataJSON().workspace.renderStyle.hiddenClasses.length===0):null;
    await panel.getByText('全部显示',{exact:true}).click();
    await check(step,canopy);
    if(recovering){
      const pending=await recovery;
      assert.ok(pending.ok());assert.equal((await persisted()).recovered,true);
      await open(step,true);recoveries++;
    }
    let target=current===5?6:5;
    await row(target).click();await btn('应用分类到选区').click();await check(step+1);
    if(step%7===0){
      await page.keyboard.press('Control+z');await check(step,canopy);
      if(step%21===0){
        target=3;await row(target).click();await btn('应用分类到选区').click();branches++;
        assert.ok(await page.locator('.ribbon').getByRole('button',{name:'重做',exact:true}).isDisabled());
      }else{await page.keyboard.press('Control+y');redos++;}
      await check(step+1);
    }
    await box(target).uncheck();await check(step+1,0,ground);
    await box(target).check();await check(step+1);
    expected.push([target,hidden]);current=target;
    if((step+1)%50===0||step+1===rounds){
      await save();const {session}=await persisted();
      assert.equal(session.cursor,step+1);
      assert.deepEqual(session.operations.map(o=>[o.category,o.hiddenClasses]),expected);
      await open(step+1);console.log('verified',step+1,'cycles');
    }
  }
  const ds=await persisted(),out=path.join(service.home,'cycles.las');
  const {id}=await service.api(`/datasets/${ds.id}/export`,{sourceRevision:ds.revision,operations:ds.session.operations,cursor:rounds,file:out});
  let job=await service.api('/jobs/'+id);
  for(let i=0;i<300&&job.status==='running';i++){await page.waitForTimeout(100);job=await service.api('/jobs/'+id);}
  assert.equal(job.status,'succeeded',job.error);
  const las=await readFile(out);
  assert.equal(Number(las.readBigUInt64LE(247)),total);
  for(let i=0;i<total;i++){
    const p=las.readUInt32LE(96)+i*las.readUInt16LE(105);
    for(let j=0;j<3;j++)assert.equal(las.readInt32LE(p+j*4),bytes.readInt32LE(i*13+j*4));
    assert.equal(las[p+16],bytes[i*13+12]===2?2:current);
  }
  assert.deepEqual(await readFile(file),bytes);assert.deepEqual(errors,[]);
  console.log({rounds,ground,canopy,current,branches,redos,recoveries});
}catch(e){console.error('cycle',step);throw e;}
finally{await browser?.close();await service.close();}
