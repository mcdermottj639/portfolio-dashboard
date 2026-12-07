const test=require('node:test');
const assert=require('node:assert/strict');
const {calculate:stocks}=require('../ui/apex-stock-results.js');
const {calculate}=require('../ui/apex-benchmark.js');
const now='2026-12-07T16:00:00Z', close='2026-12-04';
const bar=(d,c)=>({t:d+'T00:00:00Z',c});
const buy=(sym,shares,dollars)=>({sym,side:'BUY',shares,dollars});
const sell=(...args)=>({...buy(...args),side:'SELL'});
const day=(date,...trades)=>({date,source:'orders',spyAt:999,trades});
function fixture(generatedAt=now) {
  return {generatedAt,
    main:{asOf:generatedAt,positions:[{symbol:'A',qty:2}],
      orderHistoryRefresh:{status:'fetched',attemptedAt:generatedAt,coveredFrom:'2026-11-06'},
      decisions:{decisions:[day('2026-11-06',buy('A',2,200))]}},
    quotes:{A:{last_trade_price:177,last_trade_at:generatedAt,_fetchedAt:generatedAt}},
    hist:{day:{SPY:[{begins_at:'2026-11-06T00:00:00Z',session:'reg',close_price:'100.000000'},
      bar('2026-11-09',110),bar(close,120)],A:[bar(close,130)]}}};
}
const result=d=>stocks(d.main,d.quotes,d.generatedAt);
const calc=d=>calculate(d,result(d));
function unavailable(r) {
  assert.equal(r.status,'unavailable');
  for(const k of ['stock','spy','difference','cost']) assert.equal(r[k],null);
  assert.ok(r.reason);
}

test('actual fills and synchronized completed closes replace intraday marks without modifying either source',()=>{
  const d=fixture(), s=result(d);
  d.hist.day.SPY.push(bar('2026-12-07',999));
  d.hist.day.A.push(bar('2026-12-07',999));
  const original=structuredClone([d,s]);
  const r=calculate(d,s);
  assert.equal(s.total,154);
  assert.deepEqual({...r,reason:''},{status:'matched',asOf:close,stock:60,spy:40,difference:20,cost:200,reason:''});
  assert.match(r.reason,/recorded trade dates/);
  assert.deepEqual([d,s],original);
});

test('closed trades require only the two dated SPY closes, with no fallback to spyAt',()=>{
  const d=fixture();
  d.main.positions=[];
  d.main.decisions.decisions.unshift(day('2026-11-09',sell('A',2,375)));
  d.hist.day.SPY.pop();
  delete d.hist.day.A;
  const r=calc(d);
  assert.deepEqual([r.status,r.stock,r.spy,r.difference],['matched',175,20,155]);
  d.hist.day.SPY.pop();
  unavailable(calc(d));
});

test('proportional trims use pooled units for that symbol only, including exits and re-entry',()=>{
  const d=fixture();
  d.main.positions.push({symbol:'B',qty:1});
  d.quotes.B={...d.quotes.A};
  d.hist.day.B=[bar(close,88)];
  d.hist.day.SPY.push(bar('2026-11-10',150),bar('2026-11-11',140),bar('2026-11-12',100));
  d.main.decisions.decisions.unshift(
    day('2026-11-12',buy('A',2,180)),
    day('2026-11-11',sell('A',3,300)),
    day('2026-11-10',sell('A',1,125)),
    day('2026-11-09',buy('A',2,220),buy('B',1,110))
  );
  const r=calc(d);
  // A shadow units: +2, +2, sell 1 @150, sell 3 @140, +1.8 held @120.
  // B shadow: +1 held @120. Stock proceeds 425 + marks 260 + 88.
  assert.deepEqual([r.status,r.cost,r.stock,r.spy,r.difference],['matched',710,63,196,-133]);
});

