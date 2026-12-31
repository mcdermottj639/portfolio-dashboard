import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {evidenceFromCache,quarterStillCurrent} from './fundamentals-cache.mjs';
import {validEvidence, assessResearch, staleFeedGate} from './agentic-evidence.mjs';

// Exercise the actual sandbox adapter without running the research agents.
const wf = readFileSync(new URL('../.claude/workflows/agentic-research.js', import.meta.url),'utf8');
const start = wf.indexOf('const _FC ='), end = wf.indexOf('const _cachedList',start);
assert(start >= 0 && end > start);
const asOf = '2026-12-15';
const q = {periodEnd:'2026-09-30', filingDate:'2026-11-04', revenue:1e9, netIncome:0,
  source:'sec:companyfacts/CIK0000000123/0000000123-26-000001', filingCaution:'Delayed filing',
  operatingCashFlow:100,fieldSources:{operatingCashFlow:'https://www.sec.gov/synthetic'}};
function check(changes={}) {
  const fundamentals={ABC:{quarters:[{...q,...changes}]}};
  const row = runInNewContext(wf.slice(start,end)+'\nCACHED.ABC',{args:{fundamentals,asOf}});
  const helper=evidenceFromCache('ABC',fundamentals,asOf);
  assert.deepEqual(row ? JSON.parse(JSON.stringify(row)) : null,helper);
  return helper;
}
const e=check();
assert.equal(e.source,'https://data.sec.gov/api/xbrl/companyfacts/CIK0000000123.json');
assert.match(e.claim,/0000000123-26-000001/);
assert.match(e.claim,/Delayed filing/);
assert.match(e.claim,/www.sec.gov\/synthetic/);
assert(!validEvidence([{...e,source:q.source}],asOf));
assert(validEvidence([e],asOf));
const current={source:'mcp:synthetic',asOf,claim:'Synthetic quote and range'};
const seen=x=>({score:6,status:'observed',evidence:[x]});
const r=assessResearch({researchVersion:'evidence-v1',ranking:[{t:'ABC',px:10,lo:8,hi:11,evidence:[current]}],
  research:{evidence:{ABC:{momentum:seen(current),quality:seen(e),growth:seen(e)}}}},asOf);
assert.equal(r.eligible,1);
for(const changes of [{source:q.source+'/extra'},{source:'sec:unknown'},{filingDate:'2026-12-16'},
  {periodEnd:'2026-08-16'},{source:'mcp:FMP-test'}]) assert.equal(check(changes),null);
assert(check({periodEnd:'2026-08-17'}));
for(const source of ['mcp:Robinhood-get_sec_filing/abc','https://www.sec.gov/abc']) assert.equal(check({source}).source,source);

// REPORT-DATE RULE (Jack, 2026-12-24): the workflow's hand-kept copy must agree with the producer function everywhere.
const day=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const LLY={reported:['2026-04-30','2026-08-05','2026-10-29'],next:'2027-02-03'};
const NVDA={reported:['2026-05-20','2026-08-26','2026-11-17'],next:'2027-02-24'};
const mirror=runInNewContext(wf.slice(start,end)+'\n_stillCurrent',{args:{asOf}});
let yes=0,no=0;
for(const dates of [LLY,NVDA,{...LLY,reported:['2026-10-29']},{...LLY,next:null},{...LLY,reported:[...LLY.reported,'bad']},{},null,undefined])
  for(let i=0;i<120;i+=3) for(let age=100;age<=170;age+=5){
    const on=day('2026-11-20',i),end=day(on,-age),want=quarterStillCurrent(end,dates,on);
    assert.equal(mirror(end,dates,on),want,JSON.stringify({end,dates,on}));
    want?yes++:no++;
  }
assert(yes>50&&no>50,'the sweep covers both answers');
const adapter=(fundamentals,on,reportDates)=>{
  const row=runInNewContext(wf.slice(start,end)+'\nCACHED.LLY',{args:{fundamentals,asOf:on,reportDates}});
  const helper=evidenceFromCache('LLY',fundamentals,on,reportDates);
  assert.deepEqual(row?JSON.parse(JSON.stringify(row)):null,helper);
  return helper;
};
const lilly={LLY:{quarters:[q]}};
assert.equal(adapter(lilly,'2027-02-03',{LLY}).asOf,'2026-09-30');
for(const rd of [undefined,null,{},{LLY:null},{LLY:{...LLY,next:'2027-02-02'}},{NVDA:LLY}]) assert.equal(adapter(lilly,'2027-02-03',rd),null);

