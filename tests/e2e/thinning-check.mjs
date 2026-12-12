import path from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import {startTestServer} from '../helpers/server.mjs';
import {createBrowser} from '../helpers/browser.mjs';
import {createForestFixture} from '../fixtures/generate.mjs';
const service=await startTestServer();let browser;
try{
  const source=await createForestFixture(path.join(service.home,'cloud')),file=path.join(service.home,'random.csv'),directory=path.join(service.home,'voxels');browser=createBrowser('thinning');browser.open(service.url);
  const report=browser.run(`async page=>{
    const errors=[];page.on('pageerror',e=>errors.push(e.message));const button=name=>page.getByRole('button',{name,exact:true}).first();await page.evaluate(()=>localStorage.setItem('sceneloom.locale','zh-CN'));await page.reload();
    await button('打开数据').click();await page.getByLabel('数据路径').fill(${JSON.stringify(source)});await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();await page.waitForFunction(()=>!!document.querySelector('canvas'));
    const wait=async type=>{for(let i=0;i<200;i++){const {jobs}=await(await page.request.get(${JSON.stringify(service.url+'/api/jobs')})).json(),job=jobs.find(j=>j.toolId===type);if(job?.status==='failed')throw Error(job.error);if(job?.status==='succeeded')return job;await page.waitForTimeout(100);}throw Error('Export timed out');};
    await button('工程').click();await button('导出编辑点云').click();let dialog=page.getByRole('dialog');await dialog.getByLabel('导出抽稀').selectOption('random');await dialog.getByLabel('保留比例（0–1）').fill('0.25');await dialog.getByLabel('随机种子').fill('72');await dialog.getByLabel('输出 LAS / LAZ 路径').fill(${JSON.stringify(file)});await dialog.getByRole('button',{name:'开始导出',exact:true}).click();await wait('builtin.export');
    await button('工程').click();await button('导出编辑点云').click();dialog=page.getByRole('dialog');await dialog.getByLabel('输出分组').selectOption('classification');await dialog.getByLabel('输出格式').selectOption('laz');await dialog.getByLabel('导出抽稀').selectOption('voxel');await dialog.getByLabel('体素边长（源单位）').fill('2');await dialog.getByLabel('新的批量输出目录').fill(${JSON.stringify(directory)});
    for(const width of [1440,390]){await page.setViewportSize({width,height:900});if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('Thinning dialog overflows');}
    await page.locator('.language-picker select').selectOption('en');await dialog.getByLabel('Export thinning').waitFor();await dialog.getByRole('button',{name:'Start export',exact:true}).click();await wait('builtin.batch-export');if(errors.length)throw Error(errors.join(';'));return {passed:true,checks:['ratio CSV','seed','grouped voxel LAZ','mobile','English'],errors};
  }`);await writeFile(path.join(browser.artifacts,'thinning-report.txt'),report);
  const single=JSON.parse(await readFile(file+'.sceneloom-export.json','utf8')),batch=JSON.parse(await readFile(path.join(directory,'results','manifest.json'),'utf8'));if(single.thinning.parameters.seed!==72||!single.points||batch.thinning.parameters.size!==2||batch.sourceScans!==1||batch.outputs.some(item=>!item.points))throw Error('Invalid thinning reports');
}finally{try{browser?.close();}finally{await service.close();}}
