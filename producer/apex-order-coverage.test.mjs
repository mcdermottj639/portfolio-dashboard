// Synthetic broker records only. No live reading, publication or delivery.
import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileOrders,ALL_ORDERS} from './apex-order-coverage.mjs';
import {pendingBuys} from './apex-evidence.mjs';

const now=Date.parse('2026-12-07T16:00:00Z'),account='900000741';
const open='main-open-orders.json',filled='main-orders-incremental.json';
const at='2026-12-07T15:46:00Z';
const row=(id,extra={})=>({id,side:'buy',symbol:'Z',type:'limit',price:'18.00',state:'confirmed',
  created_at:'2026-09-18T19:00:00Z',quantity:'10',cumulative_quantity:'0',executions:[],...extra});
const fill=(id,extra={})=>row(id,{state:'filled',cumulative_quantity:'10',
  executions:[{quantity:'10',timestamp:at}],...extra});
// One pick, Z. `all` is that pick's own history, kept under the old name for the cases below.
function inputs(all=[],pending=[],recent=[]){
  const book={request:{account_number:account,symbol:'Z'},payload:{data:{orders:all}}};
  return {now,account,symbols:['Z'],books:{Z:book},all:book,
    open:{data:{orders:pending}},filled:{mode:'incremental',createdAtGte:'2026-11-23',payload:{data:{orders:recent}}}};
}
function invalid(input,expected){
  const result=reconcileOrders(input);
  assert.ok(result.missing.includes(expected));
  assert.equal(result.pending,null);
  assert.equal(result.done,null);
}

test('full read is independent of both filtered order feeds',()=>{
  const old=fill('old'),latest=fill('new',{created_at:'2026-12-04T15:46:00Z'});
  const verified=reconcileOrders(inputs([old,latest],[],[latest]));
  assert.deepEqual(verified.missing,[]);
  assert.deepEqual(verified.done,[old,latest]);
  invalid(inputs([old,latest]),filled);
  invalid(inputs([],[],[latest]),ALL_ORDERS);
  invalid(inputs([old],[],[old]),filled);
  invalid(inputs([row('open')]),open);
  invalid(inputs([],[row('open')]),ALL_ORDERS);
  invalid(inputs([row('open')],[row('open',{price:'200'})]),open);
  invalid(inputs([row('open')],[row('open',{price:'200'})]),ALL_ORDERS);
});

test('each pick needs its own history, and other tickers are checked by the open list alone',()=>{
  // An open order in a ticker that is not a pick needs no history, and still counts as committed.
  const other=row('other',{symbol:'Q'});
  const fine=reconcileOrders(inputs([],[other]));
  assert.deepEqual(fine.missing,[]);
  assert.deepEqual(fine.pending,[other]);
  // A filled order in another ticker is not looked for in a pick's history either.
  assert.deepEqual(reconcileOrders(inputs([],[],[fill('q',{symbol:'Q',created_at:'2026-12-04T15:46:00Z'})])).missing,[]);
  // Two picks, one history: no check. A history holding another ticker, or asked for another one, is refused.
  const two=inputs();two.symbols=['Z','Y'];
  invalid(two,ALL_ORDERS);
  two.books.Y={request:{account_number:account,symbol:'Y'},payload:{data:{orders:[fill('y',{symbol:'Y'})]}}};
  const both=reconcileOrders(two);
  assert.deepEqual(both.missing,[]);
  assert.deepEqual(both.done.map(o=>o.id),['y']);
  invalid(inputs([fill('stray',{symbol:'Q'})]),ALL_ORDERS);
  const wrong=inputs();wrong.books.Z.request.symbol='Q';
  invalid(wrong,ALL_ORDERS);
  const none=inputs();none.symbols=[];
  invalid(none,ALL_ORDERS);
});

test('reject filtered all-history requests, errors, unresolved pages and account mismatches',()=>{
  for(const change of [
    x=>x.all.request.state='filled',x=>x.all.request.created_at_gte='2026-11-23',x=>delete x.all.request.symbol,
    x=>x.all.request.account_number='900010741',x=>x.all.payload.data.next_cursor='more',
    x=>x.all.payload.data.account_number='900010741',x=>x.all.payload.error=true,
    x=>x.all.payload.data.orders.push(fill('mismatch',{account_number:'900010741'})),
    x=>x.all.payload.data.orders.push(fill('bad'),fill('bad',{symbol:'X'}))
  ]){
    const x=inputs();
    change(x);
    invalid(x,ALL_ORDERS);
  }
});

test('partial executions on open and cancelled GTCs remain visible, only open balances are committed',()=>{
  const partial=row('partial',{state:'partially_filled',cumulative_quantity:'0.30',remaining_quantity:'9.70',
    executions:[{quantity:'0.1',timestamp:at},{quantity:'0.2',timestamp:at}]});
  const cancelled={...partial,id:'cancelled',state:'cancelled',remaining_quantity:'0'};
  const result=reconcileOrders(inputs([partial,cancelled],[partial]));
  assert.deepEqual(result.done,[partial,cancelled]);
  assert.deepEqual(result.pending,[partial]);
  assert.ok(Math.abs(pendingBuys(result.pending)-174.6)<1e-9);
});

