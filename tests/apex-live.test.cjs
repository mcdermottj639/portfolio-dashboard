'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const live = require('../ui/apex-live.js');

const asOf = '2026-12-07T08:00:00-05:00', now = Date.parse('2026-12-08T16:00:00Z');
function scan() {
  const rulesVersion = 'v2.9-paper-1';
  const q = { sym:'AAA', name:'Example', sector:'Energy', theme:'Energy', setup:'B',
    status:'buy', fails:[], composite:8, entry:100, entryType:'limit', stop:90, tp1:120,
    atr:5, stopBasis:'entry - 2xATR', earningsDate:null, why:'pullback' };
  const pick = { sym:q.sym, w:20, setup:q.setup, theme:q.theme, entryRule:'next session open',
    stop:q.stop, tp1:q.tp1, status:'pending', entryPx:null };
  return { schema:1, paper:true, rulesVersion, asOf, status:'ok', lastSuccessAsOf:asOf,
    universe:{ complete:true, eligible:2, scanned:2, unique:2, duplicatesRemoved:0, batches:[{ label:'a',rows:2,total:2 }] },
    funnel:{ qualified:1, rejected:1 }, ranked:{ qualified:[q] },
    batch:{ asOf, indicative:false, picks:[{ sym:q.sym, weightPct:20 }] },
    cohorts:[{ asOf, rulesVersion, universeCount:2, qualifiedCount:1, picks:[pick] }] };
}
const manifest = () => live.freeze(scan());
const check = (overrides = {}) => ({ source:'Robinhood', scan:asOf, tradable:true, tradableAt:asOf, ...overrides });
const row = (m, checks) => live.build(null,m,now,checks).top5[0];

test('same adapter loads in a browser or worker without CommonJS', () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(require.resolve('../ui/apex-live.js'),'utf8'), context);
  assert.equal(context.ApexLive.validate(manifest(),now),true);
});

test('freezes weekly picks, never simulation fills, statuses, history or apparent broker fields', () => {
  const p = scan(), m = live.freeze(p);
  Object.assign(p.cohorts[0].picks[0], { status:'entered', entryPx:150, entryDate:'2026-12-08' });
  Object.assign(p.ranked.qualified[0], { tradable:true, tradableAt:asOf, maxPx:300 });
  Object.assign(p, { paths:{}, marks:[{}], v28:{ targets:{ OLD:20 } }, checks:{ AAA:check() } });
  assert.deepEqual(live.freeze(p),m);
  assert.deepEqual(m.targets,{ AAA:20 });
  assert.deepEqual(m.checks,{});
  const r = row(m);
  assert.equal(r.firstRecommendedAt,asOf);
  assert.equal(r.limit,100);
  assert.equal(r.maxPx,r.limit);
  assert.equal(r.trigger,r.limit);
  assert.equal(r.rr,2);
  assert.equal(r.tradable,null);
  assert.equal(r.watchOnly,true);
  assert.ok(r.watchReason);
});

test('rejects daily and same-week reranks, partial scans and contradictory cohort evidence', () => {
  for (const change of [
    p => p.status='partial', p => p.paper=false, p => p.rulesVersion='v2.8',
    p => p.lastSuccessAsOf=null, p => p.universe.complete=false, p => p.universe.unique--,
    p => p.universe.batches[0].rows--, p => p.funnel.qualified++, p => p.batch.indicative=true,
    p => p.cohorts.push(p.cohorts[0]), p => p.cohorts[0].asOf='2026-12-07T07:00:00-05:00',
    p => p.cohorts[0].rulesVersion='other', p => p.cohorts[0].picks[0].w=10,
    p => p.cohorts[0].picks[0].stop=80, p => p.cohorts[0].picks[0].entryRule='reprice',
    p => p.ranked.qualified[0].fails.push('earnings'), p => p.ranked.qualified[0].status='watch',
    p => p.ranked.qualified[0].tradable=false, p => p.ranked.qualified.push(p.ranked.qualified[0]),
    p => p.asOf=p.lastSuccessAsOf=p.batch.asOf=p.cohorts[0].asOf='2026-12-08T12:00:00Z'
  ]) {
    const p = scan(); change(p);
    assert.throws(() => live.freeze(p), Error, String(change));
  }
});

