const test = require('node:test');
const assert = require('node:assert/strict');
const {calculate} = require('../ui/apex-stock-results.js');
const now='2026-12-07T16:00:00Z';
const quote={_fetchedAt:now,last_trade_at:now,last_trade_price:'120'};
const leg=(sym,side,shares,dollars)=>({sym,side,shares,dollars,priceAt:dollars/shares});
const day=(date,...trades)=>({date,source:'orders',trades});
const buy=day('2026-11-06',leg('A','BUY',2,200));
const sell=day('2026-11-09',leg('A','SELL',2,375));
const pos=(symbol,qty)=>({symbol,qty,px:999});
const main=(days=[buy],positions=[pos('A',2)])=>({
  asOf:now,decisions:{decisions:days},positions,
  orderHistoryRefresh:{status:'fetched',historicalCoverage:'fetched',coveredFrom:'2026-11-06',attemptedAt:now}
});
const calc=(m,q={A:quote})=>calculate(m,q,now);

test('uses broker dollars and average purchase basis across partial sales, exits and repurchases',()=>{
  const m=main([day('2026-11-12',leg('A','BUY',1,105)),
    day('2026-11-11',leg('A','SELL',3,375)),
    day('2026-11-10',leg('A','SELL',1,100)),
    day('2026-11-09',leg('A','BUY',2,240)),buy],[pos('A',1)]);
  const before=structuredClone(m);
  assert.deepEqual(calc(m),{status:'matched',closed:35,open:15,total:50,cost:545,
    omittedOpen:false,rows:[{sym:'A',closed:35,open:15,qty:1,cost:545}],reason:''});
  assert.deepEqual(m,before);
});

test('partially sold lots retain the weighted remaining basis and current mark',()=>{
  const m=main([buy,day('2026-11-09',leg('A','BUY',2,240)),day('2026-11-10',leg('A','SELL',1,100))],[pos('A',3)]);
  assert.deepEqual(calc(m,{A:{...quote,last_extended_hours_trade_price:'125',last_extended_hours_trade_at:'2026-12-07T16:01:00Z'}}).rows,
    [{sym:'A',closed:-10,open:45,qty:3,cost:440}]);
});

test('excludes pre-period and core trades, legacy disposals and future events',()=>{
  const m=main([day('2026-11-05',leg('B','BUY',1,10)),buy,
    day('2026-11-07',leg('B','SELL',1,20),leg('IREN','BUY',2,200)),sell,
    day('2026-12-08',leg('A','BUY',1,200))],[pos('IREN',2)]);
  assert.equal(calc(m,{}).total,175);
  assert.equal(calc(m,{}).status,'matched');
});

test('no usable evidence is unknown, genuine breakeven is zero',()=>{
  for(const m of [null,main([]),main([sell],[]),main([{...buy,source:'owner'}]),
    main([{...buy,source:'paper'}]),main([day('2026-11-06',leg('A','BUY',null,200))])]){
    const r=calc(m);assert.equal(r.status,'unavailable');assert.equal(r.total,null);assert.equal(r.cost,null);
  }
  const flat=calc(main([buy,day('2026-11-07',leg('A','SELL',2,200))],[]),{});
  assert.equal(flat.status,'matched');assert.equal(flat.total,0);
});

test('opening inventory, missing sales, duplicate days and mixed daily sides cannot fake a closed result',()=>{
  for(const m of [main([buy],[pos('A',3)]),main([buy],[]),main([buy,buy],[pos('A',4)]),
    main([buy,day('2026-11-09',leg('A','SELL',3,300))],[]),
    main([day('2026-11-07',...buy.trades,...sell.trades)],[]),
    main([buy,{...sell,source:'owner'}],[]),main([buy],[pos('A',2),pos('A',2)])]){
    assert.equal(calc(m).total,null);
  }
});

