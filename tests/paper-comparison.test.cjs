const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../ui/paper-comparison.js');
const asOf='2026-11-23T08:00:00-05:00', dates=['2026-11-24','2026-11-25','2026-11-27','2026-11-30'];
const bars=closes=>closes.map((c,i)=>[dates[i],i?c:100,Math.min(100,c),c]);
function fixture(){
  const picks=[{sym:'AAA',w:50,status:'entered',entryDate:dates[0],entryPx:100,stop:90}];
  const paths={[asOf]:{AAA:bars([110,120,80,130]),SPY:bars([100,100,105,110])}};
  const doc={schema:1,paper:true,asOf:'2026-12-01T07:52:00-05:00',cohorts:[{asOf,picks}],paths};
  const rows=dates.map(t=>({t,equity:100,cumFlow:0}));
  const data={main:{equityHistory:structuredClone(rows)},agentic:{equityHistory:rows}};
  return {doc,data,paths:paths[asOf]};
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' vs '+b);
test('same closes, idle cash, gap stop, costs, no entry-day gain, no post-stop rebound, SPY price return',async()=>{
  const {doc,data}=fixture(),w=C.compare(doc,data)[0].windows[0];
  assert.deepEqual([w.start,w.end,w.n],[dates[0],dates[2],2]);
  near(w.paper,100*(89.9/104.9-1));near(w.spy,5);assert.equal(w.apex,0);
  const {simulate}=await import('../producer/apex-paper.mjs');
  const sim=simulate(doc.cohorts,[],doc.paths,30,{asOf:doc.asOf}).arms.paper.perCohort[0];
  near(sim.retNetPct,-10.1);
  near(C.curve(doc.cohorts[0],doc.paths[asOf],dates[3]).points.at(-1).nav,100+sim.retNetPct);
});
test('separate accounts, compounded inferred flows including withdrawals, never IRA',()=>{
  const {doc,data}=fixture(),r=data.main.equityHistory;
  Object.assign(r[1],{equity:210,cumFlow:100});Object.assign(r[2],{equity:181,cumFlow:50});
  data.ira=data.main;
  const w=C.compare(doc,data)[0].windows[0];near(w.apex,21);assert.equal(w.agentic,0);
  const html=C.html(doc,data);assert.match(html,/Live Apex/);assert.match(html,/Agentic/);assert.match(html,/\+21.00%/);assert.doesNotMatch(html,/181|210|cumFlow/);
});
test('shorter shared interval is explicit, longer interval never substitutes an account date',()=>{
  const {doc,data}=fixture();data.agentic.equityHistory.splice(2,1);
  const [both,full]=C.compare(doc,data)[0].windows;
  assert.equal(both.end,dates[1]);assert.equal(full.end,dates[2]);assert.equal(full.agentic,null);near(full.spy,5);
  data.main.equityHistory.shift();
  assert.equal(C.compare(doc,data)[0].windows[0].apex,null);
});
test('unknown flow, duplicate, measurement change and missing account cannot masquerade as flat',()=>{
  for(const mutate of [r=>delete r[1].cumFlow,r=>r.push(r[1]),r=>r[1].basisShift=true]){
    const {doc,data}=fixture();mutate(data.main.equityHistory);
    assert.equal(C.compare(doc,data)[0].windows.at(-1).apex,null);
    assert.match(C.html(doc,{}),/Unavailable/);
  }
});
test('holidays skipped, missing sessions truncate, invalid or pending inputs cannot become cash',()=>{
  for(const sym of ['SPY','AAA']){
    const {doc,data,paths}=fixture();paths[sym].splice(1,1);
    assert.equal(C.compare(doc,data)[0].windows.length,0);
  }
  for(const change of [p=>p.status='pending',p=>p.w=null,p=>p.entryPx=101]){
    const {doc,data}=fixture();change(doc.cohorts[0].picks[0]);assert.equal(C.compare(doc,data)[0].windows.length,0);
  }
  assert.equal(C.cutoff('2026-11-27T12:59:00-05:00'),'2026-11-26');
  assert.equal(C.cutoff('2026-11-27T13:00:00-05:00'),'2026-11-27');
});
test('fixed horizons stop at 30 sessions, carry a stopped allocation and agree with sim-1',async()=>{
  const {doc,data,paths}=fixture(),P=require('../ui/apex-paper.js');
  doc.cohorts[0].picks.push({...doc.cohorts[0].picks[0],sym:'BBB',w:10});
  paths.BBB=bars([100,100,100,100]);
  for(let i=4;i<=31;i++){
    const d=P.addSessions(dates[0],i);
    paths.BBB.push([d,100,100,100+i]);paths.SPY.push([d,100,100,100]);
  }
  doc.asOf='2027-02-01T08:00:00-05:00';
  const group=C.compare(doc,data)[0];
  assert.deepEqual(group.windows.map(w=>w.n),[3,30,5,10,20]);
  const {simulate}=await import('../producer/apex-paper.mjs');
  const sim=simulate(doc.cohorts,[],doc.paths,30,{asOf:doc.asOf}).arms.paper.perCohort[0];
  assert.equal(sim.complete,true);near(group.windows[1].paper,100*((100+sim.retNetPct)/104.88-1));
});
