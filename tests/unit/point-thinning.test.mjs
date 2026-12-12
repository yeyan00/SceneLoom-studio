import test from 'node:test';
import assert from 'node:assert/strict';
import {thinningParameters} from '../../shared/point-thinning.mjs';
test('thinning parameters freeze only versioned reproducible values and bound the external sort budget',()=>{
  assert.deepEqual(thinningParameters(),{version:1,method:'none'});
  const input={version:1,method:'voxel',size:.01,origin:[-1,1e6,0]},result=thinningParameters(input);input.origin[0]=5;assert.equal(result.origin[0],-1);assert.equal(result.memoryMiB,128);
  assert.equal(thinningParameters({version:1,method:'random',ratio:0,seed:4294967295}).ratio,0);
  for(const value of [[],true,{version:2,method:'none'},{version:1,method:'random',ratio:.5,seed:1.1},{...result,memoryMiB:63},{...result,origin:[0,Infinity,0]}])assert.throws(()=>thinningParameters(value),/抽稀/);
});
