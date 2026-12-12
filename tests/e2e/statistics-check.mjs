import path from 'node:path';
import {startTestServer} from '../helpers/server.mjs';
import {createBrowser} from '../helpers/browser.mjs';
import {createForestFixture} from '../fixtures/generate.mjs';
const service=await startTestServer();let browser;
try{
  const source=await createForestFixture(path.join(service.home,'cloud'));browser=createBrowser('statistics');browser.open(service.url);
  browser.run(`async page=>{
    const errors=[];page.on('pageerror',e=>errors.push(e.message));const button=name=>page.getByRole('button',{name,exact:true}).first(),check=(ok,message)=>{if(!ok)throw Error(message)};
    await page.setViewportSize({width:1500,height:1000});await page.evaluate(()=>localStorage.setItem('sceneloom.locale','zh-CN'));await page.reload();
    await button('打开数据').click();await page.getByLabel('数据路径').fill(${JSON.stringify(source)});await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();
    const settle=()=>page.waitForFunction(()=>{const d=JSON.parse(document.querySelector('canvas[data-diagnostics]')?.dataset.diagnostics||'{}');return d.settled&&d.loading===0&&d.visiblePoints>0;});await settle();
    await page.locator('.ribbon').getByRole('button',{name:'属性统计',exact:true}).click();await page.getByLabel('统计字段',{exact:true}).selectOption({label:'classification (uint8)'});await page.getByLabel('直方图分箱数',{exact:true}).fill('3');await button('全量统计').click();await page.getByTestId('statistics-valid').waitFor();
    check(Number(await page.getByTestId('statistics-valid').textContent())>1000,'not full statistics');check(await page.getByTestId('statistics-min').textContent()==='2','wrong minimum');
    const download=await page.request.get(new URL(await page.getByRole('link',{name:'导出统计 CSV',exact:true}).getAttribute('href'),page.url()).href);check(download.ok()&&(await download.text()).includes('classification'),'CSV unavailable');
    await page.getByRole('button',{name:'统计分箱 1',exact:true}).click();await settle();await page.waitForFunction(()=>JSON.parse(document.querySelector('canvas[data-diagnostics]').dataset.diagnostics).selectedPoints>0);check(await page.getByTestId('operation-count').textContent()==='0','histogram selection edited source');
    await page.getByLabel('统计范围',{exact:true}).selectOption('selection');await button('全量统计').click();await page.waitForFunction(()=>document.querySelector('[data-testid="statistics-max"]')?.textContent==='2');
    await page.getByLabel('直方图分箱数',{exact:true}).fill('4');await page.getByText('统计已过期，请刷新',{exact:true}).waitFor();check(await page.getByRole('button',{name:'统计分箱 1',exact:true}).isDisabled(),'stale histogram accepted');
    await page.locator('.language-picker select').selectOption('en');await button('Compute full statistics').waitFor();await page.setViewportSize({width:390,height:844});check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'mobile overflow');
    check(!errors.length,errors.join(';'));return {passed:true,checks:['full counts','CSV','histogram to selection','selection scope','stale state','English/mobile'],errors};
  }`);
}finally{try{browser?.close();}finally{await service.close();}}
