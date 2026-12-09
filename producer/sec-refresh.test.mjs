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
  const result=await getJson('url','ua',async()=>++calls===2?{status:503}:{ok:true,json:()=>42},pause);
  assert.equal(result,42);
});
