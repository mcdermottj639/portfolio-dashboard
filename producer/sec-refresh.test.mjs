import test from 'node:test';
import assert from 'node:assert/strict';
import {candidate,classify,lookup,getJson} from './sec-refresh.mjs';
import {evidenceFromCache,mergeQuarter} from './fundamentals-cache.mjs';
const day='2026-12-09', cik='0000000123';
const fact={start:'2026-07-01',end:'2026-09-30',filed:'2026-11-03',form:'10-Q',accn:'0000000123-26-000001',val:10};
const usd=(...USD)=>({units:{USD}});
const doc=(r=[fact],n=[{...fact,val:0}])=>({cik:123,facts:{'us-gaap':{
  Revenues:usd(...r),NetIncomeLoss:usd(...n),ProfitLoss:usd({...fact,val:99})}}});
const read=d=>candidate(d,cik,day);
test('live ticker map handles successors, ambiguity and share classes',()=>{
  const a={ticker:'A-B',cik_str:123};
  assert.equal(lookup([a],'a.b'),cik);
  assert.equal(lookup([a,{...a,cik_str:45}],'A-B'),null);
  assert.throws(()=>read({...doc(),cik:124}));
});
test('quarter only, zero parent income, future amendments ignored',()=>{
  const q=read(doc([fact,{...fact,start:'2026-01-01',val:100},{...fact,filed:'2026-12-10',val:22}]));
  assert.equal(q.revenue,10);assert.equal(q.netIncome,0);assert.match(q.source,/000001$/);
  assert.equal(read(doc([{...fact,start:'2026-01-01'}],[])),null);
});
test('reject mismatched periods, currencies, accessions and conflicting duplicates',()=>{
  for(const change of [{start:'2026-07-02'},{accn:'0000000123-26-000002'},{filed:'2026-12-15'}])
    assert.throws(()=>read(doc([fact],[{...fact,...change}])));
  assert.throws(()=>read(doc([fact,{...fact,val:22}])));
  const d=doc();d.facts['us-gaap'].Revenues.units={EUR:[fact]};assert.throws(()=>read(d));
});
test('preserve newer data, review amendments, no repeated writes',()=>{
  const q=read(doc());
  assert.equal(classify(null,q,day),'candidate');
  assert.equal(classify(q,q,day),'current');
  assert.equal(classify(q,{...q,revenue:11},day),'review same period');
  assert.notEqual(classify({...q,periodEnd:'2026-11-01'},q,day),'candidate');
  assert.match(classify(null,null,day),/review/);
});
test('filing caution reaches research evidence',()=>{
  const cache=mergeQuarter({},'ABC',{...read(doc()),filingCaution:'Delayed filing'});
  assert.match(evidenceFromCache('ABC',cache,day).claim,/Delayed filing/);
});
test('stop on denial and back off transient failures',async()=>{
  let calls=0;
  const pause=async()=>{};
  await assert.rejects(getJson('url','ua',async()=>{calls++;return {status:403}},pause),/403/);
  assert.equal(calls,1);
  await assert.rejects(getJson('url','ua',async()=>({status:429}),pause),/429/);
  const result=await getJson('url','ua',async()=>++calls===2?{status:503}:{ok:true,json:()=>42},pause);
  assert.equal(result,42);
});

import {collectionPlan,coverage} from './sec-refresh.mjs';
import {audit} from './sec-delivery.mjs';
test('prioritize gaps, exclude funds and distinguish limited batches',()=>{
  const cache=mergeQuarter({},'AAA',read(doc()));
  const all=['AAA','BBB','IBIT','XLE','SPY'];
  assert.deepEqual(collectionPlan(all,cache).names,['BBB','AAA']);
  const plan=collectionPlan(all,cache,'aaa');
  assert.deepEqual(plan,{names:['AAA'],universeSize:2});
  assert.throws(()=>collectionPlan(all,cache,'IBIT'));
  const report={universeSize:2,read:1,results:{AAA:{}}};
  assert.equal(coverage(report,plan.names).allRead,false);
  assert.deepEqual(coverage(report,['AAA','BBB']).unattempted,['BBB']);
  report.results.BBB={};report.read++;
  assert.equal(coverage(report,['AAA','BBB']).allRead,true);
  assert.equal(coverage({...report,failure:'HTTP 403'},['AAA','BBB']).allRead,false);
});
test('delivery requires exact bytes and distinguishes stale evidence from a mismatch',()=>{
  const q=read(doc()),bytes=Buffer.from(JSON.stringify(mergeQuarter({},'AAA',q)));
  assert.equal(audit(bytes,day).servedMatched,false);
  assert.equal(audit(bytes,day,bytes).usable,1);
  assert.deepEqual(audit(bytes,'2027-03-01',bytes).missing,['AAA']);
  assert.throws(()=>audit(bytes,day,Buffer.from('{}')),/differs/);
  assert.throws(()=>audit(bytes,'2026-10-15'),/future/);
  assert.throws(()=>audit(Buffer.from(JSON.stringify({AAA:{quarters:[q,q]}})),day),/duplicate/);
});
