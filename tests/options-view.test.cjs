const test = require('node:test');
const assert = require('node:assert/strict');
const {adapt, panel, badge} = require('../ui/options-view.js');
const snapshot = {asOf:'2026-12-17T14:41:00Z'};
const sample = {underlying:'DEMO',expiration:'2027-01-15',strategy:'Covered call',covered:true,
  strike:100,live:true,iv:45,delta:.4,premium:4,dte:28,confidence:60,pop:32,annYield:88,
  thesis:['Defined-risk income · 88% annualized'],ivRank:1,assignProb:40};
test('a carried older snapshot never borrows a stock price or personal cost',()=>{
  const original=JSON.stringify(sample);
  const r=adapt(snapshot,sample,'idea');
  for (const k of ['pop','confidence','assignProb']) assert.ok(!(k in r));
  assert.equal(r.dte,29);
  for (const k of ['chartBasis','annYield','costBasis','ivRank','breakeven']) assert.equal(r[k],null);
  assert.equal(r.cc.crossover,104);
  assert.equal(r.cc.itmPct,null);
  assert.doesNotMatch(JSON.stringify(r.thesis),/Defined-risk|88%/);
  assert.equal(JSON.stringify(sample),original);
});
test('one credit for income, yield, capped result and basis, with model odds only for quotes',()=>{
  const data={...sample,underlyingPx:95,costBasis:105,bid:3.5,ask:4.5,earningsDate:'2027-01-04',realizedVolPct:35};
  const r=adapt(snapshot,data,'idea');
  assert.equal(r.income,400);assert.equal(r.annYield,53);assert.equal(r.cc.profitPct,0);
  assert.equal(r.chartBasis,105);assert.equal(r.cc.maxGain,-1);assert.equal(r.breakeven,null);
  assert.match(panel(r),/Unreachable/);assert.match(panel(r),/spread \$1.00/);
  assert.match(panel(r),/Earnings in window · 2027-01-04/);
  const est=adapt(snapshot,{...data,live:false,estPremium:3},'idea');
  assert.equal(est.income,300);assert.equal(est.cc.itmPct,null);assert.equal(est.cc.crossover,103);
  assert.doesNotMatch(panel(est),/Bid \$|Above strike/);
  assert.equal(adapt(snapshot,{...data,expiration:'2026-12-17'},'idea').annYield,null);
});
test('positions use entry credit, never mark. Unknown and partial orders do not draw a payoff',()=>{
  const a={...sample,side:'short',type:'call',perShare:3,mark:8,costBasis:95,underlyingPx:93,
    breakeven:103,premium:600,contracts:2,guardrail:{dte:28,tier:'demo'}};
  const r=adapt(snapshot,a,'position');
  assert.deepEqual(r.guardrail,a.guardrail);assert.equal(r.breakeven,92);assert.equal(r.cc.crossover,103);
  for(const extra of [{},{multiLeg:true},{multiLeg:false,state:'partially_filled'}]){
    const n=adapt(snapshot,{...a,...extra},'pending');
    assert.equal(n.credit,null); assert.equal(n.perShare,null);assert.equal(n.breakeven,null);
  }
  assert.equal(adapt(snapshot,{...a,multiLeg:false},'pending').breakeven,92);
});
test('no signal on collateralized puts, collars or older scores, long calls retain their own metric',()=>{
  const put=adapt(snapshot,{...sample,optType:'put',covered:false,strategy:'Cash-secured put'},'idea');
  assert.equal(put.pop,undefined);assert.equal(put.breakeven,96);
  assert.equal(adapt(snapshot,{...sample,strategy:'Collar',confidence:55},'idea').confidence,undefined);
  assert.equal(adapt(snapshot,{...sample,optSide:'long',strategy:'Long call'},'idea').pop,32);
});
test('short, flat and outdated IV series do not qualify',()=>{
  const obs=Array.from({length:60},(_,idx)=>({d:new Date(Date.parse(snapshot.asOf)-(59-idx)*86400000).toISOString().slice(0,10),v:idx+1}));
  const render=(series,v)=>badge(adapt({...snapshot,ivObserved:{DEMO:v},ivHistory:{DEMO:series}},{...sample,iv:v},'idea'));
  assert.match(render(obs,60),/IV rank 100 · 60 obs/);
  assert.match(render(obs.slice(-5),60),/5\/60/);
  assert.doesNotMatch(render(obs,61),/IV rank \d/);
  assert.doesNotMatch(render(obs.map(o=>({...o,v:40})),40),/IV rank \d/);
});
test('a below-cost sale can be positive with credit. Unknown package results stay withheld',()=>{
  const guardrail={tier:'STRIKE_UNDER_BASIS',text:'assignment realizes a loss',ifAssignedPerSh:2,profitCaptured:.6};
  const p={...sample,costBasis:102,type:'call',side:'short',perShare:4,guardrail};
  const result=adapt(snapshot,p,'position');
  assert.equal(result.cc.maxGain,2);
  assert.equal(result.guardrail.tier,guardrail.tier);
  assert.match(result.guardrail.text,/before premium/);
  const pending=adapt(snapshot,{...p,multiLeg:true},'pending');
  assert.equal(pending.guardrail.ifAssignedPerSh,null);
  assert.equal(pending.guardrail.profitCaptured,null);
  assert.equal(guardrail.ifAssignedPerSh,2);
  assert.equal(adapt(snapshot,{...sample,premium:-1},'idea').quoteIncomplete,true);
  assert.match(panel(adapt(snapshot,{...sample,live:false,estPremium:3},'idea')),/source unverified/);
});
