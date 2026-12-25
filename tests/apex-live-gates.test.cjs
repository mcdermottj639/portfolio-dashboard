// Exercise the same read-only path used by the ticket, Today and review handoff.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Live=require('../ui/apex-live.js'), A=require('../ui/apex.js'), R=require('../ui/apex-review.js');

const scanAt='2026-12-07T13:00:00Z', at='2026-12-07T16:00:00Z', now=Date.parse(at);
function fixture({breakout=false,time=at}={}){
  const levels={limit:100,stop:90,tp1:120,orderType:breakout?'stop_limit':'limit',trigger:breakout?99:100};
  const manifest={schema:1,kind:'apex-live',sourceVersion:'v2.9-paper-1',rulesVersion:'v2.9',asOf:scanAt,
    universeCount:12,gatedCount:1,targets:{Y:20},checks:{},withdrawn:[],
    top5:[{...levels,trigger:breakout?null:100,sym:'Y',picked:true,name:'Example',why:'Synthetic',
      composite:7,firstRecommendedAt:scanAt,setup:breakout?'A':'B',entry:100,atr:5,stopBasis:'Research',
      sector:'Healthcare',theme:'health',earningsDate:null}]};
  const instruments={Y:{source:'Robinhood',scan:scanAt,tradable:true,tradableAt:time,...(breakout?{trigger:99}:{})}};
  const approval={...levels,book:'Apex',version:'v2.9',scan:scanAt,symbol:'Y',qty:20,ask:100,
    checkedAt:time,accountAt:time,ordersAt:time,askAt:time,triggerAt:time,
    ...Object.fromEntries(R.checks.map(k=>[k,true]))};
  const data={generatedAt:time,quotes:{Y:{last_trade_price:100,last_trade_at:time,_fetchedAt:time}},
    main:{positionsCarried:false,asOf:time,apexChecks:{Y:approval},
      placedBuys:{asOf:time,bySym:{}},openOrders:{asOf:time,bySym:{}}}};
  const legacy={targets:{OLD:20},top5:[{sym:'OLD',...levels}],heldLevels:[{sym:'X',stop:90,tp1:120}]};
  return {manifest,instruments,data,legacy,earn:{},wash:{},positions:[]};
}

function run(f){
  const scan=Live.build(f.legacy,f.manifest,Date.now(),f.instruments);
  const status=A.researchStatus(scan);
  const index=rows=>Object.fromEntries(rows.map(r=>[r.sym,r]));
  const cfg={...A.DEFAULT_CFG,researchVersion:'v2.9',researchAsOf:scan.asOf,researchStatus:status,
    researchReady:status.ready,targets:scan.targets,levels:index(scan.top5),exitLevels:index(scan.heldLevels),
    themeMap:scan.themeMap,snapAgeMin:0,wash:f.wash,placedBuys:f.data.main.placedBuys,openOrders:f.data.main.openOrders};
  const st=A.state({equity:10000,positions:f.positions});
  const out=A.rules(st,{cfg,review:true,earningsMap:f.earn});
  Object.assign(cfg,R.context(scan,f.data,cfg,st,out,f.earn));
  const actions=()=>A.actionLines(st,out,cfg), prompt=()=>A.portfolioPrompt(st,out,cfg);
  const ticket=()=>A.ticket(st,out,cfg);
  const html=()=>{const el={};A.render(el,st,out,cfg);return el.innerHTML;};
  return {cfg,out,actions,prompt,ticket,html};
}

test('only a current, privately verified v2.9 entry is proposed, with the exact order type and size',t=>{
  t.mock.method(Date,'now',()=>now);
  for(const breakout of [false,true]){
    const x=run(fixture({breakout}));
    assert.deepEqual(x.actions().map(l=>[l.sym,l.orderType,l.qty]),[['Y',breakout?'stop_limit':'limit',20]]);
    assert.match(x.prompt(),/BUY 20 Y/);
    assert.doesNotMatch(x.prompt(),/\bOLD\b|rules v2\.8/);
    assert.equal(x.ticket().buys[0].actionable,true);
    assert.match(x.html(),/data-apex-trade="Y"/);
    if(breakout)assert.match(x.prompt(),/trigger \$99\.00/);
    x.cfg.levels.Y.limit=99;
    assert.deepEqual(x.actions(),[]);
  }
});

