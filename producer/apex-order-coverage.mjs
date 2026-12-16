// Private, read-only reconciliation. A creation-window query cannot prove
// absence of an older GTC fill or an execution on a subsequently cancelled leg.
import {isDeepStrictEqual} from 'node:util';

export const ALL_ORDERS='main-all-orders.json';
const OPEN='main-open-orders.json', FILLED='main-orders-incremental.json';
const active=new Set(['new','queued','confirmed','unconfirmed','partially_filled']);
const closed=new Set(['filled','cancelled','canceled','rejected','failed','expired']);
const validId=s=>typeof s==='string'&&s.length>0&&s===s.trim();
const requireThat=ok=>{if(!ok)throw Error('Incomplete order evidence');};
const day=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&
  new Date(s).toISOString().slice(0,10)===s;
const instant=s=>typeof s==='string'&&day(s.slice(0,10))&&/T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
const accountMatches=(r,number)=>[r?.account_number,r?.accountNumber].every(n=>n==null||String(n)===number);

// Use exact decimals to compare fractional executions and outstanding shares.
function amount(v){
  requireThat(['string','number'].includes(typeof v)&&/^\d{1,18}(?:\.\d{1,18})?$/.test(String(v)));
  const [whole,fraction='']=String(v).split('.');
  return BigInt(whole+fraction.padEnd(18,'0'));
}
// Accept only the completed, canonical envelopes from broker-pages.mjs.
// Any unresolved continuation, filtering or error metadata fails closed.
function rows(payload,account){
  const data=payload?.data;
  requireThat(data&&Object.keys(payload).length===1&&Object.keys(data).every(k=>['orders','account_number'].includes(k))&&
    accountMatches(data,account)&&Array.isArray(data.orders));
  return data.orders;
}

function validate(o,account,now){
  requireThat(validId(o?.id)&&typeof o.symbol==='string'&&/^[A-Z][A-Z0-9.-]{0,9}$/.test(o.symbol)&&
    accountMatches(o,account)&&['buy','sell'].includes(o.side)&&(active.has(o.state)||closed.has(o.state)));
  const qty=amount(o.quantity),done=amount(o.cumulative_quantity),remaining=qty-done;
  const created=instant(o.created_at);
  requireThat(created<=now&&qty>0n&&remaining>=0n&&Array.isArray(o.executions));
  for(const t of [o.last_transaction_at,o.updated_at])if(t!=null)
    requireThat(created<=instant(t)&&instant(t)<=now);
  const seen=new Set();
  let total=0n;
  for(const e of o.executions){
    const q=amount(e?.quantity),time=instant(e.timestamp);
    requireThat(q>0n&&accountMatches(e,account)&&created<=time&&time<=now&&
      (e.order_id==null||e.order_id===o.id)&&(e.side==null||e.side===o.side)&&(e.symbol==null||e.symbol===o.symbol));
    if(e.id!=null){requireThat(validId(e.id)&&!seen.has(e.id));seen.add(e.id);}
    total+=q;
  }
  requireThat(total===done);
  for(const v of [o.filled_quantity,o.executed_quantity])if(v!=null)requireThat(amount(v)===done);
  for(const v of [o.remaining_quantity,o.remaining_qty,o.unfilled_quantity,o.leaves_quantity])if(v!=null)
    requireThat(amount(v)===remaining||(!active.has(o.state)&&amount(v)===0n));
  if(active.has(o.state)){
    requireThat(remaining>0n&&(o.state==='partially_filled')===(done>0n));
    // A stop is a trigger, never an upper bound on an open market buy.
    if(o.side==='buy')requireThat(o.type==='limit'&&amount(o.price)>0n&&o.dollar_based_amount?.amount==null);
  }else if(o.state==='filled')requireThat(remaining===0n);
  else requireThat(remaining>0n&&(!['rejected','failed'].includes(o.state)||done===0n));
}

