import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { riskAdjustWeights, validateTarget } from './riskweights.mjs';
import { gradeDecision, gradeDecisions, buyStats, applyMarks, markFromBars } from './agentic-ledger.mjs';
import { observeTargets, riskDiagnostics, compareActual, shadowSymbols, shadowNeeds, sessionsBetween } from './agentic-observatory.mjs';
import { shadowPins, planHistoricals } from './hist-plan.mjs';
import { assessResearch, validEvidence } from './agentic-evidence.mjs';
import { targetIdentity } from './agentic-model.mjs';
import { finalTargetExplanation } from './agentic-target-facts.mjs';
import { makeTicket } from './agentic-pending.mjs';
let tests=0; const test=(name,fn)=>{fn();tests++;console.log('ok',name)};
const target={asOf:'2026-09-01',names:[{ticker:'AAA',weightPct:25},{ticker:'BBB',weightPct:25},{ticker:'CCC',weightPct:25},{ticker:'DDD',weightPct:25}]};
test('infeasible concentrated books fail instead of restoring cap violations',()=>{
  assert.throws(()=>riskAdjustWeights([{ticker:'NVDA',weightPct:50},{ticker:'MSFT',weightPct:50}]),/INVALID_TARGET/);
  assert.equal(validateTarget({names:[{ticker:'NVDA',weightPct:100}]}).valid,false);
  for(const names of [[{ticker:'AAA',weightPct:NaN}],[{ticker:'AAA',weightPct:50},{ticker:'aaa',weightPct:50}]]) assert.equal(validateTarget({names}).valid,false);
  const feasible=riskAdjustWeights([{ticker:'NVDA',weightPct:50},{ticker:'MSFT',weightPct:25},{ticker:'SPY',weightPct:25}]);
  assert.equal(validateTarget({names:feasible.names}).valid,true);
  assert.equal(validateTarget({names:feasible.names,riskSettings:{indexMaxPct:10}}).valid,false);
});
const dec={id:'rotation',date:'2026-09-01',spyAt:100,trades:[{sym:'AAA',side:'SELL',dollars:1000,priceAt:100},{sym:'BBB',side:'BUY',dollars:1000,priceAt:100}]};
test('rotation +5, buy excess +2; no signed gross-dollar blend',()=>{
  const g=gradeDecision(dec,{AAA:105,BBB:110,SPY:108},'2026-09-10').grade;
  assert.equal(g.alpha,2);assert.equal(g.rotationPct,5);assert.equal(g.rotationBenefit,50);assert.equal(g.soldReturnPct,5);
});
test('missing benchmark unknown, missing buy prices cannot cherry-pick a basket',()=>{
  const d=gradeDecision(dec,{AAA:105,BBB:110},'2026-09-10');
  assert.equal(d.grade.verdict,'unknown');assert.equal(buyStats([d]).behind,0);assert.equal(buyStats([d]).unknown,1);
  const partial=gradeDecision({...dec,trades:[...dec.trades,{sym:'MISSING',side:'BUY',dollars:1000,priceAt:100}]},{AAA:105,BBB:110,SPY:108},'2026-09-10');
  assert.equal(partial.grade.alpha,null);assert.equal(partial.grade.rotationPct,null);
});
test('fixed horizons require a common date and never use future closes',()=>{
  const idx={AAA:[['2026-09-07',105]],BBB:[['2026-09-08',110]],SPY:[['2026-09-07',108]]};
  assert.equal(markFromBars(dec,idx,5,'2026-09-10'),null);
  idx.BBB=[['2026-09-07',110]];
  assert.equal(markFromBars(dec,idx,5,'2026-09-06'),null);
  assert.equal(markFromBars(dec,idx,5,'2026-09-10').alphaPct,2);
});
test('legacy marks excluded, preserved, and not relabeled as current evidence',()=>{
  const g=gradeDecisions([dec],{AAA:105,BBB:110,SPY:108},'2026-10-12');
  const old={...dec,marks:{5:{alphaPct:99,contribPct:99,src:'live'}}};
  const updated=applyMarks(g,[old],'2026-10-12');
  assert.equal(updated.markStats[5].n,0);assert.equal(updated.decisions[0].legacyMarks[5].alphaPct,99);
  const again=applyMarks(g,updated.decisions,'2026-10-12');assert.equal(again.decisions[0].legacyMarks[5].alphaPct,99);
  assert.ok(updated.byModelVersion['legacy-unversioned']);
});
const bar=(t,c)=>({t,c});
const hist={AAA:[bar('2026-09-01',1),bar('2026-09-02',100),bar('2026-09-03',110)],BBB:[bar('2026-09-02',100),bar('2026-09-03',110)],CCC:[bar('2026-09-02',100),bar('2026-09-03',110)],DDD:[bar('2026-09-02',100),bar('2026-09-03',110)],SPY:[bar('2026-09-02',100),bar('2026-09-03',108)]};
test('shadow waits until after observation, excludes current day, freezes observed marks',()=>{
  const first=observeTargets({target,histDay:hist,asOf:'2026-09-01T18:00:00Z'});
  assert.equal(first.tracks[0].points.length,0);
  const next=observeTargets({prior:first,target,histDay:hist,asOf:'2026-09-04T18:00:00Z'});
  assert.equal(next.tracks[0].startDay,'2026-09-02');assert.equal(next.tracks[0].latest.excessPp,2);
  const changed=structuredClone(hist);changed.AAA[2].c=999;
  const rerun=observeTargets({prior:next,target,histDay:changed,asOf:'2026-09-04T19:00:00Z'});
  assert.deepEqual(rerun.tracks[0].points,next.tracks[0].points);
  const newTarget={...target,asOf:'2026-09-04'};
  const vintage=observeTargets({prior:next,target:newTarget,histDay:hist,asOf:'2026-09-04T20:00:00Z'});
  assert.equal(vintage.tracks.length,2);assert.equal(vintage.tracks[1].points.length,0);
  assert.ok(shadowSymbols(vintage).includes('AAA'));
  assert.equal(next.tracks[0].actual.status,'unavailable');
});
test('verified total-return comparison neutralizes an end-of-day deposit',()=>{
  const rows=[{day:'2026-09-02',equity:1000,cumFlow:0},{day:'2026-09-03',equity:1600,cumFlow:500,previousDay:'2026-09-02'}].map(r=>({...r,verified:true,flowTiming:'end-of-day',source:'broker close'}));
  const a=compareActual(rows,'2026-09-02','2026-09-03','total-return',{model:110});
  assert.equal(a.returnPct,10);assert.equal(a.implementationGapPp,0);
  assert.equal(compareActual(rows,'2026-09-02','2026-09-03','price-return',{model:110}).status,'unavailable');
  rows[1].verified=false;assert.equal(compareActual(rows,'2026-09-02','2026-09-03','total-return',{model:110}).status,'unavailable');
});
test('volatility uses recorded dates and pairs require aligned intervals',()=>{
  const dates=Array.from({length:35},(_,i)=>new Date(Date.UTC(2026,7,1+i)).toISOString().slice(0,10));
  const a=dates.map((t,i)=>bar(t,100*Math.exp(.01*i+Math.sin(i)*.01)));
  const b=a.map(x=>bar(x.t,x.c*2));
  const d=riskDiagnostics([{ticker:'AAA'},{ticker:'BBB'}],{AAA:a,BBB:b},'2026-09-05');
  assert.ok(d.vol[0].annualizedPct>0);assert.equal(d.pairs[0].correlation,1);
  assert.equal(riskDiagnostics([{ticker:'AAA'}],{AAA:a},'2026-10-05').vol[0].annualizedPct,null);
});
const evidence=[{source:'mcp:provider/record-1',asOf:'2026-09-01',claim:'Observed close 100 and 52-week range 80 to 120'}];
test('source dates, missing sleeves and verifier evidence gate promotion',()=>{
  assert.equal(validEvidence(evidence,'2026-08-31'),false);
  const row={status:'observed',score:8,evidence};
  const raw={researchVersion:'evidence-v1',ranking:[{t:'AAA',px:100,hi:120,lo:80,evidence}],research:{evidence:{AAA:{quality:row,momentum:row,growth:row}}},allocation:{picks:[{ticker:'AAA'}]},verdicts:[{t:'AAA',businessOk:true,rec:'buy',evidence}]};
  assert.deepEqual(assessResearch(raw,'2026-09-02').errors,[]);
  raw.research.evidence.AAA.quality={...row,status:'missing'};
  assert.ok(assessResearch(raw,'2026-09-02').errors.length);
  assert.ok(assessResearch({...raw,researchVersion:undefined},'2026-09-02').errors.length);
});
test('target identity follows content and tickets preserve exact decision provenance',()=>{
  const id=targetIdentity(target);assert.notEqual(id,targetIdentity({...target,asOf:'2026-09-02'}));
  assert.equal(makeTicket({targetId:id,modelVersion:'v1'},{asOf:'2026-09-02'}).targetId,id);
  assert.match(finalTargetExplanation(target),/4 active names/);
});
test('scheduled research rejects incomplete evidence without touching canonical target',()=>{
  const root=dirname(fileURLToPath(import.meta.url)), tmp=mkdtempSync(join(tmpdir(),'agentic-sim-'));
  try {
    cpSync(root,join(tmp,'producer'),{recursive:true,filter:p=>!p.includes('/raw')});
    const path=join(tmp,'producer','agentic-target.json'), before=readFileSync(path,'utf8');
    writeFileSync(join(tmp,'candidate.json'),JSON.stringify({picks:target.names}));
    const result=spawnSync(process.execPath,[join(tmp,'producer','finalize-target.mjs'),join(tmp,'candidate.json'),'--write'],{encoding:'utf8'});
    assert.notEqual(result.status,0);assert.match(result.stderr,/RESEARCH_INCOMPLETE/);assert.equal(readFileSync(path,'utf8'),before);
  } finally {rmSync(tmp,{recursive:true,force:true});}
});
// Simulate the complete sandbox workflow and canonical promotion without network or broker calls.
{
  const root=dirname(fileURLToPath(import.meta.url));
  const symbols=['NVDA','MSFT','JPM','JNJ','UNP','XOM','NEM','CAT','WMT','SPY'];
  const universe=symbols.map((t,i)=>({t,sec:'Sector '+i,px:100,hi:110,lo:90,pe:20,evidence}));
  const picks=universe.map(u=>({ticker:u.t,sector:u.sec,weightPct:10,dollars:100,entryZone:'95-105',stop:90,target:120,thesis:'Synthetic test',rr:'2:1'}));
  const source=readFileSync(join(root,'../.claude/workflows/agentic-research.js'),'utf8').replace('export const meta','const meta');
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  const run=new AsyncFunction('args','agent','parallel','phase','log',source);
  const agent=async (_prompt,opts)=>{
    if(opts.label==='source-inputs') return {rows:universe};
    if(opts.label==='synthesize') return {summary:'Synthetic proposal',picks};
    if(opts.label.startsWith('verify:')) return {verdicts:opts.label.slice(7).split('+').map(ticker=>({ticker,businessOk:true,recommendation:'buy',confidence:8,supports:true,entryQuality:6,biggestRisk:'test',entryRisk:'test',evidence}))};
    return {scores:symbols.map(ticker=>({ticker,score:8,status:'observed',note:'Synthetic test',evidence}))};
  };
  // Old server-side args shape: no evidence. The workflow's source-inputs stage must fill it.
  const raw=await run({universe:universe.map(({evidence,...u})=>u),book:1000},agent,fs=>Promise.all(fs.map(f=>f())),()=>{},()=>{});
  assert.equal(raw.researchVersion,'evidence-v1');assert.deepEqual(assessResearch(raw,'2026-09-02').errors,[]);
  const tmp=mkdtempSync(join(tmpdir(),'agentic-e2e-'));
  try {
    cpSync(root,join(tmp,'producer'),{recursive:true,filter:p=>!p.includes('/raw')});
    writeFileSync(join(tmp,'candidate.json'),JSON.stringify(raw));
    const promoted=spawnSync(process.execPath,[join(tmp,'producer/finalize-target.mjs'),join(tmp,'candidate.json'),'--asOf','2026-09-02','--no-prior','--write'],{encoding:'utf8'});
    assert.equal(promoted.status,0,promoted.stderr);
    const final=JSON.parse(readFileSync(join(tmp,'producer/agentic-target.json')));
    assert.equal(final.modelVersion,'mandate-a-ai-evidence-v1');assert.equal(final.research.coverage,1);assert.equal(validateTarget(final).valid,true);
    // Freeze the process clock in the test harness, never add a production trading override.
    const clock=join(tmp,'clock.mjs');
    writeFileSync(clock,`const OriginalDate=Date;globalThis.Date=class extends OriginalDate {constructor(...args){super(...(args.length?args:['2026-09-16T15:00:00Z']))}static now(){return OriginalDate.parse('2026-09-16T15:00:00Z')}};`);
    const broken={...final,names:[{ticker:'NVDA',weightPct:100}]};
    writeFileSync(join(tmp,'producer/agentic-target.json'),JSON.stringify(broken));
    writeFileSync(join(tmp,'producer/agentic-pending.json'),JSON.stringify({id:'test',created:'2026-09-16',status:'confirmed',targetId:targetIdentity(broken),legs:{buysNow:[{sym:'NVDA',dollars:100}]}}));
    const gated=spawnSync(process.execPath,['--import',clock,join(tmp,'producer/agentic-exec-gate.mjs')],{encoding:'utf8',env:{...process.env,PF_AGENTIC_AUTO:'on',PF_PASSPHRASE:''}});
    assert.equal(gated.status,30);assert.match(gated.stdout,/DEGRADED.*invalid research target/);assert.doesNotMatch(gated.stdout,/EXEC_TRADE|EXEC_BUYS/);
  } finally {rmSync(tmp,{recursive:true,force:true});}
  tests++;console.log('ok full scheduled workflow, promotion and resumed-ticket rejection simulation');
}
test('a lagging financials feed is labelled STALE FEED, never passed off as research (NVDA 2026-12-01)',()=>{
  const ev=(d,n=7)=>({status:'observed',score:n,evidence:[{source:'mcp:Robinhood-x/NVDA',asOf:d,claim:'recorded figure for test'}]});
  const raw={ranking:[{t:'NVDA'},{t:'XYZ'}],research:{evidence:{
    NVDA:{momentum:ev('2026-11-28',1),growth:ev('2026-10-31',9),catalyst:ev('2026-11-25',6),
      quality:{status:'missing',score:null,evidence:[],note:'Newest RH quarter (2026-07-26) is 128 days old, outside the 120-day window.'}},
    XYZ:{momentum:ev('2026-11-28'),growth:ev('2026-10-31'),catalyst:ev('2026-11-25'),
      quality:{status:'missing',score:null,evidence:[],note:'Unprofitable; no score.'}}}}};
  const r=assessResearch(raw,'2026-12-01');
  assert.ok(r.rows[0].reasons.some(x=>/^STALE FEED: quality/.test(x)));
  assert.deepEqual(r.staleFeed,['NVDA']);
  assert.ok(!r.rows[1].reasons.some(x=>/STALE FEED/.test(x)));
});
// Stale-feed retry pass (2026-12-01): a name the first QUALITY pass leaves missing gets one focused retry,
// and an observed retry result is used; a name the retry still can't source stays missing.
{
  const root=dirname(fileURLToPath(import.meta.url));
  const ev=[{source:'mcp:Robinhood-get_equity_quotes/X',asOf:'2026-09-02',claim:'synthetic quote for test'}];
  const symbols=['NVDA','MSFT','JPM','XOM','SPY'];
  const universe=symbols.map((t,i)=>({t,sec:'Sector '+i,px:100,hi:110,lo:90,pe:20,evidence:ev}));
  const picks=universe.map(u=>({ticker:u.t,sector:u.sec,weightPct:20,dollars:100,entryZone:'95-105',stop:90,target:120,thesis:'Synthetic test',rr:'2:1'}));
  const source=readFileSync(join(root,'../.claude/workflows/agentic-research.js'),'utf8').replace('export const meta','const meta');
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  const run=new AsyncFunction('args','agent','parallel','phase','log',source);
  const seen=[];
  const obs=(ticker)=>({ticker,score:8,status:'observed',note:'Synthetic test',evidence:ev});
  const miss=(ticker)=>({ticker,score:null,status:'missing',note:'STALE FEED: synthetic',evidence:[]});
  const agent=async (prompt,opts)=>{
    seen.push(opts.label);
    if(opts.label==='source-inputs') return {rows:universe};
    if(opts.label==='synthesize') return {summary:'Synthetic proposal',picks};
    if(opts.label.startsWith('verify:')) return {verdicts:opts.label.slice(7).split('+').map(ticker=>({ticker,businessOk:true,recommendation:'buy',confidence:8,supports:true,entryQuality:6,biggestRisk:'test',entryRisk:'test',evidence:ev}))};
    if(opts.label==='quality') return {scores:symbols.map(t=>['JPM','XOM'].includes(t)?miss(t):obs(t))};
    if(opts.label==='quality-retry'){ assert.match(prompt,/JPM, XOM/); assert.doesNotMatch(prompt,/SPY/); return {scores:[obs('JPM'),miss('XOM')]}; }
    return {scores:symbols.map(obs)};
  };
  const raw=await run({universe:universe.map(({evidence,...u})=>u),book:1000},agent,fs=>Promise.all(fs.map(f=>f())),()=>{},()=>{});
  assert.ok(seen.includes('quality-retry')); assert.ok(!seen.includes('growth-retry'));
  assert.equal(raw.research.evidence.JPM.quality.status,'observed');
  assert.equal(raw.research.evidence.XOM.quality.status,'missing');
  tests++;console.log('ok stale-feed retry pass fills what fresher sources can, leaves the rest missing');
}
// Fundamentals cache (2026-12-02): a name with a cached in-window quarter is listed CACHED in the quality/growth
// prompts and is NOT sent to the stale-feed retry; an out-of-window cache entry is ignored (nothing loosened).
{
  const root=dirname(fileURLToPath(import.meta.url));
  const ev=[{source:'mcp:Robinhood-get_equity_quotes/X',asOf:'2026-09-02',claim:'synthetic quote for test'}];
  const symbols=['NVDA','MSFT','JPM','XOM','SPY'];
  const universe=symbols.map((t,i)=>({t,sec:'Sector '+i,px:100,hi:110,lo:90,pe:20,evidence:ev}));
  const picks=universe.map(u=>({ticker:u.t,sector:u.sec,weightPct:20,dollars:100,entryZone:'95-105',stop:90,target:120,thesis:'Synthetic test',rr:'2:1'}));
  const source=readFileSync(join(root,'../.claude/workflows/agentic-research.js'),'utf8').replace('export const meta','const meta');
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  const run=new AsyncFunction('args','agent','parallel','phase','log',source);
  const prompts={}; const labels=[];
  const obs=(ticker)=>({ticker,score:8,status:'observed',note:'Synthetic test',evidence:ev});
  const miss=(ticker)=>({ticker,score:null,status:'missing',note:'STALE FEED: synthetic',evidence:[]});
  const agent=async (prompt,opts)=>{
    labels.push(opts.label); prompts[opts.label]=prompt;
    if(opts.label==='source-inputs') return {rows:universe};
    if(opts.label==='synthesize') return {summary:'Synthetic proposal',picks};
    if(opts.label.startsWith('verify:')) return {verdicts:opts.label.slice(7).split('+').map(ticker=>({ticker,businessOk:true,recommendation:'buy',confidence:8,supports:true,entryQuality:6,biggestRisk:'test',entryRisk:'test',evidence:ev}))};
    if(opts.label==='quality') return {scores:symbols.map(t=>['NVDA','JPM','XOM'].includes(t)?miss(t):obs(t))};
    if(opts.label==='quality-retry') return {scores:[obs('JPM'),miss('XOM')]};
    return {scores:symbols.map(obs)};
  };
  const qtr=(periodEnd)=>({periodEnd,revenue:5.7e10,netIncome:3.19e10,source:'mcp:Robinhood-get_sec_filing/NVDA-10Q',fetchedAt:'2026-12-01'});
  const fmpQ=(d)=>({...qtr(d),source:'mcp:FMP-statements/income-statement/X'});
  const fundamentals={NVDA:{quarters:[fmpQ('2026-11-01'),qtr('2026-10-26')]},MSFT:{quarters:[fmpQ('2026-10-30')]},JPM:{quarters:[qtr('2026-04-01')]}}; // FMP/AV rows are ignored: NVDA falls back to its SEC quarter, MSFT is uncached; // JPM cache is 245d old: ignored
  await run({universe:universe.map(({evidence,...u})=>u),book:1000,asOf:'2026-12-02',fundamentals},agent,fs=>Promise.all(fs.map(f=>f())),()=>{},()=>{});
  assert.match(prompts.quality,/CACHED FILINGS \(use these, cite their source and periodEnd as asOf; no need to re-fetch these\)/);
  assert.match(prompts.quality,/"ticker":"NVDA".*"asOf":"2026-10-26"/); assert.doesNotMatch(prompts.quality,/"ticker":"JPM","source"/);
  assert.match(prompts.growth,/CACHED FILINGS/); assert.doesNotMatch(prompts.quality,/"ticker":"MSFT","source"/); assert.doesNotMatch(prompts.quality,/mcp:FMP/);
  assert.match(prompts['quality-retry'],/JPM, XOM/); assert.doesNotMatch(prompts['quality-retry'],/NVDA/);
  // SEC-only (owner 2026-12-02/03): no sleeve or retry prompt may instruct an Alpha Vantage / FMP call.
  for(const [lbl,pr] of Object.entries(prompts).filter(([l])=>/^(momentum|quality|growth|catalyst)/.test(l))){
    assert.match(pr,/Do not call any Alpha Vantage or FMP tool, even if loaded \(owner licensing decision, Dec 2 2026\)/,lbl);
    assert.doesNotMatch(pr,/mcp__(Alpha|FMP)|mcp:(Alpha|FMP)|NEWS_SENTIMENT|EARNINGS_ESTIMATES|INSIDER_TRANSACTIONS|COMPANY_OVERVIEW|AV [A-Z_]{4,}|mcp__FMP__statements/,lbl);
  }
  assert.match(prompts['quality-retry'],/get_sec_filing_index/); assert.doesNotMatch(prompts['quality-retry'],/get_financials\b(?!,)[^.]*first/);
  tests++;console.log('ok fundamentals cache: cached name listed CACHED in quality prompt and skipped by the retry list');
}
// Report-date rule (Jack, 2026-12-24), whole path on Feb 3 2027 with synthetic figures: workflow -> evidence check -> gate ->
// promotion. LLY and NEM have the Sep 30 quarter cached; WM is not cached and only the retry finds it. Same run, no dates: held.
{
  const root=dirname(fileURLToPath(import.meta.url)), asOf='2027-02-03';
  const ev=[{source:'mcp:Robinhood-get_equity_quotes/X',asOf:'2027-02-02',claim:'synthetic quote for test'}];
  const symbols=['LLY','MSFT','JPM','WM','UNP','XOM','NEM','CAT','WMT','SPY'];
  const universe=symbols.map((t,i)=>({t,sec:'Sector '+i,px:100,hi:110,lo:90,pe:20,evidence:ev}));
  const picks=universe.map(u=>({ticker:u.t,sector:u.sec,weightPct:10,dollars:100,entryZone:'95-105',stop:90,target:120,thesis:'Synthetic test',rr:'2:1'}));
  const source=readFileSync(join(root,'../.claude/workflows/agentic-research.js'),'utf8').replace('export const meta','const meta');
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  const run=new AsyncFunction('args','agent','parallel','phase','log',source);
  const qtr=(periodEnd)=>({quarters:[{periodEnd,revenue:1e10,netIncome:1e9,source:'mcp:Robinhood-get_sec_filing/synthetic'}]});
  const fundamentals={LLY:qtr('2026-09-30'),NEM:qtr('2026-09-30'),WMT:qtr('2026-10-31'),...Object.fromEntries(['MSFT','JPM','UNP','XOM','CAT'].map(t=>[t,qtr('2026-12-31')]))};
  const reportDates={LLY:{reported:['2026-08-05','2026-10-29'],next:'2027-02-03'},WM:{reported:['2026-07-28','2026-10-27'],next:'2027-02-03'},NEM:{reported:['2026-07-23','2026-10-22'],next:'2027-02-18'}};
  const research=async (extra)=>{
    const prompts={};
    // A sleeve agent that follows its prompt: cached figures are cited, anything else is missing.
    const cached=(prompt)=>Object.fromEntries(JSON.parse(/CACHED FILINGS [^\n]*?: (\[.*\])/.exec(prompt)?.[1]||'[]').map(r=>[r.ticker,r]));
    const miss=(ticker)=>({ticker,score:null,status:'missing',note:'STALE FEED: newest quarter is outside the 120-day window',evidence:[]});
    const seen=(ticker,evidence)=>({ticker,score:8,status:'observed',note:'Synthetic test',evidence});
    const agent=async (prompt,opts)=>{
      prompts[opts.label]=prompt;
      if(opts.label==='source-inputs') return {rows:universe};
      if(opts.label==='synthesize') return {summary:'Synthetic proposal',picks};
      if(opts.label.startsWith('verify:')) return {verdicts:opts.label.slice(7).split('+').map(ticker=>({ticker,businessOk:true,recommendation:'buy',confidence:8,supports:true,entryQuality:6,biggestRisk:'test',entryRisk:'test',evidence:ev}))};
      if(/^(quality|growth)-retry$/.test(opts.label)) return {scores:symbols.map(t=>new RegExp('REPORT-DATE RULE.*"ticker":"'+t+'"').test(prompt)?seen(t,[{source:'mcp:Robinhood-get_sec_filing/'+t,asOf:'2026-09-30',claim:'synthetic quarter for test'}]):miss(t))};
      if(/^(quality|growth)$/.test(opts.label)){ const c=cached(prompt); return {scores:symbols.map(t=>t==='SPY'?seen(t,ev):c[t]?seen(t,[c[t]]):miss(t))}; }
      return {scores:symbols.map(t=>seen(t,ev))};
    };
    const raw=await run({universe:universe.map(({evidence,...u})=>u),book:1000,asOf,fundamentals,...extra},agent,fs=>Promise.all(fs.map(f=>f())),()=>{},()=>{});
    return {raw,prompts};
  };
  const on=await research({reportDates}), off=await research({});
  // The rule reaches quality and growth only, names exactly the older quarters that count, and rides back in the return.
  assert.match(on.prompts.quality,/"ticker":"LLY","source":"mcp:Robinhood-get_sec_filing\/synthetic","asOf":"2026-09-30"/);
  for(const k of ['quality','growth']) assert.match(on.prompts[k],/REPORT-DATE RULE.*For the tickers below ONLY.*\{"ticker":"LLY","from":"2026-08-27","to":"2026-10-05","nextReport":"2027-02-03"\}/);
  assert.match(on.prompts['quality-retry'],/ONLY these tickers: WM\..*REPORT-DATE RULE.*"ticker":"WM"/s); assert.doesNotMatch(on.prompts['quality-retry'],/LLY|NEM/);
  for(const [k,v] of Object.entries(on.prompts)) if(!/^(quality|growth)/.test(k)) assert.doesNotMatch(v,/REPORT-DATE RULE/,k);
  assert.deepEqual(on.raw.reportDates,reportDates);
  const pass=assessResearch(on.raw,asOf), held=assessResearch(off.raw,asOf);
  assert.deepEqual(pass.errors,[]); assert.deepEqual(pass.staleFeed,[]); assert.deepEqual(Object.keys(pass.reportDateRule).sort(),['LLY','NEM','WM']);
  assert.deepEqual(held.staleFeed,['LLY','WM','NEM']); assert.equal('reportDates' in off.raw,false);
  // Nothing supplied, nothing usable, or a next date already past: every prompt is the one the 120 days give, to the byte.
  const past=Object.fromEntries(Object.entries(reportDates).map(([t,d])=>[t,{...d,next:'2027-02-02'}]));
  for(const rd of [null,{},'x',{LLY:null,WM:{},NEM:{next:'2027-02-18'}},past]) assert.deepEqual((await research({reportDates:rd})).prompts,off.prompts);
  assert.doesNotMatch(JSON.stringify(off.prompts),/REPORT-DATE RULE/);
  const tmp=mkdtempSync(join(tmpdir(),'agentic-dates-'));
  try {
    cpSync(root,join(tmp,'producer'),{recursive:true,filter:p=>!p.includes('/raw')});
    const path=join(tmp,'producer/agentic-target.json'), before=readFileSync(path,'utf8');
    const finalize=(raw)=>{ writeFileSync(join(tmp,'candidate.json'),JSON.stringify(raw)); return spawnSync(process.execPath,[join(tmp,'producer/finalize-target.mjs'),join(tmp,'candidate.json'),'--asOf',asOf,'--held','LLY','--no-prior','--write'],{encoding:'utf8'}); };
    const blocked=finalize(off.raw);
    assert.equal(blocked.status,3); assert.match(blocked.stderr,/RESEARCH_INCOMPLETE: stale feed for LLY, WM, NEM \(33\.3% of universe\)/); assert.equal(readFileSync(path,'utf8'),before);
    // The finalizer judges by the dates in the return: drop them and the same research is refused.
    const {reportDates:_,...stripped}=on.raw, refused=finalize(stripped);
    assert.notEqual(refused.status,0); assert.match(refused.stderr,/RESEARCH_INCOMPLETE/); assert.equal(readFileSync(path,'utf8'),before);
    const done=finalize(on.raw);
    assert.equal(done.status,0,done.stderr); assert.match(done.stdout,/REPORT_DATE_RULE: .*LLY \(quarter 2026-09-30, next report 2027-02-03\)/);
    assert.deepEqual(JSON.parse(readFileSync(path,'utf8')).research.reportDateRule.LLY,{quarterEnd:'2026-09-30',nextReport:'2027-02-03'});
  } finally {rmSync(tmp,{recursive:true,force:true});}
  tests++;console.log('ok report dates: an older quarter counts until the next report, from prompt to promotion, and changes nothing without them');
}
test('Dec 1 vintage: a symbol with no closes after observation is named, pinned, then the vintage starts',()=>{
  const bars=(days,px)=>days.map(d=>({t:d+'T00:00:00Z',c:px}));
  const days=['2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-07','2026-12-08'];
  const tgt={...target,asOf:'2026-12-01'};
  const holey={AAA:bars(days,10),CCC:bars(days,30),DDD:bars(days,40),SPY:bars(days,100),BBB:bars(days.slice(0,2),20)};
  const first=observeTargets({target:tgt,histDay:holey,asOf:'2026-12-01T16:00:00Z'});
  assert.equal(first.tracks[0].status,'awaiting-next-close'); assert.deepEqual(first.tracks[0].waitingOn,[]);
  const stuck=observeTargets({prior:first,target:tgt,histDay:holey,asOf:'2026-12-09T16:00:00Z'});
  assert.equal(stuck.tracks[0].status,'missing-prices'); assert.deepEqual(stuck.tracks[0].waitingOn,['BBB']);
  const need=shadowNeeds(stuck,'2026-12-09'); assert.equal(need.BBB,'2026-12-02');
  const pins=shadowPins({},need,{day:holey},'2026-12-09'); assert.deepEqual(Object.keys(pins),['BBB']);
  const fixed=observeTargets({prior:stuck,target:tgt,histDay:{...holey,BBB:bars(days,20)},asOf:'2026-12-09T17:00:00Z'});
  const t=fixed.tracks[0]; assert.equal(t.startDay,'2026-12-02'); assert.equal(t.status,'tracking'); assert.deepEqual(t.waitingOn,[]);
  assert.equal(t.points.at(-1).day,'2026-12-08');
  assert.deepEqual(sessionsBetween('2026-11-25','2026-11-30'),['2026-11-27']);
  assert.deepEqual(shadowNeeds(fixed,'2026-12-09'),{});
});
test('Dec 10: a hole that opens AFTER the first owed day is still pinned, and the stuck rows name it',()=>{
  const S=['2026-11-17','2026-11-18','2026-11-19','2026-11-20','2026-11-23','2026-11-24','2026-11-25','2026-11-27','2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-07','2026-12-08','2026-12-09'];
  const bars=(days)=>days.map((d,i)=>({t:d+'T00:00:00Z',c:100+i}));
  const hole=(sym,d)=>(sym==='BBB'&&d>'2026-11-24')||(sym==='CCC'&&d>='2026-11-23'&&d<='2026-11-25');
  const syms=['AAA','BBB','CCC','DDD','SPY'];
  const hist=(upto,fixed=false)=>Object.fromEntries(syms.map(s=>[s,bars(S.filter(d=>d<=upto&&(fixed||!hole(s,d))))]));
  const tgt={...target,asOf:'2026-11-18'};
  let st=observeTargets({target:tgt,histDay:hist('2026-11-17'),asOf:'2026-11-18T16:00:00Z'});
  st=observeTargets({prior:st,target:tgt,histDay:hist('2026-11-20'),asOf:'2026-11-21T16:00:00Z'});
  st=observeTargets({prior:st,target:tgt,histDay:hist('2026-12-09'),asOf:'2026-12-10T16:00:00Z'});
  const t0=st.tracks[0]; assert.equal(t0.latest.day,'2026-11-20'); assert.deepEqual(t0.waitingOn,['BBB','CCC']);
  const pins=shadowPins({},shadowNeeds(st,'2026-12-10'),{day:hist('2026-12-09')},'2026-12-10');
  assert.equal(pins.BBB,'2026-11-25'); assert.equal(pins.CCC,'2026-11-23');   // v309 pinned neither (closes within 7 days)
  const plan=planHistoricals(['AAA','BBB','CCC','DDD','SPY'],{day:hist('2026-12-09')},'2026-12-10',{pinned:pins,fullCap:30});
  assert.deepEqual(plan.pin.map(r=>r.sym).sort(),['BBB','CCC']);
  const fixed=observeTargets({prior:st,target:tgt,histDay:hist('2026-12-09',true),asOf:'2026-12-10T17:00:00Z'});
  assert.equal(fixed.tracks[0].latest.day,'2026-12-09'); assert.deepEqual(fixed.tracks[0].waitingOn,[]);
  // yesterday's bar not landed yet (plan runs before the morning fetch): left to the tail, no pin
  const early=shadowPins({},{AAA:'2026-12-09'},{day:hist('2026-12-08',true)},'2026-12-10'); assert.equal(early.AAA,undefined);
});
console.log(`${tests} correctness regressions passed`);