test('withdrawn, unavailable, incomplete, conflicting or changed checks never become a buy',t=>{
  t.mock.method(Date,'now',()=>now);
  for(const edit of [
    f=>delete f.instruments.Y, f=>f.instruments.Y.tradable=false,
    f=>f.instruments.Y.tradableAt='2026-12-06T16:00:00Z',
    f=>f.instruments.Y.tradableAt='2026-12-07T16:01:00Z',
    f=>delete f.instruments.Y.trigger, f=>delete f.data.main.apexChecks.Y.triggerAt,
    f=>f.data.main.apexChecks.Y.ask=98, f=>f.manifest.top5[0].earningsDate='2026-12-10',
    f=>f.manifest.withdrawn.push('Y'), f=>delete f.data.main.apexChecks,
    f=>f.data.main.apexChecks.Y.version='v2.8', f=>f.data.main.apexChecks.Y.qty=21,
    f=>f.data.main.apexChecks.Y.orderType='limit', f=>f.data.main.apexChecks.Y.noConflict=false,
    f=>f.data.main.apexChecks.Y.askAt='2026-12-07T15:55:00Z',
    f=>f.data.main.placedBuys.bySym.Y={state:'open',at:scanAt},
    f=>f.data.main.apexPaused={scan:scanAt,names:['Y']},
    f=>f.earn.Y={daysAway:2}, f=>f.wash.Y={clear:'2027-01-01'}
  ]){
    const f=fixture({breakout:true});edit(f);
    const x=run(f);
    assert.deepEqual(x.actions(),[],String(edit));
    assert.ok(x.ticket().buys.every(b=>!b.actionable&&!b.qty&&!b.action));
    assert.doesNotMatch(x.prompt(),/BUY \d|ADD \d/);
    assert.doesNotMatch(x.html(),/data-apex-trade=|data-apex-confirm|this week: buy/);
  }
});

test('earnings hold counts open sessions and the check expires at a shortened close',()=>{
  const E=require('../ui/apex-entry.js');
  const beforeBell=Date.parse('2026-12-24T17:59:59Z');
  assert.equal(E.openUntil(beforeBell),beforeBell+1000);
  assert.equal(E.withinSessions('2026-12-30',beforeBell,3),true);
  assert.equal(E.withinSessions('2026-12-31',beforeBell,3),false);
});

test('pending rows explain missing eligibility and never fabricate a breakout trigger',t=>{
  t.mock.method(Date,'now',()=>now);
  const f=fixture({breakout:true});
  delete f.instruments.Y.trigger;
  assert.match(run(f).html(),/Awaiting the original breakout trigger/);
  delete f.instruments.Y;
  const x=run(f);
  assert.match(x.ticket().buys[0].watchReason,/Robinhood/);
  assert.match(x.html(),/Trigger pending/);
  assert.match(x.html(),/Buy selected · verification pending/i);
  assert.equal(x.ticket().buys[0].entryStatus,'pending');
  assert.doesNotMatch(x.html(),/Trigger \$0|top 5|Friday swap/);
});

test('an open page loses its buy and review prompt at five minutes or the bell',t=>{
  let clock=now;t.mock.method(Date,'now',()=>clock);
  for(const [time,duration] of [[at,300000],['2026-12-07T20:59:32Z',28000]]){
    clock=Date.parse(time);
    const x=run(fixture({time}));
    clock+=duration-1;
    assert.equal(x.actions().length,1);
    clock++;
    assert.deepEqual(x.actions(),[]);
    assert.doesNotMatch(x.html(),/data-apex-confirm/);
  }
});

