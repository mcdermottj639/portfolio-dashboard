import test from 'node:test';
import assert from 'node:assert/strict';
import {prepare,unsent} from './apex-ready.mjs';
import R from '../ui/apex-review.js';
const at='2026-12-07T16:00:00Z',now=Date.parse(at);
const base=()=>{
  const row={sym:'Y',picked:true,tradable:true,trigger:100,limit:100,stop:90,tp1:120,orderType:'limit'};
  const scan={rulesVersion:'test',asOf:'2026-12-07T13:00:00Z',targets:{Y:20},themeMap:{Y:'health',X:'industrial'},top5:[row],heldLevels:[{sym:'X',stop:80,tp1:150}]};
  const a={...row,symbol:'Y',book:'Apex',version:'test',scan:scan.asOf,qty:20,ask:100,askAt:at,ordersAt:at,accountAt:at,checkedAt:at,
    ...Object.fromEntries(R.checks.map(k=>[k,true])),privateNote:'must be stripped'};
  const positions=[{symbol:'IREN',qty:50,px:100,average_cost:100},{symbol:'X',qty:10,px:100,average_cost:100}];
  const data={generatedAt:at,quotes:{Y:{last_trade_price:100,last_trade_at:at,_fetchedAt:at}},
    main:{asOf:at,equity:10000,cash:0,positions,positionsCarried:false,placedBuys:{asOf:at,bySym:{}},openOrders:{asOf:at,bySym:{}}}};
  return {scan,data,positions,proof:{schema:1,scan:scan.asOf,withdrawn:[],rows:[a]},open:{data:{orders:[]}},filled:{payload:{orders:[]}}};
};
test('verified whole book yields one private candidate with unchanged research and matching quantity',t=>{
  t.mock.method(Date,'now',()=>now);
  const x=base(),orig=JSON.stringify(x.scan),c=prepare(x,now);
  assert.equal(c.length,1);assert.equal(c[0].qty,20);assert.match(c[0].message,/20 shares/);assert.match(c[0].message,/2.00×/);
  assert.equal(JSON.stringify(x.scan),orig);assert.equal(x.data.main.apexChecks.Y.privateNote,undefined);
  const batch={generatedAt:at,candidates:[...c,...c]};
  assert.deepEqual(unsent(batch,[],now),c);
  for(const [ledger,clock] of [[[c[0].key],now],[null,now],[[],now+300000]])assert.deepEqual(unsent(batch,ledger,clock),[]);
});
test('a touch alone never passes, including incomplete, expired, conflicting and changed evidence',t=>{
  t.mock.method(Date,'now',()=>now);
  for(const mutate of [
    ...R.checks.map(k=>x=>delete x.proof.rows[0][k]),
    x=>delete x.proof.scan,x=>x.proof.scan='other',x=>delete x.proof.withdrawn,
    x=>x.proof.withdrawn=[null],x=>x.open.data.pagination={next_cursor:'more'},
    x=>x.open.account_number='wrong',x=>x.positions[0].account_number='wrong',
    x=>x.positions[0]={...x.positions[1]},x=>x.positions=[x.positions[0],{...x.positions[1],qty:20}],
    x=>x.scan.top5[0].stopBasis="Jack's open stop",
    x=>{x.data.quotes.Y={...x.data.quotes.Y,last_trade_price:110,last_trade_at:'2026-12-07T15:59:59Z',
      last_extended_hours_trade_price:100,last_extended_hours_trade_at:at};},
    x=>x.open=null,x=>x.filled=null,x=>x.open.next='page',x=>x.data.main.positionsCarried=true,
    x=>x.data.main.openOrders=null,x=>x.data.main.placedBuys=null,x=>x.proof.rows[0].qty=19,
    x=>x.proof.rows[0].ask=100.01,x=>x.proof.rows[0].ask=89,x=>x.proof.rows[0].book='other',
    x=>x.proof.rows[0].ordersAt='2026-12-07T15:55:00Z',x=>x.proof.rows[0].askAt='2026-12-07T16:00:10Z',
    x=>x.scan.top5[0].stop=89,x=>x.scan.top5[0].picked=false,x=>x.scan.asOf='2026-11-30T13:00:00Z',
    x=>x.data.quotes.Y.last_trade_price=102,x=>x.data.quotes.Y.last_trade_price=88,
    x=>x.open.data.orders.push({symbol:'Y',side:'buy',state:'partially_filled'}),
    x=>x.filled.payload.orders.push({symbol:'Y',side:'buy',updated_at:at}),
    x=>x.proof.rows.push({...x.proof.rows[0]}),x=>x.scan.targets.Y=5
  ]){
    const x=base();mutate(x);assert.deepEqual(prepare(x,now),[],String(mutate));assert.deepEqual(x.data.main.apexChecks,{});
  }
});
test('breakout requires ordered trigger evidence, and the approval ages out',t=>{
  t.mock.method(Date,'now',()=>now);
  const x=base(),a=x.proof.rows[0],r=x.scan.top5[0];
  a.orderType=r.orderType='stop_limit';a.trigger=r.trigger=99;
  assert.deepEqual(prepare(x,now),[]);
  a.triggerAt='2026-12-07T15:59:59Z';
  assert.equal(prepare(x,now).length,1);
  const v=R.review(r,x.scan.asOf,x.data,now);
  assert.equal(R.approval(x.scan,r,x.data,v,now+300000),null);
});
test('withdrawn setups stay blocked for that scan even on a later check',t=>{
  t.mock.method(Date,'now',()=>now);
  const x=base();x.proof.scan=x.scan.asOf;x.proof.withdrawn=['Y'];
  assert.deepEqual(prepare(x,now),[]);
  delete x.proof.withdrawn;
  assert.deepEqual(prepare(x,now),[]);
  assert.deepEqual(x.data.main.apexPaused.names,['Y']);
});

test('withdrawals survive a missing order file and the closing bell caps eligibility',t=>{
  t.mock.method(Date,'now',()=>now);
  const x=base();
  x.proof.withdrawn=['Y'];
  assert.deepEqual(prepare({...x,open:null},now),[]);
  assert.deepEqual(x.data.main.apexPaused.names,['Y']);
  const y=base(), late='2026-12-07T20:59:00Z';
  const atClose=JSON.parse(JSON.stringify(y).replaceAll(at,late));
  t.mock.method(Date,'now',()=>Date.parse(late));
  assert.equal(prepare(atClose,Date.parse(late))[0].until,'2026-12-07T21:00:00.000Z');
});

test('older GTC buys need affirmative pre-scan execution times',t=>{
  t.mock.method(Date,'now',()=>now);
  const old='2026-12-04T16:00:00Z';
  for(const [fields,n] of [[{},0],[{updated_at:old,last_transaction_at:at},0],
      [{last_transaction_at:old,executions:[{timestamp:at}]},0],
      [{executions:[{timestamp:old}]},1],[{last_transaction_at:old},1]]){
    const x=base();
    x.filled.payload.orders.push({symbol:'Y',side:'buy',created_at:old,...fields});
    assert.equal(prepare(x,now).length,n);
  }
});
