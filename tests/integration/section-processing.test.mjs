import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {startTestServer} from '../helpers/server.mjs';
import {createForestFixture} from '../fixtures/generate.mjs';
import {lasLabelSet} from '../../shared/label-sets.mjs';
import {sectionHit} from '../../shared/sections.mjs';

async function wait(service,route) {
  for(let i=0;i<300;i++) {
    const job=await service.api(route);
    if(job.status!=='running'){assert.equal(job.status,'succeeded',job.error);return job;}
    await new Promise(resolve=>setTimeout(resolve,20));
  }
  throw Error('Section processing timed out');
}
test('CSF computes only the frozen section and rejects stale changes',async()=>{
  const service=await startTestServer();
  try {
    const folder=await createForestFixture(path.join(service.home,'forest'));
    const ds=(await service.api('/open',{path:folder})).dataset,base='/datasets/'+ds.id;
    const section={version:1,matrix:[.1,0,0,0,0,.1,0,0,0,0,1,0,0,0,0,1],a:[0,.5],b:[1,.5],width:1,aspect:1,scale:10,displacement:0};
    const rangeSelection={kind:'section',version:1,section};
    const raw=await readFile(path.join(folder,'octree.bin'));let eligible=0;
    for(let at=0;at<raw.length;at+=13)if(sectionHit(...[0,4,8].map(k=>raw.readInt32LE(at+k)*.01),section))eligible++;
    assert.ok(eligible>0&&eligible<ds.metadata.points);
    const input={sourceRevision:ds.revision,operations:[],rangeSelection};
    const csfInput={...input,labelSet:lasLabelSet(),groundCategory:2,nonGroundCategory:null,parameters:{resolution:1}};
    const csf=await service.api(base+'/csf',csfInput),csfResult=await wait(service,base+'/csf/'+csf.id+'/result');
    assert.equal(csfResult.summary.eligiblePoints,eligible);
    await assert.rejects(service.api(base+'/csf/'+csf.id+'/apply',{...csfInput,rangeSelection:null}),/改变/);
  }finally{await service.close();}
});
