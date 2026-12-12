import path from 'node:path';
import {writeFile} from 'node:fs/promises';
import {startTestServer} from '../helpers/server.mjs';
import {createBrowser} from '../helpers/browser.mjs';
import {createForestFixture} from '../fixtures/generate.mjs';

const service=await startTestServer();let browser;
try{
  const source=await createForestFixture(path.join(service.home,'cloud'));browser=createBrowser('denoise');browser.open(service.url);
  const report=browser.run(`async page=>{
    const errors=[];page.on('pageerror',e=>errors.push(e.message));const check=(ok,message)=>{if(!ok)throw Error(message)},button=name=>page.getByRole('button',{name,exact:true}).first();
    await page.setViewportSize({width:1500,height:1000});await page.evaluate(()=>localStorage.setItem('sceneloom.locale','zh-CN'));await page.reload();
    await button('打开数据').click();await page.getByLabel('数据路径').fill(${JSON.stringify(source)});await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();
    const settle=()=>page.waitForFunction(()=>{const d=JSON.parse(document.querySelector('canvas[data-diagnostics]')?.dataset.diagnostics||'{}');return d.settled&&d.loading===0&&d.visiblePoints>0;});await settle();
    await page.locator('.ribbon').getByRole('button',{name:'点云去噪',exact:true}).click();
    await page.getByLabel('去噪方法',{exact:true}).selectOption('radius');await page.getByLabel('邻域半径（m）',{exact:true}).fill('0.6');await page.getByLabel('最少邻点数（不含自身）',{exact:true}).fill('4');
    await button('计算去噪候选').click();await button('恢复算法候选').waitFor();await settle();
    await page.waitForFunction(()=>JSON.parse(document.querySelector('canvas[data-diagnostics]').dataset.diagnostics).selectedPoints>0);
    check(await page.getByTestId('operation-count').textContent()==='0','candidate preview applied an edit');
    await page.getByLabel('最少邻点数（不含自身）',{exact:true}).fill('5');await button('计算去噪候选').click();await button('恢复算法候选').waitFor();await page.getByText('复用邻域缓存：是',{exact:false}).waitFor();
    await button('属性选择').click();await page.getByLabel('属性字段 1',{exact:true}).selectOption({label:'classification (uint8)'});await page.getByLabel('比较方式 1',{exact:true}).selectOption('eq');await page.getByLabel('条件值 1',{exact:true}).fill('2');
    await page.locator('.attribute-select-panel').getByRole('combobox').last().selectOption('difference');await button('生成选区').click();await settle();
    await page.getByLabel('邻域半径（m）',{exact:true}).fill('0.7');check(await button('删除候选').isDisabled(),'stale result accepted');await page.getByLabel('邻域半径（m）',{exact:true}).fill('0.6');
    await page.getByLabel('候选目标类别',{exact:true}).selectOption('7');await button('将候选标为当前类别').click();await page.waitForFunction(()=>document.querySelector('[data-testid="operation-count"]').textContent==='1');await settle();
    check(await page.getByTestId('operation-count').textContent()==='1','candidate apply not atomic');await button('撤销').click();await settle();check(await page.getByTestId('operation-count').textContent()==='0','undo failed');await button('重做').click();await settle();
    await page.locator('.ribbon').getByRole('button',{name:'保存工程',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[data-testid="save-state"]').textContent==='已保存');
    await page.reload();await button('打开数据').click();await page.getByLabel('数据路径').fill(${JSON.stringify(source)});await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();await settle();check(await page.getByTestId('operation-count').textContent()==='1','mask did not reopen');
    await page.locator('.ribbon').getByRole('button',{name:'点云去噪',exact:true}).click();await page.locator('.language-picker select').selectOption('en');await button('Compute noise candidates').waitFor();
    await page.setViewportSize({width:390,height:844});check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'mobile overflow');
    await page.screenshot({path:${JSON.stringify(path.join(browser.artifacts,'denoise.png'))}});check(!errors.length,errors.join(';'));return {passed:true,errors,checks:['radius candidates','cached counts','manual attribute correction','loaded preview','stale input','classify','atomic undo/redo','save/reopen masks','English/mobile']};
  }`);await writeFile(path.join(browser.artifacts,'denoise-report.txt'),report);
}finally{try{browser?.close();}finally{await service.close();}}