test('a partial ledger stays partial and matches exactly its reported names, without silently shrinking that set',()=>{
  const d=fixture();
  d.main.decisions.decisions.push(day('2026-11-10',buy('B',1,10)));
  d.main.positions.push({symbol:'B',qty:1});
  const r=calc(d);
  assert.equal(r.status,'partial');assert.equal(r.cost,200);
  assert.match(r.reason,/Omitted/);
  d.quotes.B={...d.quotes.A};
  assert.equal(result(d).rows.length,2);
  unavailable(calc(d)); // no SPY on Nov 10 and no B ending close
  d.hist.day.SPY.push(bar('2026-11-10',105));
  unavailable(calc(d));
  d.hist.day.B=[bar(close,5)];
  d.main.orderHistoryRefresh.status='incremental';
  assert.equal(calc(d).status,'partial');assert.equal(calc(d).cost,210);
  assert.match(calc(d).reason,/Full fill history unverified/);
});

test('missing or invalid dates, prices, conflicts, placeholders and live bars never select a convenient nearby observation',()=>{
  for (const extra of [null,{live:true},{interpolated:true},{symbol:'B'},{session:'post'},
    {c:null},{c:true},{c:0},{c:'bad'},{c:Infinity},{t:'2026-12-03'},{t:'2026-12-04junk'}]) {
    for (const sym of ['A','SPY']) {
      const d=fixture(), bars=d.hist.day[sym];
      const last=bars.pop(); if(extra) bars.push({...last,...extra});
      bars.push(bar('2026-12-03',88),bar('2026-12-07',88));
      unavailable(calc(d));
    }
  }
  const d=fixture();
  d.hist.day.SPY.push(bar('2026-11-06',99));
  unavailable(calc(d));
  d.hist.day.SPY.pop();
  d.hist.day.SPY[0].interpolated=true;
  unavailable(calc(d));
});

test('only an unambiguous, same-fetch official close with an exact date can replace missing history',()=>{
  const d=fixture();
  delete d.hist.day.A;
  Object.assign(d.quotes.A,{previous_close_date:close,previous_close:'130.0000'});
  d.hist.day.SPY.pop();
  d.quotes.SPY={_fetchedAt:now,previous_close_date:close,previous_close:'120.0000'};
  assert.equal(calc(d).difference,20);
  for(const patch of [{previous_close_date:'2026-12-03'},{_fetchedAt:null},{stale:true},{previous_close:null},{symbol:'XYZ'}]) {
    const bad=structuredClone(d);
    Object.assign(bad.quotes.SPY,patch);
    unavailable(calc(bad));
  }
  d.hist.day.SPY.push(bar(close,122));
  unavailable(calc(d));
});

test('NYSE close cutoff handles holidays, half days, weekends, DST and the calendar boundary',()=>{
  for(const [time,expected] of [
    ['2026-11-26T22:00Z','2026-11-25'],['2026-11-27T17:59:59Z','2026-11-25'],
    ['2026-11-27T18:00Z','2026-11-27'],['2026-11-29T15:00Z','2026-11-27'],
    ['2026-12-07T15:59:59-05:00',close],['2026-12-07T21:00Z','2026-12-07'],
    ['2027-03-15T19:59Z','2027-03-12'],['2027-03-15T20:00Z','2027-03-15']
  ]) {
    const d=fixture(time);
    d.hist.day.A=[bar(expected,130)];d.hist.day.SPY.push(bar(expected,120));
    assert.equal(calc(d).asOf,expected,time);
  }
  for(const time of ['2029-01-02T16:00Z','2026-11-31T22:00Z','2026-12-07T16:00']) {
    const d=fixture();d.generatedAt=time;
    unavailable(calculate(d,result(fixture())));
  }
});

test('wait for all trades to have a completed session, even if a same-day bar is present',()=>{
  for (const date of ['2026-12-07','2026-12-05','2026-11-26']) {
    const d=fixture();
    d.main.decisions.decisions[0].date=date;
    d.hist.day.SPY.push(bar(date,100));
    unavailable(calc(d));
  }
});