test('accept six-decimal share drift and never convert a missing quote to zero or cost',()=>{
  assert.equal(calc(main([buy],[pos('A',2.0000004)])).status,'matched');
  const old='2026-12-04T16:00:00Z';
  for(const q of [{}, {previous_close:120,_fetchedAt:now},{...quote,_fetchedAt:old},
    {...quote,last_trade_at:null,updated_at:old},{...quote,last_trade_price:'0'},{...quote,symbol:'WRONG'},
    {last_trade_price:120},{...quote,last_trade_at:'2026-12-08T13:00:00Z'}]){
    assert.equal(calc(main(),{A:q}).total,null);
  }
});

test('incremental, retained and shortened histories show partial, including usable numeric results',()=>{
  for(const change of [{status:'incremental'},{status:'carried-forward'},{status:'partial'},
    {historicalCoverage:'retained-not-reconciled'},{coveredFrom:'2026-11-07'},{warning:'short'}]){
    const m=main();Object.assign(m.orderHistoryRefresh,change);
    const r=calc(m);assert.equal(r.status,'partial');assert.equal(r.total,40);assert.ok(r.reason);
  }
});

test('report only reconciled names when another open name lacks a mark',()=>{
  const r=calc(main([buy,sell,day('2026-11-10',leg('B','BUY',1,40))],[pos('B',1)]));
  assert.equal(r.status,'partial');assert.equal(r.total,175);assert.equal(r.rows.length,1);
  assert.match(r.reason,/Omitted 1 open stock.*prices/);assert.equal(r.omittedOpen,true);
});

test('requires this fetch, rejects carried holdings, and validates explicit trade times',()=>{
  assert.equal(calc({...main(),positionsCarried:true}).status,'unavailable');
  for(const q of [{...quote,_fetchedAt:null},{...quote,last_trade_at:'2026-12-07T12:00:00Z'},
    {...quote,last_trade_at:'2026-11-31T16:00:00Z'},{...quote,last_trade_at:'bad'}]){
    const r=calc(main(),{A:q});
    assert.equal(r.total,null);assert.equal(r.omittedOpen,true);
  }
});

test('uses the most recent independently timed regular or extended mark',()=>{
  const q={...quote,last_extended_hours_trade_price:'150',last_extended_hours_trade_at:'2026-12-07T14:01:00Z'};
  assert.equal(calc(main(),{A:q}).total,40);
  const newer={...q,last_extended_hours_trade_at:'2026-12-07T16:01:00Z'};
  assert.equal(calc(main(),{A:newer}).total,100);
});

function at(time,prices){
  const m=main();m.asOf=m.orderHistoryRefresh.attemptedAt=time;
  return calculate(m,{A:{_fetchedAt:time,...prices}},time);
}
test('untimed same-fetch marks are partial, preferring regular during regular hours',()=>{
  const prices={last_trade_price:120,last_extended_hours_trade_price:150};
  const regular=at(now,prices);
  assert.equal(regular.status,'partial');assert.equal(regular.total,40);
  assert.match(regular.reason,/times/);
  const after=at('2026-12-07T22:30Z',prices);
  assert.equal(after.status,'partial');assert.equal(after.total,100);
});

test('freshly fetched last-session marks survive closed hours with a visible timing caveat',()=>{
  const prices={last_trade_price:120,last_trade_at:'2026-12-04T20:59Z'};
  for(const t of ['2026-12-05T18:00Z','2026-12-07T12:00Z']){
    const r=at(t,prices);
    assert.equal(r.status,'partial');assert.equal(r.total,40);assert.match(r.reason,/prior-session/);
  }
  assert.equal(at(now,prices).status,'unavailable');
  assert.equal(at('2026-12-05T18:00Z',{...prices,last_trade_at:'2026-12-03T21:00Z'}).status,'unavailable');
  // Black Friday closes at 13:00 Eastern.
  assert.equal(at('2026-11-28T18:00Z',{...prices,last_trade_at:'2026-11-27T18:00Z'}).total,40);
});