// The evidence checker: quality and growth only, by the dates that came back with the research.
const run=(on,{end='2026-09-30',dates,quoteAge=0,sleeves={},verdictAge=0,t='LLY'}={})=>{
  const ago=n=>[{source:'mcp:synthetic',asOf:day(on,-n),claim:'Synthetic quote and range'}];
  const ok=evidence=>({score:6,status:'observed',evidence}), fin=ok([{source:'mcp:synthetic',asOf:end,claim:'Synthetic quarter figures'}]);
  return assessResearch({researchVersion:'evidence-v1',ranking:[{t,px:10,lo:8,hi:11,evidence:ago(quoteAge)}],
    research:{evidence:{[t]:{momentum:ok(ago(0)),quality:fin,growth:fin,catalyst:ok(ago(0)),...Object.fromEntries(Object.entries(sleeves).map(([k,n])=>[k,ok(ago(n))]))}}},
    allocation:{picks:[{ticker:t}]},verdicts:[{t,businessOk:true,rec:'buy',evidence:ago(verdictAge)}],...(dates===undefined?{}:{reportDates:dates})},on);
};
const feb=run('2027-02-03',{dates:{LLY}});
assert.deepEqual(feb.rows[0].supported,['momentum','quality','growth','catalyst']); assert.deepEqual(feb.errors,[]);
assert.deepEqual(feb.reportDateRule,{LLY:{quarterEnd:'2026-09-30',nextReport:'2027-02-03'}});
// Without usable dates the result is the one the 120-day window gives, field for field.
const before=run('2027-02-03');
assert.equal(before.eligible,0); assert.deepEqual(before.rows[0].supported,['momentum','catalyst']); assert.equal('reportDateRule' in before,false);
for(const dates of [null,{},'x',7,{LLY:null},{LLY:{reported:LLY.reported}},{LLY:{...LLY,next:'2027-02-02'}},{WM:LLY}])
  assert.deepEqual(run('2027-02-03',{dates}),before);
assert.equal(run('2026-12-01',{t:'NVDA',end:'2026-07-26',dates:{NVDA}}).eligible,0,'NVDA on Dec 1: reported twice since, still out of date');
assert.equal(run('2027-03-10',{dates:{LLY:{...LLY,next:'2027-03-31'}}}).eligible,0,'161 days is over the ceiling');
assert.deepEqual(run('2027-01-20',{dates:{LLY}}),run('2027-01-20'),'inside 120 days the dates change nothing');
// The other windows do not move: 14 days for momentum and catalyst, 5 for the price, 30 for the verdict.
assert.deepEqual(run('2027-02-03',{dates:{LLY},sleeves:{momentum:14,catalyst:14}}).rows[0].supported.length,4);
assert.deepEqual(run('2027-02-03',{dates:{LLY},sleeves:{momentum:15,catalyst:126}}).rows[0].supported,['quality','growth']);
assert.match(run('2027-02-03',{dates:{LLY},quoteAge:6}).rows[0].reasons.join(),/price\/range inputs missing/);
assert.deepEqual(run('2027-02-03',{dates:{LLY},verdictAge:30}).errors,[]);
assert.match(run('2027-02-03',{dates:{LLY},verdictAge:31}).errors.join(),/adversarial verification required/);
// NVIDIA reported missing with a stale note is still labelled, dates or not, and still blocks as a listed name.
const lag={status:'missing',score:null,evidence:[],note:'STALE FEED: newest quarter 2026-07-26 is 128 days old'};
const dec=assessResearch({ranking:[{t:'NVDA'}],research:{evidence:{NVDA:{quality:lag,growth:lag}}},reportDates:{NVDA}},'2026-12-01');
assert.deepEqual(dec.staleFeed,['NVDA']);
assert.equal(staleFeedGate(dec,{prior:{names:[{ticker:'NVDA'}]}}).blocked,true);
// The gate does not move with dates in play: 15% passes, more blocks, one held or listed name blocks.
const many=stale=>assessResearch({ranking:Array.from({length:20},(_,i)=>({t:'T'+i})),reportDates:{LLY,NVDA},
  research:{evidence:Object.fromEntries(Array.from({length:stale},(_,i)=>['T'+i,{quality:lag,growth:lag}]))}},'2027-02-03');
assert.equal(staleFeedGate(many(3)).pct,15); assert.equal(staleFeedGate(many(3)).blocked,false); assert.equal(staleFeedGate(many(4)).blocked,true);
assert.equal(staleFeedGate(many(1),{held:['T5']}).blocked,false); assert.equal(staleFeedGate(many(1),{held:['T0']}).blocked,true);
assert.equal(staleFeedGate(many(1),{prior:{names:[{ticker:'T0'}]}}).blocked,true);
console.log('ok report-date rule: workflow copy, evidence checker and the other windows');