test('legacy disposals, core and pre-window activity need no benchmark. Real breakeven remains zero',()=>{
  const d=fixture();
  d.main.decisions.decisions=[day('2026-11-04',buy('A',10,100)),
    day('2026-11-06',sell('A',3,50),buy('IREN',4,100)),
    day('2026-11-09',buy('A',2,220))];
  d.hist.day.SPY.shift();
  d.hist.day.SPY.at(-1).c=110;
  d.hist.day.A[0].c=110;
  const r=calc(d);
  assert.deepEqual([r.stock,r.spy,r.difference,r.cost],[0,0,0,220]);
});

test('accept stock-ledger rounding tolerance, keep fractional SPY units until final rounding',()=>{
  const d=fixture();
  d.main.positions[0].qty=1.66666655;
  d.main.decisions.decisions.push(day('2026-11-09',sell('A',0.333333,45.99)));
  d.hist.day.SPY[0].close_price='103.23';
  const r=calc(d);
  assert.equal(r.status,'matched');
  assert.equal(r.stock,62.66);
  assert.equal(r.spy,Math.round((200/103.23*(110*0.333333/2+120*(1-0.333333/2))-200)*100)/100);
});

test('reject invalid, changed, duplicate, missing and mismatched stock results',()=>{
  const d=fixture(), s=result(d);
  for (const r of [null,{...s,status:'unavailable'},{...s,cost:0},{...s,rows:[]},
    {...s,rows:[...s.rows,...s.rows]},{...s,rows:[{...s.rows[0],qty:0}]},
    {...s,rows:[{...s.rows[0],sym:'IREN'}]}]) unavailable(calculate(d,r));
  for (const patch of [{source:'owner'},{date:'invalid'},{trades:[]},
    {trades:[sell('A',1,10)]},{trades:[buy('A',2,201)]}]) {
    const bad=structuredClone(d);
    Object.assign(bad.main.decisions.decisions[0],patch);
    unavailable(calculate(bad,s));
  }
  d.main.decisions.decisions.push(...d.main.decisions.decisions);
  unavailable(calculate(d,s));
  unavailable(calculate(null,null));
});

test('late closes use one explicitly dated partial session for every price across the weekend',()=>{
  const d=fixture('2026-12-07T21:15Z');
  d.hist.day.SPY.push(bar('2026-12-07',900));
  const r=calc(d);
  assert.deepEqual([r.status,r.fallback,r.asOf,r.stock,r.spy],['partial',true,close,60,40]);
  assert.match(r.reason,/preceding session/);
  d.main.orderHistoryRefresh.status='incremental';
  assert.match(calc(d).reason,/Full fill history unverified/);
  d.hist.day.A.push(bar('2026-12-07',160));
  assert.equal(calc(d).asOf,'2026-12-07');
  assert.equal(calc(d).fallback,undefined);
});

test('no fallback across a trade, conflicting close, multiple sessions, or an incomplete prior pair',()=>{
  const d=fixture('2026-12-07T21:15Z');
  d.hist.day.SPY.push(bar('2026-12-07',125));
  d.main.decisions.decisions.push(day('2026-12-07',buy('B',1,10)));
  d.main.positions.push({symbol:'B',qty:1});
  d.quotes.B={...d.quotes.A};
  d.hist.day.B=[bar(close,10)];
  unavailable(calc(d));
  const conflict=fixture('2026-12-07T21:15Z');
  conflict.hist.day.SPY.push(bar('2026-12-07',124),bar('2026-12-07',125));
  unavailable(calc(conflict));
  unavailable(calc(fixture('2026-12-08T21:15Z')));
  const gap=fixture('2026-12-07T21:15Z');
  gap.hist.day.SPY.pop();
  unavailable(calc(gap));
});
