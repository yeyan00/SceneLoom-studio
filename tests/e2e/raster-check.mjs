import path from 'node:path';
import {startTestServer} from '../helpers/server.mjs';
import {createBrowser} from '../helpers/browser.mjs';
import {createForestFixture} from '../fixtures/generate.mjs';
const service=await startTestServer();let browser;
try{
  const source=await createForestFixture(path.join(service.home,'cloud'));browser=createBrowser('raster');browser.open(service.url);
  browser.run(`async page=>{
    const errors=[];page.on('pageerror',e=>errors.push(e.message));const button=name=>page.getByRole('button',{name,exact:true}).first(),check=(ok,message)=>{if(!ok)throw Error(message)};
    await page.setViewportSize({width:1500,height:1000});await page.evaluate(()=>localStorage.setItem('sceneloom.locale','zh-CN'));await page.reload();
    await button('打开数据').click();await page.getByLabel('数据路径').fill(${JSON.stringify(source)});await page.getByRole('dialog').getByRole('button',{name:'打开',exact:true}).click();await page.waitForFunction(()=>!!document.querySelector('canvas[data-diagnostics]'));
    await page.locator('.ribbon').getByRole('button',{name:'点云栅格化',exact:true}).click();await button('计算栅格').click();await page.getByTestId('raster-points').waitFor();
    const preview=page.getByLabel('Raster tile preview',{exact:true});await preview.waitFor();await page.waitForFunction(()=>{const c=document.querySelector('.raster-preview');return c&&c.getContext('2d').getImageData(0,0,64,64).data.some((v,i)=>i%4===3&&v>0);});
    const link=page.getByRole('link',{name:'下载 GeoTIFF · 均值',exact:true}),download=await page.request.get(new URL(await link.getAttribute('href'),page.url()).href);check(download.ok()&&(await download.body()).readUInt16LE(2)===43,'invalid TIFF');
    await page.getByLabel('新的栅格输出目录',{exact:true}).fill(${JSON.stringify(path.join(service.home,'export'))});await button('导出栅格成果').click();let exported;for(let i=0;i<200;i++){const data=await(await page.request.get(new URL('/api/jobs',page.url()).href)).json();exported=data.jobs.find(j=>j.toolId==='builtin.raster-export');if(exported?.status==='failed')throw Error(exported.error);if(exported?.status==='succeeded')break;await page.waitForTimeout(50);}check(exported?.status==='succeeded','export did not finish');await page.locator('.ribbon').getByRole('button',{name:'点云栅格化',exact:true}).click();
    await page.getByLabel('栅格分辨率（源单位）',{exact:true}).fill('2');await page.getByText('栅格已过期，请重新计算',{exact:true}).waitFor();check(await button('导出栅格成果').isDisabled(),'stale export enabled');
    await page.locator('.language-picker select').selectOption('en');await button('Compute rasters').waitFor();await page.setViewportSize({width:390,height:844});check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'mobile overflow');check(!errors.length,errors.join(';'));
    return {passed:true,checks:['source raster','tile preview','BigTIFF download','directory export','stale state','English/mobile'],errors};
  }`);
}finally{try{browser?.close();}finally{await service.close();}}
