// Private, read-only reconciliation. A creation-window query cannot prove
// absence of an older GTC fill or an execution on a subsequently cancelled leg.
// So each pick brings its own complete order history: one read of that ticker with no other
// filter (owner, Dec 30 2026). The whole-account history it replaces had grown past what a
// scheduled session can save, which stopped every check from Dec 16. The open and filled
// lists are checked against those histories for the picked tickers only.
import {isDeepStrictEqual} from 'node:util';

export const ALL_ORDERS='main-all-orders.json';
const OPEN='main-open-orders.json', FILLED='main-orders-incremental.json';
// The states Robinhood lists for get_equity_orders. An order with a cancel request pending
// can still fill, so its open balance stays committed. 'inactive' and 'locate_completed' are
// listed without saying whether they can still fill, so they stop the check by name.
const active=new Set(['new','queued','confirmed','unconfirmed','partially_filled','pending_cancelled']);
const closed=new Set(['filled','cancelled','canceled','rejected','failed','expired','voided','partially_filled_rest_cancelled','locate_failed']);
const unclear=new Set(['inactive','locate_completed']);
// One short, fixed reason per file. Never an order, symbol, price or share count.
export const ORDER_GAPS=Object.freeze({request:'request or page envelope',details:'order details',state:'an unlisted order state',
  inactive:'an inactive order',locate_completed:'a short sale being located',quantity:'share counts do not add up',
  fills:'fills or their times do not add up',unbounded:'an open buy without a limit',linked:'a linked order is missing',
  mismatch:'the order lists disagree'});
const validId=s=>typeof s==='string'&&s.length>0&&s===s.trim();
const requireThat=(ok,gap='details')=>{if(!ok)throw Object.assign(Error('Incomplete order evidence'),{gap});};
const day=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&
  new Date(s).toISOString().slice(0,10)===s;
const instant=s=>typeof s==='string'&&day(s.slice(0,10))&&/T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
const accountMatches=(r,number)=>[r?.account_number,r?.accountNumber].every(n=>n==null||String(n)===number);

// Use exact decimals to compare fractional executions and outstanding shares.
function amount(v){
  requireThat(['string','number'].includes(typeof v)&&/^\d{1,18}(?:\.\d{1,18})?$/.test(String(v)),'quantity');
  const [whole,fraction='']=String(v).split('.');
  return BigInt(whole+fraction.padEnd(18,'0'));
}
// Accept only the completed, canonical envelopes from broker-pages.mjs.
// Any unresolved continuation, filtering or error metadata fails closed.
function rows(payload,account){
  const data=payload?.data;
  requireThat(data&&Object.keys(payload).length===1&&Object.keys(data).every(k=>['orders','account_number'].includes(k))&&
    accountMatches(data,account)&&Array.isArray(data.orders),'request');
  return data.orders;
}

function validate(o,account,now){
  requireThat(validId(o?.id)&&typeof o.symbol==='string'&&/^[A-Z][A-Z0-9.-]{0,9}$/.test(o.symbol)&&
    accountMatches(o,account)&&['buy','sell'].includes(o.side));
  requireThat(active.has(o.state)||closed.has(o.state),unclear.has(o.state)?o.state:'state');
  const qty=amount(o.quantity),done=amount(o.cumulative_quantity),remaining=qty-done;
  const created=instant(o.created_at);
  requireThat(qty>0n&&remaining>=0n,'quantity');
  requireThat(created<=now&&Array.isArray(o.executions),'fills');
  for(const t of [o.last_transaction_at,o.updated_at])if(t!=null)
    requireThat(created<=instant(t)&&instant(t)<=now,'fills');
  const seen=new Set();
  let total=0n;
  for(const e of o.executions){
    const q=amount(e?.quantity),time=instant(e.timestamp);
    requireThat(q>0n&&accountMatches(e,account)&&created<=time&&time<=now&&
      (e.order_id==null||e.order_id===o.id)&&(e.side==null||e.side===o.side)&&(e.symbol==null||e.symbol===o.symbol),'fills');
    if(e.id!=null){requireThat(validId(e.id)&&!seen.has(e.id),'fills');seen.add(e.id);}
    total+=q;
  }
  requireThat(total===done,'fills');
  for(const v of [o.filled_quantity,o.executed_quantity])if(v!=null)requireThat(amount(v)===done,'quantity');
  for(const v of [o.remaining_quantity,o.remaining_qty,o.unfilled_quantity,o.leaves_quantity])if(v!=null)
    requireThat(amount(v)===remaining||(!active.has(o.state)&&amount(v)===0n),'quantity');
  if(active.has(o.state)){
    requireThat(remaining>0n&&(o.state==='pending_cancelled'||(o.state==='partially_filled')===(done>0n)),'quantity');
    // A stop is a trigger, never an upper bound on an open market buy.
    if(o.side==='buy')requireThat(o.type==='limit'&&amount(o.price)>0n&&o.dollar_based_amount?.amount==null,'unbounded');
  }else if(o.state==='filled')requireThat(remaining===0n,'quantity');
  else if(o.state==='partially_filled_rest_cancelled')requireThat(remaining>0n&&done>0n,'quantity');
  // A voided order is closed. Whatever it reports as filled still counts as a fill.
  else if(o.state!=='voided')requireThat(remaining>0n&&(!['rejected','failed','locate_failed'].includes(o.state)||done===0n),'quantity');
}

