import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {startTestServer} from '../helpers/server.mjs';
import {createBrowser} from '../helpers/browser.mjs';
import {createForestFixture} from '../fixtures/generate.mjs';
const service=await startTestServer();let browser;
try{
  const source=await createForestFixture(path.join(service.home,'cloud')),destination=path.join(service.home,'batch');browser=createBrowser('batch-export');browser.open(service.url);
  browser.run(`async page=>{
    const errors=[];page.on('pageerror',e=>errors.push(e.message));const button=name=>page.getByRole('button',{name,exact:true}).first();await page.evaluate(()=>localStorage.setItem('sceneloom.locale','zh-CN'));await page.reload();
    await button('打开数据').click();await page.getByLabel('数据路径').fill(${JSON.stringify(source)});await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();await page.waitForFunction(()=>!!document.querySelector('canvas'));
    await button('工程').click();await button('导出编辑点云').click();const dialog=page.getByRole('dialog');await dialog.getByLabel('输出分组').selectOption('classification');await dialog.getByLabel('输出格式').selectOption('laz');await dialog.getByLabel('新的批量输出目录').fill(${JSON.stringify(destination)});
    for(const width of [1440,390]){await page.setViewportSize({width,height:900});if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('Batch dialog overflows');}
    await dialog.getByRole('button',{name:'开始导出',exact:true}).click();let done;for(let i=0;i<200;i++){const {jobs}=await(await page.request.get(${JSON.stringify(service.url+'/api/jobs')})).json();done=jobs.find(j=>j.toolId==='builtin.batch-export');if(done?.status==='failed')throw Error(done.error);if(done?.status==='succeeded')break;await page.waitForTimeout(100);}if(done?.status!=='succeeded')throw Error('Batch timed out');
    await page.locator('.language-picker select').selectOption('en');if(errors.length)throw Error(errors.join(';'));return {passed:true,checks:['class grouping','LAZ','manifest publication','mobile layout','English'],errors};
  }`);
  const manifest=JSON.parse(await readFile(path.join(destination,'results','manifest.json'),'utf8'));if(manifest.outputs.length!==2||manifest.sourceScans!==1)throw Error('Invalid batch manifest');
}finally{try{browser?.close();}finally{await service.close();}}
