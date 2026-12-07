import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import Apex from '../ui/apex.js';
import Alt from '../ui/apex-alternatives.js';
import {buildAlternatives} from './apex-alternatives.mjs';

const scan={asOf:'2026-12-07T07:13:00-05:00',rulesVersion:'v2.8.5',targets:{FIRST:8},
  top5:[{sym:'SECOND',picked:false}],blockedByCap:[{sym:'CAP'}],blockedByTheme:['THEME'],vetoed:[{sym:'NO'}]};
const checks=Object.fromEntries(Alt.gates.map(g=>[g,{pass:true,evidence:'synthetic-private'}]));
const row={sym:'SECOND',rank:2,limit:100,stop:90,target:115,maxPx:101,orderType:'limit',checks,
  privateNote:'synthetic-private',priorClose:110};
const pool=candidates=>({asOf:scan.asOf,rulesVersion:scan.rulesVersion,complete:true,source:'synthetic-private',
  expectedCount:candidates.length,candidates});
const build=candidates=>buildAlternatives({scan,pool:pool(candidates)});
const block=build([row]);
const read=(alternatives,s=scan)=>Alt.read({...s,alternatives},Apex.C.RR_MIN);
test('unknown, explicitly empty and verified ranked alternatives stay distinct',()=>{
  assert.equal(read(undefined),null);
  assert.deepEqual(read(build([])),[]);
  const third={...row,sym:'THIRD',rank:3,orderType:'stop_limit',trigger:99,setup:'breakout',
    publishPriorClose:true,priorCloseEvidence:'synthetic-private'};
  const b=build([third,row]);
  assert.deepEqual(read({...b,rows:[...b.rows].reverse()}).map(r=>r.sym),['SECOND','THIRD']);
  assert.equal(read(b)[1].priorClose,110);
  assert.equal(read(b)[1].trigger,99);
  assert.equal(read(b)[0].priorClose,undefined);
  assert.ok(!JSON.stringify(b).includes('synthetic-private'));
});
test('each gate requires evidence, a documented failure removes only that row',()=>{
  for(const gate of Alt.gates){
    const candidate=check=>({...row,checks:{...checks,[gate]:check}});
    assert.throws(()=>build([candidate(undefined)]));
    assert.throws(()=>build([candidate({pass:true,evidence:' '})]));
    assert.deepEqual(read(build([candidate({pass:false,evidence:'private veto'})])),[]);
    assert.equal(read({...block,rows:[{...block.rows[0],passed:Alt.gates.filter(g=>g!==gate)}]}),null);
  }
});
test('never silently upgrade partial coverage, changed vintage or a conflicting row',()=>{
  for(const props of [{complete:false},{asOf:'old'},{rulesVersion:'other'},{expectedCount:2},{source:null}])
    assert.throws(()=>buildAlternatives({scan,pool:{...pool([row]),...props}}));
  for(const props of [{complete:false},{asOf:'old'},{rulesVersion:'other'},{privateNote:'bad'},{rows:null}])
    assert.equal(read({...block,...props}),null);
  for(const sym of ['IREN','FIRST','CAP','THEME','NO','invalid']) assert.throws(()=>build([{...row,sym}]));
  assert.throws(()=>build([{...row,checks:{...checks,newVeto:{pass:false,evidence:'private'}}}]));
  const asOf='2026-02-30T07:13:00-05:00';
  assert.equal(read({...block,asOf},{...scan,asOf}),null);
  assert.throws(()=>build([row,{...row,rank:8}]));
  assert.throws(()=>build([row,{...row,sym:'THIRD'}]));
  assert.equal(read(block,{...scan,top5:[{sym:'SECOND',tradable:false}]}),null);
});
test('check unrounded reward, research maximum, supported orders and public fields',()=>{
  for(const patch of [{target:114.99},{limit:90},{maxPx:99},{maxPx:null},{stop:-1},{rank:1.5},
    {orderType:null},{orderType:'stop_limit',trigger:101},{orderType:'stop-limit'},
    {setup:'unrestricted text'},{publishPriorClose:true}])assert.throws(()=>build([{...row,...patch}]));
  assert.equal(read({...block,rows:[{...block.rows[0],privateNote:'bad'}]}),null);
});
test('private stdin only emits a validated block or a generic error',()=>{
  const run=input=>spawnSync(process.execPath,[fileURLToPath(new URL('./apex-alternatives.mjs',import.meta.url))],{input,encoding:'utf8'});
  const result=run(JSON.stringify({scan,pool:pool([row])}));
  assert.equal(result.status,0);assert.deepEqual(JSON.parse(result.stdout),block);
  const bad=run('synthetic-private');
  assert.notEqual(bad.status,0);assert.equal(bad.stdout,'');assert.ok(!bad.stderr.includes('synthetic-private'));
});
test('any published alternatives block passes the same consumer contract',()=>{
  const current=JSON.parse(readFileSync(new URL('../data/apex-targets.json',import.meta.url),'utf8'));
  if ('alternatives' in current) assert.notEqual(Alt.read(current,Apex.C.RR_MIN),null);
});
