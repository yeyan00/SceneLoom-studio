import test from 'node:test';
import assert from 'node:assert/strict';
import {statisticsSelectionDomain,histogramSelection} from '../../shared/point-statistics.mjs';
import {matchesSelection,validateSelection} from '../../shared/selection.mjs';
import {insidePolygon} from '../../shared/edits.mjs';

test('histogram interval composition keeps frozen inversion depth and precise integer rules',()=>{
  const screen={kind:'screen',matrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],depth:[-.2,.2],polygon:[[-.1,-.1],[.1,-.1],[.1,.1],[-.1,.1]]};
  const domain=statisticsSelectionDomain(screen);validateSelection(domain);assert.equal(matchesSelection(.5,.5,0,domain,insidePolygon),true);assert.equal(matchesSelection(.5,.5,.5,domain,insidePolygon),false);
  assert.equal(statisticsSelectionDomain({kind:'union',children:[screen,{kind:'predicate',version:1,match:'all',conditions:[{field:'classification',type:'uint8',op:'eq',value:2}]}]}),null);
  const expr=histogramSelection({id:'serial',type:'uint64',element:0},{lower:'9007199254740995',upper:'9007199254740997',upperInclusive:false});validateSelection(expr);
  const context={fieldType:()=> 'uint64',source:()=>9007199254740996n};assert.equal(matchesSelection(0,0,0,expr,insidePolygon,context),true);
  context.source=()=>9007199254740997n;assert.equal(matchesSelection(0,0,0,expr,insidePolygon,context),false);
});