// No implied OCO netting. Each referenced leg needs its own independently
// observed order, and every live leg must also be in the open-order response.
function verifyLegs(o,index){
  const refs=[];
  for(const holder of [o,o.advanced_order]){
    if(holder==null)continue;
    requireThat(typeof holder==='object'&&!Array.isArray(holder));
    for(const key of ['legs','leg_ids','child_orders','child_order_ids','linked_orders','linked_order_ids',
      'order_legs','advanced_order_legs','oco_legs','related_orders',...(holder===o?[]:['orders','order_ids'])]){
      if(holder[key]==null)continue;
      requireThat(Array.isArray(holder[key]));
      refs.push(...holder[key]);
    }
    for(const key of ['parent_order_id','child_order_id','linked_order_id','oco_order_id','other_order_id',
      'take_profit_order_id','stop_loss_order_id'])
      if(holder[key]!=null)refs.push(holder[key]);
  }
  // An opaque group identifier or an unrecognized advanced-order marker
  // alone is not a list of its members. Never assume it has no live legs.
  const advanced=Object.entries(o).some(([key,value])=>
    /(?:^|_)(?:advanced|oco|oto|otoco|linked|bracket|parent|child|legs?)(?:_|$)/.test(key)&&
    (Array.isArray(value)?value.length:value));
  const distinct=new Set();
  for(const ref of refs){
    const id=typeof ref==='string'?ref:ref?.order_id??ref?.id,leg=index.get(id);
    requireThat(leg);
    distinct.add(id);
    if(typeof ref==='object'){
      for(const k of ['side','symbol','state','account_number','quantity','cumulative_quantity','remaining_quantity',
        'price','stop_price','executions'])if(ref[k]!=null)requireThat(isDeepStrictEqual(ref[k],leg[k]));
    }
  }
  if(advanced||refs.length)requireThat([...distinct].some(id=>id!==o.id));
  for(const expected of [o.leg_count,o.advanced_order?.leg_count])
    if(expected!=null)requireThat(Number.isSafeInteger(expected)&&expected===distinct.size);
}

// Failure returns file names only. No broker identifiers leave this module
// except in the transient order arrays consumed by the private rule engine.
export function reconcileOrders({all,open,filled,account,now}){
  const missing=new Set();
  function index(raw,name){
    const result=new Map();
    try{
      if(name===ALL_ORDERS){
        requireThat(typeof account==='string'&&/^\d+0741$/.test(account)&&
          Object.keys(raw).length===2&&Object.keys(raw.request).length===1&&raw.request.account_number===account&&raw.payload);
      }
      if(name===FILLED)requireThat(Object.keys(raw).length===3&&raw.mode==='incremental'&&day(raw.createdAtGte)&&
        raw.createdAtGte<=new Date(now).toISOString().slice(0,10)&&raw.payload);
      for(const o of rows(name===OPEN?raw:raw.payload,account)){
        validate(o,account,now);
        if(name===OPEN)requireThat(active.has(o.state));
        if(name===FILLED)requireThat(o.state==='filled'&&o.created_at.slice(0,10)>=raw.createdAtGte);
        requireThat(!result.has(o.id)||isDeepStrictEqual(o,result.get(o.id)));
        result.set(o.id,o);
      }
      return result;
    }catch{missing.add(name);return null;}
  }
  const book=index(all,ALL_ORDERS),pending=index(open,OPEN),recent=index(filled,FILLED);
  function compare(subset,name,expected){
    if(!subset||!book)return;
    for(const [id,o] of subset){
      if(!book.has(id))missing.add(ALL_ORDERS);
      else if(!isDeepStrictEqual(o,book.get(id))){missing.add(name);missing.add(ALL_ORDERS);}
    }
    for(const o of book.values())if(expected(o)&&!subset.has(o.id))missing.add(name);
  }
  compare(pending,OPEN,o=>active.has(o.state));
  compare(recent,FILLED,o=>o.state==='filled'&&o.created_at.slice(0,10)>=filled.createdAtGte);
  if(book)try{for(const o of book.values())verifyLegs(o,book);}catch{missing.add(ALL_ORDERS);}
  if(missing.size)return {missing:[...missing],pending:null,done:null};
  return {missing:[],pending:[...pending.values()],done:[...book.values()].filter(o=>o.executions.length)};
}