test('verified empty week is distinguishable from missing, invalid, future and expired', () => {
  const p = scan();
  p.batch.picks=[]; p.cohorts[0].picks=[]; p.ranked.qualified[0].status='blocked';
  const empty = live.build(null,live.freeze(p),now);
  assert.equal(empty.liveStatus,'current');
  assert.deepEqual(empty.top5,[]);
  assert.equal(live.build(null,null,now),null);
  assert.equal(live.build({},null,now).liveStatus,'missing');
  const m = manifest();
  for (const [doc, clock, status] of [
    [p,now,'invalid'], [{...m,asOf:'2026-12-07T08:00:00'},now,'invalid'],
    [m,Date.parse(asOf)-1,'future'], [m,Date.parse('2026-12-14T05:00:00Z'),'stale']
  ]) {
    const out = live.build({},doc,clock);
    assert.equal(out.liveStatus,status);
    assert.deepEqual(out.targets,{});
    assert.deepEqual(out.top5,[]);
    assert.throws(() => live.validate(doc,clock));
  }
  assert.equal(live.validate(m,Date.parse('2026-12-14T04:59:59Z')),true);
});

// Move the whole synthetic scan to another day.
function scanOn(when) {
  return JSON.parse(JSON.stringify(scan()).replaceAll(asOf, when));
}
const wednesday='2026-12-23T07:57:00-05:00', thursday='2026-12-24T07:57:00-05:00';

test('one Eastern week, Wednesday through Tuesday from December 23, with the earlier Mondays intact', () => {
  assert.deepEqual(['2026-12-07','2026-12-13','2026-12-14','2026-12-22'].map(live.week),['2026-12-07','2026-12-07','2026-12-14','2026-12-21']);
  let day='2026-12-23', start=day;
  for (let i=0;i<800;i++) {
    const dow=new Date(day).getUTCDay();
    if (dow===3) start=day;
    assert.equal(live.week(day),start,day);
    assert.equal(live.listDay(day),dow>=3&&dow<=5,day);
    day=new Date(Date.parse(day)+86400000).toISOString().slice(0,10);
  }
  for (const bad of [undefined,'','2026-02-30','2026-12-23T08:00:00Z']) assert.throws(()=>live.week(bad));
});

test('Wednesday makes the list, Thursday or Friday can back it up, Monday and Tuesday cannot', () => {
  for (const when of [wednesday,thursday,'2026-12-25T07:57:00-05:00']) {
    const m=live.freeze(scanOn(when));
    assert.equal(live.validate(m,Date.parse(when)),true);
    assert.equal(live.validate(m,Date.parse('2026-12-30T04:59:59Z')),true,'good through Tuesday night');
    assert.equal(live.build({},m,Date.parse('2026-12-30T05:00:00Z')).liveStatus,'stale');
  }
  for (const when of ['2026-12-26T12:57:00Z','2026-12-28T07:57:00-05:00','2026-12-29T07:57:00-05:00'])
    assert.throws(()=>live.freeze(scanOn(when)),/weekly v2.9 selection/);
});

test('a backup scan can never replace a list the week already has', () => {
  const p=scanOn(thursday);
  p.cohorts.unshift({...p.cohorts[0],asOf:wednesday});
  assert.throws(()=>live.freeze(p),/only frozen cohort/);
  p.cohorts[0].asOf='2026-12-07T07:55:19-05:00';
  assert.equal(live.freeze(p).asOf,thursday,'an earlier week does not block it');
});

test('only explicit legacy held plans survive, independently of research freshness', () => {
  const legacy = { core:'OLD', coreOwner:false, targets:{ OLD:20 }, top5:[{ sym:'OLD',stop:50,tp1:75 }],
    themeMap:{ AAA:'ai-software', OLD:'finance' }, heldLevels:[
      { sym:'AAA',stop:84,tp1:112,levelsSetAt:asOf,limit:99,tradable:true },
      { sym:'BBB',stop:81,tp1:112,stopBasis:'owner order' }, { sym:'IREN',stop:100 },
      { sym:'CCC',stop:-5,tp1:NaN }, { sym:'DDD',stop:80 }, { sym:'DDD',stop:90 }
    ] };
  for (const m of [manifest(),null,{},scan()]) {
    const out = live.build(legacy,m,now);
    assert.equal(out.coreOwner,true);
    assert.equal(out.core,'IREN');
    assert.equal(out.themeMap.AAA,'tech');
    assert.equal(out.themeMap.OLD,'finance');
    assert.equal(out.targets.OLD,undefined);
    assert.deepEqual(out.heldLevels.map(x => [x.sym,x.stop,x.tp1]),[['AAA',84,112],['BBB',null,112]]);
    assert.equal(out.heldLevels[0].levelsSetAt,asOf);
    assert.equal('limit' in out.heldLevels[0],false);
    assert.equal('tradable' in out.heldLevels[0],false);
  }
});

