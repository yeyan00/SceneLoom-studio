import assert from 'node:assert/strict';
import test from 'node:test';
import {activity} from '../../src/api.js';

test('activity drains success and error responses without breaking edits on network failure',async t=>{
  const responses=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'/api/logs');
    const {message}=JSON.parse(options.body);
    if(message==='offline')throw Error('offline');
    const response=new Response('{}',{status:Number(message)});
    responses.push(response);
    return response;
  });
  await Promise.all(['200','500','offline'].map(message=>activity(message)));
  assert.equal(responses.length,2);
  assert.ok(responses.every(r=>r.bodyUsed));
});