// No implied OCO netting. Each referenced leg needs its own independently
// observed order, and every live leg must also be in the open-order response.
function verifyLegs(o,index){
  const refs=[];
  for(const holder of [o,o.advanced_order]){
    if(holder==null)continue;
    requireThat(typeof holder==='object'&&!Array.isArray(holder),'linked');
    for(const key of ['legs','leg_ids','child_orders','child_order_ids','linked_orders','linked_order_ids',
      'order_legs','advanced_order_legs','oco_legs','related_orders',...(holder===o?[]:['orders','order_ids'])]){
      if(holder[key]==null)continue;
      requireThat(Array.isArray(holder[key]),'linked');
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
    requireThat(leg,'linked');
    distinct.add(id);
    if(typeof ref==='object'){
      for(const k of ['side','symbol','state','account_number','quantity','cumulative_quantity','remaining_quantity',
        'price','stop_price','executions'])if(ref[k]!=null)requireThat(isDeepStrictEqual(ref[k],leg[k]),'linked');
    }
  }
  if(advanced||refs.length)requireThat([...distinct].some(id=>id!==o.id),'linked');
  for(const expected of [o.leg_count,o.advanced_order?.leg_count])
    if(expected!=null)requireThat(Number.isSafeInteger(expected)&&expected===distinct.size,'linked');
}

// Failure returns file names and one fixed reason each. No broker identifiers leave this
// module except in the transient order arrays consumed by the private rule engine.
export function reconcileOrders({books,symbols,open,filled,account,now}){
  const missing=new Set(), gaps={};
  const picks=Array.isArray(symbols)?[...new Set(symbols)]:[];
  const stop=(name,gap)=>{missing.add(name);gaps[name]??=Object.hasOwn(ORDER_GAPS,gap)?gap:'details';};
  function index(raw,name,symbol){
    const result=new Map();
    try{
      if(name===ALL_ORDERS){
        requireThat(typeof account==='string'&&/^\d+0741$/.test(account)&&typeof symbol==='string'&&
          Object.keys(raw).length===2&&isDeepStrictEqual(raw.request,{account_number:account,symbol})&&raw.payload,'request');
      }
      if(name===FILLED)requireThat(Object.keys(raw).length===3&&raw.mode==='incremental'&&day(raw.createdAtGte)&&
        raw.createdAtGte<=new Date(now).toISOString().slice(0,10)&&raw.payload,'request');
      for(const o of rows(name===OPEN?raw:raw.payload,account)){
        validate(o,account,now);
        if(name===ALL_ORDERS)requireThat(o.symbol===symbol,'mismatch');
        if(name===OPEN)requireThat(active.has(o.state),'mismatch');
        if(name===FILLED)requireThat(o.state==='filled'&&o.created_at.slice(0,10)>=raw.createdAtGte,'mismatch');
        requireThat(!result.has(o.id)||isDeepStrictEqual(o,result.get(o.id)),'mismatch');
        result.set(o.id,o);
      }
      return result;
    }catch(e){stop(name,e.gap??'request');return null;}
  }
  // One history per pick. Any pick without a usable one leaves no book at all.
  let book=picks.length?new Map():null;
  for(const s of picks){
    const part=index(books?.[s],ALL_ORDERS,s);
    if(!part){book=null;continue;}
    if(book)for(const [id,o] of part){
      if(book.has(id))stop(ALL_ORDERS,'mismatch');
      book.set(id,o);
    }
  }
  if(!picks.length)stop(ALL_ORDERS,'request');
  const pending=index(open,OPEN),recent=index(filled,FILLED);
  function compare(subset,name,expected){
    if(!subset||!book)return;
    for(const [id,o] of subset){
      if(!picks.includes(o.symbol))continue;
      if(!book.has(id))stop(ALL_ORDERS,'mismatch');
      else if(!isDeepStrictEqual(o,book.get(id))){stop(name,'mismatch');stop(ALL_ORDERS,'mismatch');}
    }
    for(const o of book.values())if(expected(o)&&!subset.has(o.id))stop(name,'mismatch');
  }
  compare(pending,OPEN,o=>active.has(o.state));
  compare(recent,FILLED,o=>o.state==='filled'&&o.created_at.slice(0,10)>=filled.createdAtGte);
  if(book)try{for(const o of book.values())verifyLegs(o,book);}catch(e){stop(ALL_ORDERS,e.gap??'linked');}
  if(missing.size)return {missing:[...missing],gaps,pending:null,done:null};
  return {missing:[],gaps:{},pending:[...pending.values()],done:[...book.values()].filter(o=>o.executions.length)};
}
