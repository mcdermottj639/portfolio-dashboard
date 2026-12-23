// Offline publication, rollover, quote coverage and monitoring. Synthetic scans only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from './apex-paper.mjs';
import { originalScan, project, publish, transition, verifyChange } from './apex-live.mjs';
import { apexSymbols } from './analyze-universe.mjs';
import { liveQuoteSymbols } from './apex-quotes.cjs';
import monitor from './apex-publication.cjs';

const nowMs = Date.parse('2026-12-09T12:00:00Z');
const plan = JSON.parse(readFileSync(new URL('./apex-paper-scan.json', import.meta.url)));
function scan(asOf = '2026-12-07T07:55:00-05:00', sym = 'AAA', qualify = true) {
  const columns = { Name:sym+' Co', Last:100, lastClose:100, sma20:102, sma50:96, sma70:94, sma100:90, sma200:80,
    c63:90,c126:75,h20:108,l20:97,h63:125,l63:86,h126:125, RSI:45,'Average true range':4,
    revG:qualify ? 0.3 : -1,'P/E':20,'Earnings date':20270210,sector:'Energy','Market cap':9e9,'Average volume':2e6,Volume:1e6 };
  const batches = plan.batches.map(({label},i) => ({ label, payload:{data:{result:{
    total_items:1, results:[i ? {ticker:'TEST'+i,columns:{...columns,revG:-1}} : {ticker:sym,columns}]
  }}} }));
  return build({ batches, bench:{last:700,c63:700,c126:700}, today:asOf.slice(0,10), asOf,
    themeMap:{[sym]:'energy'}, cohort:true, vols:{[sym]:20} });
}
function dir(t) {
  const root = mkdtempSync(join(tmpdir(),'apex-week-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(join(root,'producer')); mkdirSync(join(root,'data'));
  return { source:join(root,'scan.json'), out:join(root,'data/apex-live-v29.json'), root };
}
const put = (p,x) => writeFileSync(p,JSON.stringify(x));
const get = p => JSON.parse(readFileSync(p));
const bytes = x => Buffer.from(JSON.stringify(x));

test('original scanner produces research only, including a legitimate zero-selection week',()=>{
  const p = scan(), next = project(p,nowMs);
  assert.deepEqual(Object.keys(next.targets),['AAA']);
  assert.deepEqual(next.checks,{});
  Object.assign(p.cohorts[0].picks[0],{status:'entered',entryPx:123,entryDate:'2026-12-08'});
  p.paths = p.v28 = p.metrics = p.shadow = p.evaluation = {private:'SECRET'};
  assert.deepEqual(project(p,nowMs),next);
  assert.deepEqual(project(scan(undefined,'AAA',false),nowMs).targets,{});
});

test('reject wrong week, later rerank, incomplete coverage, unmatched sizing and ambiguous splits',()=>{
  for (const mutate of [
    p=>p.status='partial',p=>p.batch.indicative=true,p=>p.cohorts[0].asOf='2026-12-07T07:30:00-05:00',
    p=>p.universe.batches.pop(),p=>p.universe.batches[1].label=p.universe.batches[0].label,
    p=>p.batch.sizedBy='ATR stand-in',p=>p.cohorts[0].sizedBy='ATR stand-in'
  ]) { const p=scan(); mutate(p); assert.throws(()=>project(p,nowMs)); }
  const p=scan(), b=p.universe.batches.at(-1), label=b.label;
  b.label=label+'-a'; assert.throws(()=>project(p,nowMs));
  p.universe.batches.push({...b,label:label+'-b',rows:0,total:0}); assert.ok(project(p,nowMs));
  assert.throws(()=>project(scan(), Date.parse('2026-12-14T05:00:00Z')));
  assert.throws(()=>project(scan(), Date.parse('2026-12-07T05:00:00Z')));
});

test('publication advances once, preserves same-week withdrawals and bytes, and fails closed',t=>{
  const {source,out}=dir(t), run=()=>publish({source,out,nowMs});
  put(source,scan()); assert.equal(run(),'written');
  put(out,{...get(out),withdrawn:['AAA']});
  const prior=readFileSync(out);
  assert.equal(run(),'unchanged'); assert.deepEqual(readFileSync(out),prior);
  put(source,scan(undefined,'BBB')); assert.throws(run);
  writeFileSync(source,JSON.stringify(scan()).replace('"schema":1','"schema":1,"schema":1'));
  assert.throws(run);
  assert.deepEqual(readFileSync(out),prior);
  assert.equal(existsSync(out+'.publishing'),false);
  put(source,scan('2026-12-14T07:55:00-05:00','BBB'));
  const nextWeek=()=>publish({source,out,nowMs:Date.parse('2026-12-14T16:00:00Z')});
  assert.equal(nextWeek(),'written'); assert.deepEqual(get(out).withdrawn,[]);
  put(source,scan()); assert.throws(run);
  writeFileSync(out,'{broken'); assert.throws(run); assert.equal(readFileSync(out,'utf8'),'{broken');
});

test('CI recovers a rolled weekly revision, rejects substitution, withdrawal reversal and public proof',()=>{
  const monday=scan(), next=project(monday,nowMs), rolled={...monday,asOf:'2026-12-08T08:00:00-05:00'};
  const verify=change=>verifyChange({next,papers:[monday,rolled],nowMs,...change});
  verify({}); assert.throws(()=>verify({papers:[rolled]}));
  assert.throws(()=>verify({papers:[scan(undefined,'BBB'),monday]}));
  assert.throws(()=>verify({next:{...next,targets:{AAA:9}}}));
  const withdrawn={...next,withdrawn:['AAA']};
  verify({prior:next,next:withdrawn,papers:[]});
  assert.throws(()=>verify({prior:withdrawn}));
  assert.throws(()=>verify({prior:next,next:{...next,checks:{AAA:{source:'Robinhood',scan:next.asOf,tradable:true,tradableAt:next.asOf}}}}));
});

test('quotes include pending names, history retains independent held levels, watchdog catches missing or divergent bytes',t=>{
  const {root,out}=dir(t), next=project(scan(),nowMs), main=bytes(next);
  put(out,next);
  put(join(root,'data/apex-targets.json'),{targets:{OLD:10},top5:[{sym:'OLD'}],heldLevels:[{sym:'HELD'}]});
  assert.deepEqual(liveQuoteSymbols(nowMs,out),['AAA']);
  assert.deepEqual(apexSymbols(join(root,'producer')),['AAA','HELD']);
  const check=opts=>monitor.inspectLive({main,served:main,now:nowMs,...opts});
  assert.deepEqual(check({}),[]);
  for (const change of [{main:null},{served:null},{served:bytes({})},{now:nowMs+7*86400000}]) assert.ok(check(change).length);
  assert.equal(liveQuoteSymbols(nowMs+7*86400000,out),null);
  rmSync(out); assert.deepEqual(apexSymbols(join(root,'producer')),['HELD']);
});

test('self-consistent 97-row outage cannot freeze either arm or pass projection',()=>{
  const batches = plan.batches.map(({label},i)=>{
    const n=[32,32,33][i] ?? 0;
    return {label,payload:{result:{total_items:n,results:Array.from({length:n},(_,j)=>({ticker:'T'+i+'X'+j,columns:{Last:100}}))}}};
  });
  const asOf='2026-12-07T07:55:00-05:00';
  const p=build({batches,bench:{last:700,c63:700,c126:700},today:'2026-12-07',asOf,cohort:true});
  assert.equal(p.universe.scanned,97);
  assert.equal(p.status,'partial');
  assert.match(p.statusNote,/9 of 12/);
  assert.equal(p.cohorts.length,0);
  assert.equal(p.shadow.cohorts.length,0);
  assert.equal(p.lastSuccessAsOf,null);
  assert.match(p.skipped[0].reason,/Empty scanner groups/);
  const source=scan();
  source.universe.batches=p.universe.batches;
  source.universe.scanned=97;
  assert.throws(()=>project(source,nowMs),/Empty scanner groups/);
});

test('breadth guard uses earlier cohorts only, strict half-median boundary',()=>{
  const p=scan(), n=p.universe.scanned;
  const prior=[1,2*n,5000].map((universeCount,i)=>({asOf:'2026-11-'+[16,23,30][i]+'T08:00:00-05:00',universeCount}));
  p.cohorts.unshift(...prior);
  assert.ok(project(p,nowMs));
  prior[1].universeCount++;
  assert.throws(()=>project(p,nowMs),/below half/);
});

test('a Thursday backup list follows the old Monday list, and only one list can exist in a week',t=>{
  const at=Date.parse('2026-12-24T13:30:00Z'), wed='2026-12-23T07:57:00-05:00', thu='2026-12-24T07:57:00-05:00';
  const {source,out}=dir(t), old=project(scan(),nowMs);
  put(out,old); put(source,scan(thu,'BBB'));
  assert.equal(publish({source,out,nowMs:at}),'written');
  assert.deepEqual([get(out).asOf,Object.keys(get(out).targets)],[thu,['BBB']]);
  assert.equal(transition(old,get(out)),'advance');
  // Later scans in the same week are research only and cannot replace it.
  put(source,scan('2026-12-25T07:57:00-05:00','CCC'));
  assert.throws(()=>publish({source,out,nowMs:Date.parse('2026-12-25T13:30:00Z')}));
  assert.throws(()=>transition(project(scan(wed),Date.parse('2026-12-23T16:00:00Z')),get(out)),/already frozen for this week/);
  assert.throws(()=>project(scan('2026-12-28T07:57:00-05:00'),Date.parse('2026-12-28T16:00:00Z')));
  assert.ok(project(scan(thu),Date.parse('2026-12-30T04:59:00Z')));
  assert.throws(()=>project(scan(thu),Date.parse('2026-12-30T05:00:00Z')));
});

test('the publisher finds the week\'s own original scan and CI accepts it after the daily file rolls',()=>{
  const at=Date.parse('2026-12-24T18:00:00Z'), thu=scan('2026-12-24T07:57:00-05:00'), old=scan();
  const failed={...old,status:'failed',asOf:'2026-12-23T07:57:00-05:00'};
  const rolled={...thu,asOf:'2026-12-25T07:57:00-05:00',batch:{...thu.batch,indicative:true}};
  assert.equal(originalScan([rolled,old,failed,thu],at),thu);
  // A same-day rerun keeps the first cohort, so it is not an original.
  const rerun={...thu,asOf:'2026-12-24T09:00:00-05:00'};
  assert.equal(originalScan([rerun,thu],at),thu);
  assert.throws(()=>originalScan([old,failed,rolled],at),/unavailable/);
  const next=project(thu,at);
  verifyChange({prior:project(old,nowMs),next,papers:[old,failed,thu,rolled],nowMs:at});
  assert.throws(()=>verifyChange({prior:project(old,nowMs),next,papers:[old,failed,rolled],nowMs:at}),/unavailable/);
  assert.throws(()=>verifyChange({next,papers:[scan('2026-12-23T07:57:00-05:00'),thu],nowMs:at}),/different cohort/);
});
