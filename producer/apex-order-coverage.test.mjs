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
function inputs(all=[],pending=[],recent=[]){
  return {now,account,all:{request:{account_number:account},payload:{data:{orders:all}}},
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

test('reject filtered all-history requests, errors, unresolved pages and account mismatches',()=>{
  for(const change of [
    x=>x.all.request.state='filled',x=>x.all.request.created_at_gte='2026-11-23',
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
