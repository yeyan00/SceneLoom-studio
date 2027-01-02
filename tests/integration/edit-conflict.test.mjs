import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { startTestServer } from '../helpers/server.mjs';
import { createPotreeFixture } from '../fixtures/generate.mjs';

test('stale windows cannot replace a save or discard newer recovery data', async t => {
  const a = await startTestServer({isolatedProjects:false});
  let b;
  t.after(async () => { await b?.close(); await a.close(); });
  b = await startTestServer({isolatedProjects:false});
  const source = await createPotreeFixture(path.join(a.home, 'shared'));
  const open = async service => (await service.api('/open', {path:source})).dataset;
  const first = await open(a), second = await open(b);
  assert.equal(first.projectPath, second.projectPath);
  const url = '/datasets/' + first.id;
  const edit = (baseToken, id) => ({baseToken, sourceRevision:first.revision, cursor:1,
    operations:[{id, type:'classify', category:3, invert:false,
      selection:{kind:'region',version:1,region:{center:[1,2,3],half:[1,2,3],angle:0}}}]});
  async function conflict(route, value) {
    const res = await fetch(a.url+'/api'+url+route, {
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value),
    });
    const result = await res.json();
    assert.equal(res.status,409,result.error);
    assert.equal(result.code,'EDIT_CONFLICT');
  }
  await b.api(url+'/save',edit(second.editToken,'saved'));
  await conflict('/save',edit(undefined,'missing'));
  await conflict('/session',edit(undefined,'missing'));
  await conflict('/save',edit(first.editToken,'stale'));
  await conflict('/session',edit(first.editToken,'stale'));
  const latest = await open(a);
  assert.equal(latest.savedSession.operations[0].id,'saved');
  const pending = await a.api(url+'/session',edit(latest.editToken,'pending'));
  const backup = await a.api(url+'/backup',{directory:path.join(a.home,'backup')});
  const copy = (await a.api('/open',{path:backup.path})).dataset;
  assert.notEqual(pending.editToken,copy.editToken);
  await conflict('/discard',{baseToken:pending.editToken});
  await open(a);
  for (const baseToken of [undefined, latest.editToken, copy.editToken]) {
    await conflict('/discard',{baseToken});
    const restored = await open(b);
    assert.ok(restored.recovered);
    assert.equal(restored.editToken,pending.editToken);
    assert.equal(restored.session.operations[0].id,'pending');
  }
  await a.api(url+'/discard',{baseToken:pending.editToken});
  await conflict('/discard',{baseToken:pending.editToken});
  const final = await open(b);
  assert.equal(final.recovered,false);
  assert.equal(final.session.operations[0].id,'saved');
  assert.ok(!('baseToken' in final.session));
});
