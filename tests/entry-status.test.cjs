// Synthetic, time-pinned checks for the presentation of v2.9 selections.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const A=require('../ui/apex.js');
const asOf='2026-12-07T13:00:00Z', at='2026-12-07T16:00:00Z';
const levels={picked:true,limit:100,trigger:100,orderType:'limit',stop:90,tp1:120,
  tradable:true,tradableAt:at,watchOnly:false};
function plan({level={},view={},config={},earningsMap={}}={}){
  const cfg={...A.DEFAULT_CFG,researchVersion:'v2.9',researchAsOf:asOf,researchReady:true,
    snapAgeMin:0,targets:{Y:20},themeMap:{Y:'health'},levels:{Y:{...levels,...level}},
    entryReviews:{Y:{kind:'near',sessionOpen:true,reviewDue:false,quote:100,quoteAsOf:at,gapPct:0,...view}},
    ...config};
  const st=A.state({equity:10000,positions:[]}), out=A.rules(st,{cfg,earningsMap});
  const t=A.ticket(st,out,cfg), row=t.buys[0], html=A.ticketHtml(t,String);
  const actions=A.actionLines(st,out,cfg);
  if(!row.actionable){
    // v301: an in-range selection keeps its share count on screen; Confirm stays closed.
    if(!row.inRange) assert.equal(row.qty,null);
    assert.equal(row.action,null);
    assert.deepEqual(actions,[]);
    assert.doesNotMatch(A.portfolioPrompt(st,out,cfg),/^• (BUY|ADD) /m);
  }
  return {row,html,actions};
}
const unverified={tradable:null,tradableAt:null,watchOnly:true,watchReason:'Awaiting Robinhood verification.'};
test('missing proof or a missing, closed or stale quote stays selected, with no order',t=>{
  t.mock.method(Date,'now',()=>Date.parse(at));
  const above={quote:103,gapPct:3,kind:'waiting'};
  for(const opts of [{},{level:unverified},{view:{quote:null,gapPct:null}},
      {view:{...above,sessionOpen:false}},{view:{...above,quoteAsOf:asOf}},
      {view:above,config:{snapAgeMin:90}}]){
    const {row,html}=plan(opts);
    assert.equal(row.entryStatus,'pending');
    assert.equal(row.entryLabel,'Buy selected · verification pending');
    if(row.inRange){ // v301: last quote within the limit keeps the ticket up (display only)
      assert.match(html,/data-apex-in-range-box/);
      continue;
    }
    assert.match(html,/data-apex-selected="Y"/);
    assert.doesNotMatch(html,/data-apex-watch="Y"|data-apex-ticket-qty/);
  }
});
test('watch needs an observed price outside the entry condition, even with outstanding checks',t=>{
  t.mock.method(Date,'now',()=>Date.parse(at));
  for(const opts of [{view:{quote:103,gapPct:3,kind:'waiting'},level:unverified},
      {level:{orderType:'stop_limit',trigger:99},view:{quote:97,gapPct:-3,kind:'conditional'}}]){
    const {row,html}=plan(opts);
    assert.equal(row.entryStatus,'watch');
    assert.match(row.watchReason,/above|trigger/);
    assert.match(html,/data-apex-watch="Y"/);
    assert.doesNotMatch(html,/data-apex-selected="Y"/);
  }
});
test('known holds, invalidated setups and outstanding orders take precedence over missing verification',t=>{
  t.mock.method(Date,'now',()=>Date.parse(at));
  for(const opts of [{view:{paused:true}},{view:{reviewDue:true}},{view:{quote:89,gapPct:-11}},
      {view:{targetReached:true}},{view:{earningsHold:'2026-12-09'}},{earningsMap:{Y:{daysAway:1}}},
      {config:{wash:{Y:{clear:'2027-01-01'}}}},{level:{...unverified,tradable:false}}]){
    const {row,html}=plan({level:unverified,...opts});
    assert.equal(row.entryStatus,'review',JSON.stringify(opts));
    assert.match(html,/data-apex-paused/);
    assert.doesNotMatch(html,/data-apex-selected="Y"|data-apex-watch="Y"/);
  }
  const {row}=plan({level:unverified,config:{placedBuys:{bySym:{Y:{state:'open',at}}}}});
  assert.equal(row.entryStatus,'placed');
});
test('only a still-actionable selection displays ready, and expiry returns it to pending',t=>{
  let now=Date.parse(at);t.mock.method(Date,'now',()=>now);
  const view={approval:{...levels,scan:asOf,symbol:'Y',qty:20,checkedAt:at,until:now+300000,ask:100}};
  const {row,html,actions}=plan({view});
  assert.equal(row.entryStatus,'ready');
  assert.equal(actions.length,1);
  assert.match(html,/Ready to buy · 1/);
  now+=300000;
  const later=plan({view}).row;
  assert.equal(later.entryStatus,'pending');
  assert.equal(later.inRange,true);
});
test('closed market and missing quote during market hours give distinct reasons',t=>{
  const R=require('../ui/apex-review.js');
  const row={...levels,sym:'Y'};
  let now=Date.parse('2026-12-07T22:00:00Z');
  t.mock.method(Date,'now',()=>now);
  const current=()=>plan({level:unverified,view:R.review(row,asOf,{},now)}).row;
  assert.match(current().watchReason,/Market closed.*fresh ask.*Robinhood/);
  now=Date.parse(at);
  assert.doesNotMatch(current().watchReason,/Market closed/);
  assert.match(current().watchReason,/regular-session quote/);
});