test('malformed manifests, owner overrides, bad prices and cap violations cannot activate entries', () => {
  for (const change of [
    m => m.sourceVersion='v2.8', m => m.paper=true, m => m.top5[0].tradable=true,
    m => m.top5[0].firstRecommendedAt=null, m => m.top5[0].picked=false,
    m => m.top5[0].stopBasis='open Robinhood order', m => m.top5[0].stop=100,
    m => m.top5[0].tp1=114.99, m => m.top5[0].limit=101, m => m.top5[0].trigger=null,
    m => m.targets.AAA=20.01, m => m.targets.AAA='20', m => m.targets.AAA=0,
    m => m.top5[0].setup='C', m => m.top5[0].sector='Technology',
    m => m.targets.BBB=10, m => { m.top5[0].sym='IREN'; m.targets={ IREN:20 }; },
    m => m.withdrawn=['BBB']
  ]) {
    const m = manifest(); change(m);
    assert.throws(() => live.validate(m,now),Error,String(change));
    assert.equal(live.build(null,m,now,{ AAA:check() }).liveStatus,'invalid');
  }
});

test('withdrawal is final for the active set, even with broker evidence', () => {
  const m = manifest(); m.withdrawn=['AAA'];
  const out = live.build(null,m,now,{ AAA:check() });
  assert.equal(out.liveStatus,'current');
  assert.deepEqual(out.targets,{});
  assert.deepEqual(out.top5,[]);
  assert.deepEqual(m.targets,{ AAA:20 });
});

test('broker evidence stays private, scan specific, timed and strictly typed', () => {
  const m = manifest(), privateProof = { AAA:check() };
  const r = row(m,privateProof);
  assert.equal(r.tradable,true);
  assert.equal(r.watchOnly,false);
  assert.equal(r.tradableAt,asOf);
  assert.equal('source' in r,false);
  assert.equal(live.validateChecks(m,privateProof,now),true);
  assert.throws(() => live.validateChecks(m,{ OLD:check() },now));
  assert.throws(() => live.validate({ ...m,checks:privateProof },now));
  assert.equal(live.build(null,{ ...m,checks:privateProof },now).liveStatus,'invalid');
  for (const invalid of [
    { source:'paper' }, { scan:'other' }, { tradable:'yes' }, { tradableAt:null },
    { tradableAt:'2026-12-07T07:59:59-05:00' }, { tradableAt:'2026-12-09T00:00:00Z' },
    { tradableAt:'2026-12-07T12:00:00' }, { trigger:98 }, { account:'private' }
  ]) {
    const checks = { AAA:check(invalid) };
    assert.throws(() => live.validateChecks(m,checks,now));
    assert.equal(row(m,checks).watchOnly,true);
    assert.notEqual(row(m,checks).tradable,true);
  }
  const denied = row(m,{ AAA:check({ tradable:false }) });
  assert.equal(denied.tradable,false);
  assert.equal(denied.watchOnly,true);
});

test('withdrawals and older tech classifications can tighten the batch cap without reallocating', () => {
  const m = manifest();
  m.gatedCount=2;
  m.targets.BBB=10;
  m.top5.push({ ...m.top5[0],sym:'BBB',theme:'tech',sector:'Technology' });
  const checks = { AAA:check(), BBB:check() };
  const build = legacy => live.build(legacy,m,now,checks);
  assert.equal(build(null).top5[1].watchOnly,false);
  assert.equal(build({ themeMap:{ AAA:'cyber' } }).top5[1].watchOnly,true);
  m.withdrawn=['AAA'];
  const remaining = build(null);
  assert.deepEqual(remaining.targets,{ BBB:10 });
  assert.equal(remaining.top5[0].watchOnly,true);
  assert.match(remaining.top5[0].watchReason,/40%/);
});

test('breakout never infers a trigger by reversing the rounded limit or reading a fill', () => {
  const p = scan();
  Object.assign(p.ranked.qualified[0], { setup:'A', entryType:'buy-stop-limit' });
  Object.assign(p.cohorts[0].picks[0], { setup:'A', entryRule:'trigger $100', entryPx:98 });
  const m = live.freeze(p);
  const watch = row(m,{ AAA:check() });
  assert.equal(watch.orderType,'stop_limit');
  assert.equal(watch.trigger,null);
  assert.equal(watch.watchOnly,true);
  for (const trigger of [90,95,101,'99']) assert.equal(row(m,{ AAA:check({ trigger }) }).watchOnly,true);
  const ready = row(m,{ AAA:check({ trigger:99.01 }) });
  assert.equal(ready.trigger,99.01);
  assert.equal(ready.watchOnly,false);
});
