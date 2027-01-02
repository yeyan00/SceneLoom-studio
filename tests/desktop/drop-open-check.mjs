import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';
import {createPotreeFixture} from '../fixtures/generate.mjs';

const {version} = JSON.parse(await fs.readFile('package.json','utf8'));
const shell=path.resolve('release/SceneLoom-Studio-'+version+'-win-x64');
const home=await fs.mkdtemp(path.resolve('build/drop-test-'));
let child,page,browser;
try {
  await fs.copyFile(path.join(shell,'SceneLoom.exe'),path.join(home,'SceneLoom.exe'));
  await fs.symlink(path.join(shell,'runtime'),path.join(home,'runtime'),'junction');
  await fs.symlink(path.join(shell,'app'),path.join(home,'app'),'junction');
  const portServer=net.createServer();
  await new Promise(resolve=>portServer.listen(0,'127.0.0.1',resolve));
  const port=portServer.address().port;
  await new Promise(resolve=>portServer.close(resolve));
  child=spawn(path.join(home,'SceneLoom.exe'),['--test-cdp-port',String(port)],{
    cwd:home,env:{...process.env,SCENELOOM_PROJECT_ROOT:path.join(home,'projects')},windowsHide:true});
  for(let i=0;i<100&&!page&&child.exitCode===null;i++){
    if(!browser)browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(()=>null);
    page=browser?.contexts()[0].pages().find(p=>p.url().startsWith('http://127.0.0.1:'));
    if(!page)await delay(200);
  }
  assert.ok(page,'Desktop did not start');
  page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const opens=[];page.on('request',req=>{if(req.url().endsWith('/api/open'))opens.push(req.postDataJSON().path)});
  await page.locator('.welcome').waitFor();
  const emit=(event,paths=[])=>page.evaluate(({event,paths})=>window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{
    event:'tauri://drag-'+event,payload:{paths,position:{x:120,y:140}}
  }),{event,paths});
  const cloud=await createPotreeFixture(path.join(home,'点云 测试'));
  await emit('enter',[cloud]);await page.locator('.desktop-drop').waitFor();
  await emit('leave');await page.locator('.desktop-drop').waitFor({state:'detached'});
  await emit('drop',[cloud,'another']);await page.locator('footer').getByText(/一次拖入|at a time/).waitFor();
  await page.locator('.quick button').first().click();await page.getByRole('dialog').waitFor();
  await emit('drop',[cloud]);await page.keyboard.press('Escape');
  await page.locator('[role=dialog]').waitFor({state:'detached'});
  assert.equal(opens.length,0);
  await emit('drop',[cloud]);await page.locator('canvas[data-diagnostics]').waitFor();
  assert.deepEqual(opens,[cloud]);
  const project=path.join(home,'测区.sceneloom');await fs.mkdir(project);
  const entry=path.join(project,'project.sceneloom.json');
  await fs.writeFile(entry,JSON.stringify({format:'SceneLoom',version:2,resources:[] }));
  page.on('dialog',d=>d.accept());
  for(const source of [project,entry]){
    const loaded=page.waitForResponse(r=>r.url().endsWith('/api/open'));
    await emit('drop',[source]);const res=await loaded;
    assert.equal(res.status(),200);
    await page.locator('canvas[data-diagnostics]').waitFor({state:'detached'});
    await page.waitForFunction(()=>!document.querySelector('.project-data-heading button:last-child:disabled'));
  }
  assert.deepEqual(opens,[cloud,project,entry]);assert.deepEqual(errors,[]);
  console.log({opens:opens.length,errors,bytes:(await fs.stat(entry)).size});
}catch(e){
  console.log(await page?.locator('body').innerText({timeout:1000}).then(t=>t.slice(-500)).catch(()=>''));
  console.log(await fs.readFile(path.join(home,'data/logs/backend.stderr.log'),'utf8').then(s=>s.slice(-500)).catch(()=>''));
  throw e;
}finally{
  await page?.evaluate(()=>window.__TAURI_INTERNALS__.invoke('plugin:window|destroy',{label:'main'})).catch(()=>{});
  await browser?.close().catch(()=>{});
  if(child?.exitCode===null){child.kill();await new Promise(resolve=>child.once('exit',resolve));}
  for(const name of ['app','runtime'])await fs.unlink(path.join(home,name)).catch(()=>{});
  await fs.rm(home,{recursive:true,force:true,maxRetries:5});
}