test('weekly rollover retires entries while preserving independent exits and earlier open buys',t=>{
  const monday=Date.parse('2026-12-14T05:00:00Z');
  t.mock.method(Date,'now',()=>monday);
  const f=fixture();
  const cached=Live.build(f.legacy,f.manifest,now,f.instruments);
  assert.equal(A.researchStatus(cached,monday-1).ready,true);
  assert.equal(A.researchStatus(cached,monday).ready,false);
  f.positions=[{symbol:'X',qty:3,px:89,avg:90},{symbol:'IREN',qty:5,px:50,avg:100}];
  f.data.main.placedBuys.bySym.OLD={state:'open',at};
  const x=run(f);
  assert.deepEqual(x.actions().map(l=>[l.side,l.sym]),[['sell','X']]);
  assert.match(x.html(),/Other open buys on file/);
  assert.match(x.html(),/\bOLD\b/);
  assert.match(x.prompt(),/SELL 3 X/);
  assert.doesNotMatch(x.prompt(),/BUY \d|SELL \d+ IREN/);
});

test('new entry levels and changed weights never become a held exit or drift trade',t=>{
  t.mock.method(Date,'now',()=>now);
  const f=fixture();
  f.positions=[{symbol:'Y',qty:40,px:89,avg:90},{symbol:'OLD',qty:20,px:100,avg:100}];
  const x=run(f);
  assert.deepEqual(x.actions(),[]);
  assert.ok(!x.out.some(r=>r.kind==='drift'||r.kind==='reload'));
  assert.equal(x.ticket().stops.find(r=>r.sym==='Y').stop,null);
  assert.equal(A.exitLevelsFor({...x.cfg,exitLevels:undefined},'Y'),null);
  assert.equal(A.themeRoom(A.state({positions:[],equity:10000}),x.cfg,'NVDA',{other:10000,capped:0}),0);
});

test('an add requires its own held plan and stays within the remaining position weight',t=>{
  t.mock.method(Date,'now',()=>now);
  const f=fixture();
  f.positions=[{symbol:'Y',qty:5,px:100,avg:100}];
  f.data.main.apexChecks.Y.qty=15;
  assert.deepEqual(run(f).actions(),[]);
  f.legacy.heldLevels.push({sym:'Y',stop:88,tp1:140});
  const x=run(f);
  assert.deepEqual(x.actions().map(l=>[l.sym,l.qty]),[['Y',15]]);
  assert.equal(x.ticket().stops[0].stop,88);
  assert.equal(x.ticket().buys[0].stop,90);
});

// v282 (Jack, Dec 9 2026: "Ticket stays up"). Expired checks keep an in-range ticket on screen; Confirm stays closed.
test('expired evidence keeps an in-range ticket visible but never actionable',t=>{
  t.mock.method(Date,'now',()=>now+300000);
  const x=run(fixture()), b=x.ticket().buys[0];
  assert.equal(b.inRange,true);
  assert.ok(b.qty>0);
  assert.equal(b.actionable,false);
  assert.match(x.html(),/Buy · in range/);
  assert.match(x.html(),/In range/);
  assert.doesNotMatch(x.html(),/No new buys ready/);
  assert.deepEqual(x.actions(),[]);
});
test('private failure reasons are bound to the current publication and cannot grant permission',t=>{
  t.mock.method(Date,'now',()=>now);
  const f=fixture();delete f.data.main.apexChecks;
  const d=f.data.main.apexDiagnostics={scan:scanAt,at,reason:'history',symbols:{}};
  // v314: the reason shows on the Research selections card (ui/living.js reads ticket().buys[].watchReason), no longer in the Apex card HTML.
  const why=x=>x.ticket().buys.map(b=>b.watchReason||'').join(' ')+' '+x.html();
  assert.match(why(run(f)),/Order history was incomplete/);
  d.at=scanAt;
  assert.doesNotMatch(why(run(f)),/Order history was incomplete/);
  d.at=at;d.reason='private arbitrary text';
  assert.doesNotMatch(why(run(f)),/private arbitrary text/);
  // A check that never finished says so, and names what it could not read by fixed labels only.
  d.reason='evidence';d.missing=['main-all-orders','apex-earnings','private arbitrary text'];
  assert.match(why(run(f)),/The account check did not finish\. Not confirmed: full order history, earnings dates\./);
  assert.doesNotMatch(why(run(f)),/private arbitrary text/);
  delete d.missing;
  assert.match(why(run(f)),/The account check did not finish\./);
  assert.deepEqual(run(f).actions(),[]);
});