test('every closed state Robinhood lists is read, and a pending cancel stays an open commitment',()=>{
  const some={cumulative_quantity:'4',executions:[{quantity:'4',timestamp:at}]};
  const closed=[row('v',{state:'voided'}),row('vf',{state:'voided',...some}),row('l',{state:'locate_failed'}),
    row('p',{state:'partially_filled_rest_cancelled',...some})];
  const read=reconcileOrders(inputs(closed));
  assert.deepEqual(read.missing,[]);
  assert.deepEqual(read.pending,[]);
  assert.deepEqual(read.done.map(o=>o.id),['vf','p']); // their fills still count against a new buy
  for(const o of [row('c',{state:'pending_cancelled'}),row('c',{state:'pending_cancelled',...some})]){
    const result=reconcileOrders(inputs([o],[o]));
    assert.deepEqual(result.pending,[o]);
    assert.equal(pendingBuys(result.pending),(10-Number(o.cumulative_quantity))*18);
  }
  for(const o of [row('x',{state:'partially_filled_rest_cancelled'}),row('x',{state:'locate_failed',...some})])
    invalid(inputs([o]),ALL_ORDERS);
});

test('a stopped check names one fixed reason per file and nothing from the broker',()=>{
  const why=(all,pending=[],recent=[])=>reconcileOrders(inputs(all,pending,recent)).gaps;
  assert.deepEqual(why([fill('ok',{created_at:'2026-09-18T19:00:00Z'})]),{});
  assert.equal(why([row('a',{state:'inactive'})])[ALL_ORDERS],'inactive');
  assert.equal(why([row('a',{state:'brand_new_state'})])[ALL_ORDERS],'state');
  assert.equal(why([fill('a',{executions:[]})])[ALL_ORDERS],'fills');
  assert.equal(why([row('a',{state:'cancelled',quantity:null})])[ALL_ORDERS],'quantity');
  assert.equal(why([row('a',{type:'market',price:null})])[ALL_ORDERS],'unbounded');
  assert.equal(why([row('a',{advanced_order_id:'g'})],[row('a',{advanced_order_id:'g'})])[ALL_ORDERS],'linked');
  assert.deepEqual(why([],[row('open')]),{[ALL_ORDERS]:'mismatch'});
  const text=JSON.stringify(why([row('private-id',{state:'secret_state',symbol:'ZZZZ',price:'18.00'})]));
  assert.doesNotMatch(text,/private-id|secret_state|ZZZZ|18/);
});

test('unknown state, incomplete or impossible executions and unbounded buys cannot clear coverage',()=>{
  for(const o of [
    row('a',{state:'unknown'}), row('a',{state:'partially_filled'}),
    row('a',{state:'cancelled',executions:null}),row('a',{state:'cancelled',cumulative_quantity:null}),
    row('a',{state:'cancelled',cumulative_quantity:'3',executions:[{quantity:'5',timestamp:at}]}),
    row('a',{state:'cancelled',remaining_quantity:'11'}),row('a',{remaining_quantity:'11'}),
    row('a',{remaining_quantity:'1'}),row('a',{type:'market',price:null,stop_price:'8'}),
    fill('a',{executions:[]}),fill('a',{executions:[{quantity:'10'}]}),fill('a',{quantity:'9.999999999'}),
    fill('a',{executions:[{quantity:'10',timestamp:at,order_id:'other'}]}),
    fill('a',{executions:[{quantity:'10',timestamp:'2026-02-30T10:00:00Z'}]}),
    fill('a',{executions:[{quantity:'10',timestamp:'2026-12-07T16:01:00Z'}]}),
    fill('a',{executions:[{id:'e',quantity:'5',timestamp:at},{id:'e',quantity:'5',timestamp:at}]})
  ])invalid(inputs([o],[o]),ALL_ORDERS);
});

test('advanced legs must resolve independently and match the open book',()=>{
  const left=row('left',{legs:[{order_id:'right',quantity:'10'}],advanced_order_id:'group'});
  const right=row('right',{side:'sell',linked_order_id:'left'});
  const valid=reconcileOrders(inputs([left,right],[left,right]));
  assert.deepEqual(valid.pending,[left,right]);
  assert.equal(pendingBuys(valid.pending),180);
  invalid(inputs([left],[left]),ALL_ORDERS);
  invalid(inputs([left,right],[left]),open);
  const mismatch={...right,quantity:'9'};
  invalid(inputs([left,mismatch],[left,mismatch]),ALL_ORDERS);
  const uncovered=row('a',{advanced_order_id:'incomplete'});
  invalid(inputs([uncovered],[uncovered]),ALL_ORDERS);
});
