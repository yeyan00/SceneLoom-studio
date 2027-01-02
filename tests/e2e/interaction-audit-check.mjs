import path from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {startTestServer} from '../helpers/server.mjs';
import {createPotreeFixture} from '../fixtures/generate.mjs';

const service=await startTestServer(), browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1366,height:768}});
const results={},errors=[],requests=[];
page.setDefaultTimeout(12000);
page.on('pageerror',e=>errors.push(e.message));
page.on('request',r=>{if(r.method()==='POST')requests.push(new URL(r.url()).pathname)});
const button=(name,root=page)=>root.getByRole('button',{name,exact:true}).first();
const tree=page.getByTestId('project-data-tree'),view=page.getByTestId('view-main'),bar=page.locator('.selection-action-bar');
const key=k=>page.keyboard.press(k), count=async()=>Number(await page.getByTestId('operation-count').textContent());
async function open(name){
  const folder=await createPotreeFixture(path.join(service.home,name));
  const file=path.join(folder,'metadata.json');
  await writeFile(file,JSON.stringify({...JSON.parse(await readFile(file)),name}));
  await button('添加数据',tree).click();await page.getByLabel('数据路径').fill(folder);
  await button('打开',page.getByRole('dialog')).click();
  await page.waitForFunction(name=>{const d=JSON.parse(document.querySelector('canvas[data-diagnostics]')?.dataset.diagnostics||'{}');return d.settled&&!d.loading&&d.layers?.some(l=>!l.reference&&l.name===name);},name);
  return folder;
}
async function draw(){
  await key('r');const b=await view.boundingBox();
  await page.mouse.move(b.x+b.width*.35,b.y+b.height*.4);await page.mouse.down();await page.mouse.move(b.x+b.width*.65,b.y+b.height*.6,{steps:4});await page.mouse.up();
}
try{
  await page.goto(service.url);const alpha=await open('Alpha');
  const navigation=page.getByLabel('点云浏览模式',{exact:true});
  await navigation.selectOption('local');await navigation.blur();
  await page.waitForFunction(()=>JSON.parse(document.querySelector('canvas[data-diagnostics]').dataset.diagnostics).navigation.zoomToCursor);
  const box=await view.boundingBox();
  await page.mouse.dblclick(box.x+box.width*.55,box.y+box.height*.5);
  await view.getByRole('status').filter({hasText:'已设置局部旋转中心'}).waitFor();
  results.localOrbit=await navigation.inputValue()==='local';
  await draw();await bar.waitFor();
  await button('文件').click();await key('ArrowDown');await key('Tab');
  results.menuKeyboard=await page.locator('.file-menu-content').evaluate(el=>document.activeElement===el.children[2]);
  await key('Control+z');results.menuUndo=await bar.isVisible();
  await key('Escape');results.menuEscape=!await page.locator('.file-menu-content').isVisible()&&await bar.isVisible();
  if(await page.locator('.file-menu-content').isVisible())await button('关闭文件菜单').evaluate(el=>el.click());
  await button('文件').click();await page.mouse.click(810,416);
  results.outsideClick=!await page.locator('.file-menu-content').isVisible()&&await bar.isVisible();
  if(!await bar.isVisible())await draw();
  await button('导出编辑点云',page.locator('.ribbon')).click();
  const modal=page.getByRole('dialog');await modal.waitFor();
  results.modalFocus=await modal.evaluate(e=>e.contains(document.activeElement));
  await modal.getByLabel('导出范围',{exact:true}).selectOption('selection');
  const text=await modal.innerText();results.exportContext=text.includes('Alpha')&&!text.includes('全量新点云')&&text.includes('未应用');
  await modal.getByLabel('输出 LAS / LAZ 路径').fill('a.las');
  await modal.getByLabel('输出分组').selectOption('classification');
  results.directory=await modal.getByLabel('新的批量输出目录').inputValue()==='';
  await modal.getByLabel('新的批量输出目录').fill('folder');
  await modal.locator('button:not(:disabled)').last().focus();await key('Tab');
  results.modalTab=await modal.evaluate(e=>e.contains(document.activeElement));
  await key('Shift+Tab');results.modalBackTab=await modal.evaluate(e=>document.activeElement===[...e.querySelectorAll('button:not(:disabled)')].at(-1));
  await key('Escape');results.modalEscape=!await modal.isVisible()&&await bar.isVisible();
  if(await modal.isVisible())await button('关闭对话框').click();
  await key('F8');results.focus=!(await tree.isVisible())&&await bar.isVisible();await key('F8');
  await button('应用分类',page.locator('.ribbon')).click();await draw();await bar.waitFor();
  const beta=await open('Beta');await button('显示点云：Beta',tree).click();
  await page.waitForFunction(()=>{const d=JSON.parse(document.querySelector('canvas[data-diagnostics]').dataset.diagnostics);return d.visiblePoints===0&&d.totalVisiblePoints>0;});
  await draw();results.hiddenDraw=!(await bar.isVisible());
  if(await bar.isVisible()&&await button('应用分类',page.locator('.ribbon')).isEnabled())await button('应用分类',page.locator('.ribbon')).click();
  results.hiddenCommit=await count()===0;
  await key('b');const b=await view.boundingBox();await page.mouse.click(b.x+b.width/2,b.y+b.height/2);
  await key('Control+Enter');results.hiddenBrush=!(await bar.isVisible())&&await count()===0;
  await button('显示点云：Beta',tree).click();await draw();await bar.waitFor();
  await button('显示点云：Beta',tree).click();
  results.pendingHidden=await bar.locator('.primary').isDisabled()&&await button('删除选区').isDisabled();
  await button('显示点云：Beta',tree).click();await button('应用分类',page.locator('.ribbon')).click();
  const edits=await count();await key('Control+s');
  await page.waitForFunction(()=>document.querySelector('[aria-label="项目文件路径"]')||document.querySelector('[data-testid=save-state]').textContent==='已保存');
  results.multiSave=await modal.isVisible();
  if(!results.multiSave)await button('保存多数据项目',tree).click();
  await key('Escape');results.cancelSave=!(await modal.isVisible())&&await page.getByTestId('save-state').textContent()==='尚未保存';
  await page.locator('.quick [title="保存工程"]').click();await modal.waitFor();
  const project=path.join(service.home,'audit.sceneloom.json');
  const alphaId=(await service.api('/open',{path:alpha})).dataset.id;
  await page.route(`**/api/datasets/${alphaId}/save`,route=>route.fulfill({status:500,json:{error:'inactive save failure'}}),{times:1});
  await page.getByLabel('项目文件路径').fill(project);await button('保存',modal).click();
  await page.locator('.error').filter({hasText:'inactive save failure'}).waitFor();
  results.partialSave=await modal.isVisible()&&await page.getByTestId('save-state').textContent()==='尚未保存'&&(await service.api('/open',{path:beta})).dataset.savedSession.cursor===1;
  await button('关闭错误').click();requests.length=0;
  await button('保存',modal).click();await modal.waitFor({state:'hidden'});
  results.retryOnlyUnsaved=requests.filter(r=>r.endsWith('/save')).length===1;
  const a=(await service.api('/open',{path:alpha})).dataset;
  results.inactiveSaved=!a.recovered&&a.savedSession?.cursor===1&&!!a.savedSession.interaction&&a.savedSession.workspace.navigationMode==='local';
  await button('显示点云：Alpha',tree).click();requests.length=0;
  const previous=await readFile(project);
  await page.route('**/api/project-collection',route=>route.fulfill({status:500,json:{error:'simulated failure'}}),{times:1});
  await key('Control+s');await page.getByText('simulated failure',{exact:false}).first().waitFor();
  results.failedSave=previous.equals(await readFile(project))&&(await page.locator('.local-badge').textContent()).includes('*');
  await button('关闭错误').click();requests.length=0;await key('Control+s');
  await page.waitForFunction(()=>!document.querySelector('.quick button[title="保存工程"]').disabled);
  results.saveReferences=requests.includes('/api/project-collection')&&JSON.parse(await readFile(project)).resources.some(r=>r.visible===false);
  results.untouchedClouds=!requests.some(r=>r.endsWith('/save'));
  const savedBeta=(await service.api('/open',{path:beta})).dataset;
  results.persisted=!savedBeta.recovered&&savedBeta.savedSession?.cursor===edits&&edits===1;
  await button('添加数据',tree).click();await page.getByLabel('数据路径').fill(project);
  await button('打开',modal).click();await modal.waitFor({state:'hidden'});
  results.reopened=await button('显示点云：Alpha',tree).getAttribute('aria-pressed')==='false'&&await count()===1;
  await button('点云去噪',page.locator('.ribbon')).click();
  let release,entered;
  const held=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve);
  await page.route('**/datasets/*/denoise',async route=>{
    entered();await held;
    await route.fulfill({json:{id:'delayed',status:'succeeded',selection:{kind:'screen',points:[]}}});
  },{times:1});
  await button('计算去噪候选').click();await started;await draw();await bar.waitFor();release();
  await page.locator('#pane-denoise [role=alert]').waitFor();
  results.lateDenoise=await bar.isVisible()&&await count()===1;
  await button('放弃选区').click();
  for(const lang of ['zh-CN','en']){
    await page.locator('.language-picker select').selectOption(lang);
    for(const width of [1366,1093,911]){
      await page.setViewportSize({width,height:Math.round(width*768/1366)});
      results[lang+width]=await page.locator('.ribbon').evaluate(el=>el.scrollWidth-el.clientWidth);
    }
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(Object.entries(results).filter(([,v])=>v!==true&&v!==0),[]);
}finally{console.log(results,errors);await browser.close();await service.close();}
