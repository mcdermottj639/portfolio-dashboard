import assert from 'node:assert/strict';
import {test} from 'node:test';
import monitor from './apex-publication.cjs';
import {selection} from './apex-alert-fixture.mjs';
const bytes = obj => Buffer.from(JSON.stringify(obj));
const now = Date.parse('2026-12-07T15:30Z');
const current = {asOf:'2026-12-07T07:13:00-05:00',rulesVersion:'test',targets:{},top5:[]};
const main = bytes(current);
const paper = bytes({shadow:{cohorts:[{asOf:current.asOf,liveIncluded:true,liveRulesVersion:"test",picks:[]}]}});
const run = change => monitor.inspect({main,served:main,now,paper,...change});
test('a published empty scan is valid, stale bytes cannot pass even when deployed',()=>{
  assert.deepEqual(run({}),[]);
  const changed=bytes({...current,targets:{TEST:10}});
  assert.match(run({main:changed,served:changed}).join(),/frozen selections/);
  const old=bytes({...current,asOf:'2026-11-30T12:13:00Z'});
  assert.match(run({main:old,served:old}).join(),/stale/);
});
test('source, deployment and comparison failures are independently visible',()=>{
  assert.match(run({main:null}).join(),/incomplete/);
  assert.match(run({served:null}).join(),/could not/);
  assert.match(run({served:bytes({})}).join(),/different/);
  assert.match(run({paper:null}).join(),/comparison/);
  assert.match(run({paper:bytes({shadow:{cohorts:[{asOf:current.asOf,liveIncluded:false}]}})}).join(),/comparison/);
});
test('one bot issue per incident, unchanged warnings stay quiet and only full recovery closes it',async()=>{
  const rows=[], calls=[];
  const issues={create:async x=>{calls.push('open');rows.push({...x,number:3,user:{login:'github-actions[bot]'}})},
    update:async x=>{calls.push(x.state||'edit');Object.assign(rows[0],x)}};
  const ctx={github:{rest:{issues},paginate:async()=>rows},context:{repo:{}},core:{info(){},setFailed(){}}};
  for(const errors of [['a'],['a'],['b'],[]]) await monitor.reconcile(ctx,errors);
  assert.deepEqual(calls,['open','edit','closed']);
});
test('the weekly alarm waits for the first open, then a missing list fails until a backup scan lands',()=>{
  const old=selection('2026-12-23T12:57:00Z'), next=selection('2026-12-31T12:57:00Z');
  const look=(doc,at)=>monitor.inspectLive({main:bytes(doc),served:bytes(doc),now:Date.parse(at)});
  assert.deepEqual(look(old,'2026-12-30T04:00:00Z'),[]);
  assert.deepEqual(look(old,'2026-12-30T14:29:00Z'),[],'Wednesday before 09:30 Eastern');
  assert.match(look(old,'2026-12-30T14:30:00Z').join(),/weekly file is missing, stale/);
  assert.match(look(old,'2026-12-31T13:00:00Z').join(),/weekly file is missing, stale/);
  assert.deepEqual(look(next,'2026-12-31T13:30:00Z'),[]);
  assert.match(monitor.inspectLive({main:bytes(next),served:null,now:Date.parse('2026-12-31T13:30:00Z')}).join(),/could not/);
});
test('a broken or undeployed held levels file still alarms',()=>{
  const good=bytes({asOf:'2026-12-14T07:13:00-05:00',themeMap:{TEST:'x'},heldLevels:[]}), held=x=>monitor.inspectHeld({main:good,served:good,...x});
  assert.deepEqual(held({}),[]);
  assert.match(held({main:bytes({}),served:bytes({})}).join(),/incomplete or unreadable/);
  assert.match(held({main:Buffer.from('{"heldLevels":['),served:good}).join(),/incomplete or unreadable/);
  assert.match(held({served:bytes({})}).join(),/does not serve/); assert.match(held({main:null}).join(),/incomplete or unreadable/);
});
