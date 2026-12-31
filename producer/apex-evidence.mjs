// Code-run broker evidence for Apex entry reviews (owner, December 10 2026:
// "Claude should supply the facts. Code should apply the rules.").
//
// The broker-connected run saves raw Robinhood tool results into ignored
// producer/raw/. This module reads those files and derives every check itself.
// Nothing here is typed by the reviewer: no timestamps, booleans or sizes.
// Missing, partial or unreadable evidence leaves a check false. It never
// passes by default. Nothing here contacts a broker or sends a message.
import {readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import A from '../ui/apex.js';
import {coveredTradeHistory} from './realizedpnl.mjs';
import Entry from '../ui/apex-entry.js';
import {readBrokerEvidence,readPositionEvidence,pickOrdersFile} from './broker-pages.mjs';
import {ALL_ORDERS,ORDER_GAPS,reconcileOrders} from './apex-order-coverage.mjs';

// A file is saved after its tool result arrives. Read time is taken as the
// oldest save time of the group, less this allowance. It is a measured clock,
// never a reviewer's estimate, and it can only make evidence look older.
export const WRITE_ALLOWANCE_MS=30000;
export const FILES=Object.freeze({
  portfolio:'portfolio.json',positions:'positions.json',
  open:'main-open-orders.json',filled:'main-orders-incremental.json',
  tradability:'apex-tradability.json',earnings:'apex-earnings.json',
  mainTrades:'main-trades.json',agenticTrades:'agentic-trades.json'});

// Why a saved file cannot be used. Fixed words only, so they can be printed and shown in the app.
export const FILE_GAPS=Object.freeze({...ORDER_GAPS,absent:'not saved',pages:'unreadable or a page is missing',
  old:'older than five minutes or outside market hours',account:'the account could not be confirmed',
  names:'does not cover every pick',value:'no usable buying power',ask:'no ask from the last five minutes',
  history:'the three-month history is incomplete',withdrawal:'not a valid withdrawal'});

const KNOWN=new Set([...Object.values(FILES),ALL_ORDERS,'quotes.json','apex-checks.json']);
export const gapLines=gaps=>Object.entries(gaps??{}).filter(([f,g])=>KNOWN.has(f)&&Object.hasOwn(FILE_GAPS,g))
  .map(([f,g])=>f+' ('+FILE_GAPS[g]+')');

const validSymbol=s=>typeof s==='string' && /^[A-Z][A-Z0-9.-]{0,9}$/.test(s);
const partial=x=>!!x && !!(x.next || x.next_cursor || x.next_page_token || x.has_more || x.truncated);
// Saved results arrive bare, in an MCP envelope, or as {request, payload}.
// Walk to the first object that satisfies `has`. An error anywhere is no evidence.
function unwrap(x,has){
  for(let i=0;i<8 && x && typeof x==='object';i++){
    if(Array.isArray(x)){
      if(!(x.length && x.every(c=>c?.type==='text' && typeof c.text==='string')))return null;
      x={content:x};
    }
    if(x.isError||x.error||partial(x)||partial(x.pagination)||partial(x.page_info))return null;
    if(has(x))return x;
    let text;
    if(typeof x.content?.[0]?.text==='string'){try{text=JSON.parse(x.content[0].text);}catch{return null;}}
    x=x.payload??x.structuredContent??x.data??x.result??text;
  }
  return null;
}
const money=v=>(typeof v==='number'||(typeof v==='string' && /^-?\d+(?:\.\d+)?$/.test(v))) && Number.isFinite(+v)?+v:null;

// One row per selected name. true only when Robinhood says this account can
// trade it in the regular session and reports no halt.
function tradable(r){
  if(r?.tradeable!==true||r.state!=='active')return false;
  const types=r.account_type_tradabilities;
  if(!Array.isArray(types)||!types.some(t=>t?.account_type==='individual' && t.account_type_tradability==='tradable'))return false;
  return !Object.keys(r).some(k=>/halt/i.test(k) && r[k]!=null && r[k]!==false &&
    !(Array.isArray(r[k]) && !r[k].length) && r[k]!=='');
}

export function collect(dir,symbols,now=Date.now(),io={}){
  const read=io.read??(f=>JSON.parse(readFileSync(join(dir,f),'utf8')));
  const mtime=io.mtime??(f=>statSync(join(dir,f)).mtimeMs);
  const missing=[], gaps={};
  const saved=name=>{try{return Number.isFinite(mtime(name));}catch{return false;}};
  const sessionOrders=io.codeOnly&&symbols.length>0&&Entry.sameOpenSession(now,now);
  // One short order history per pick. Reports keep the one fixed name for all of them.
  const books=sessionOrders?Object.fromEntries(symbols.map(s=>['all:'+s,pickOrdersFile(s)])):{};
  const sources={...FILES,...books};
  const label=name=>Object.values(books).includes(name)?ALL_ORDERS:name;
  const mark=(name,gap)=>{name=label(name);if(!missing.includes(name))missing.push(name);gaps[name]??=gap;};
  const file=key=>{
    const name=sources[key];
    try{
      if(io.codeOnly&&key==='positions')return readPositionEvidence(dir,name,now);
      if(io.codeOnly&&(['open','filled','mainTrades','agenticTrades'].includes(key)||Object.hasOwn(books,key))){
        const result=readBrokerEvidence(dir,name,now,['open','filled'].includes(key)||Object.hasOwn(books,key));
        if(!Number.isFinite(result.at)||!result.json){mark(name,saved(name)?'pages':'absent');return null;}
        return result;
      }
      const at=mtime(name);
      return {json:read(name),at};
    }catch{mark(name,saved(name)?'pages':'absent');return null;}
  };
  const f=Object.fromEntries(Object.keys(sources).map(k=>[k,file(k)]));
  const readAt=(...group)=>{
    const ts=group.map(x=>x?.at);
    return ts.every(t=>Number.isFinite(t) && t<=now+2000)?Math.min(now,Math.min(...ts)-WRITE_ALLOWANCE_MS):NaN;
  };
  const fresh=t=>Number.isFinite(t) && now-t<300000 && Entry.sameOpenSession(t,now);
  if(io.codeOnly){
    for(const k of ['portfolio','positions','open','filled','tradability',...Object.keys(books)]){
      if(!fresh(readAt(f[k]))) {mark(sources[k],'old');f[k]=null;}
    }
    // A carried display quote cannot establish that the required broker read
    // covered the entire selection. Check the raw batch and the normalized trade.
    let batch;
    try{
      const raw=read('quotes.json');
      batch=Array.isArray(raw)&&!raw.some(x=>x?.type==='text')?raw:unwrap(raw,x=>Array.isArray(x.results))?.results;
    }catch{}
    for(const s of symbols){
      const q=io.data?.quotes?.[s];
      // A pick that is in the reply with a price but whose last trade is past the window is a
      // timing gap ('old'), not a missing pick ('names'). Either way the check does not pass.
      const priced=batch?.filter(item=>{
        const raw=item?.quote??item;
        return (raw?.symbol||raw?.ticker)===s&&money(raw.last_trade_price)>0;
      })??[];
      const observed=priced.some(item=>{
        const raw=item?.quote??item;
        return fresh(instant(raw.venue_last_trade_time??raw.last_trade_at));
      });
      if(!observed||!q||q._fetchedAt!==io.data.generatedAt||!(money(q.last_trade_price)>0)||!fresh(instant(q.last_trade_at)))
        mark('quotes.json',!saved('quotes.json')?'absent':priced.length&&!observed?'old':'names');
    }
  }
  const ev={accountAt:readAt(f.portfolio,f.positions),ordersAt:readAt(f.open,f.filled),
    tradableAt:readAt(f.tradability),account:false,buyingPower:null,tradable:{},earnings:{},trades:false,missing,gaps};

  // Account identity. Robinhood echoes the account number only in the trade
  // history, so that echo must name the Apex account, and no position row may
  // name another. The build's own account mix-up guard has already passed.
  const named=(x,tail)=>typeof x?.account_number==='string' && /^\d+$/.test(x.account_number) && x.account_number.endsWith(tail);
  const at=new Date(now).toISOString();
  const mainHistory=coveredTradeHistory(f.mainTrades?.json,'0741',at);
  const agenticHistory=coveredTradeHistory(f.agenticTrades?.json,'3900',at);
  if (f.mainTrades && !mainHistory) mark(FILES.mainTrades,'history');
  if (f.agenticTrades && !agenticHistory) mark(FILES.agenticTrades,'history');
  if(sessionOrders){
    // Reconcile all three broker views before using a single order. The oldest
    // page across those views sets the order clock. Trade histories stay on
    // their independent wash-ledger window.
    const account=process.env.PF_ACCOUNT??mainHistory?.account_number??
      Object.keys(books).map(k=>f[k]?.json?.request?.account_number).find(Boolean);
    if(mainHistory&&mainHistory.account_number!==account)mark(FILES.mainTrades,'account');
    ev.orderCoverage=reconcileOrders({account,now,symbols,books:Object.fromEntries(symbols.map(s=>[s,f['all:'+s]?.json])),
      open:f.open?.json,filled:f.filled?.json});
    for(const name of ev.orderCoverage.missing)mark(name,ev.orderCoverage.gaps[name]);
    ev.ordersAt=ev.orderCoverage.missing.length?NaN:readAt(f.open,f.filled,...Object.keys(books).map(k=>f[k]));
  }
  const pos=unwrap(f.positions?.json,x=>Array.isArray(x.positions))?.positions;
  const validPositions=Array.isArray(pos) && pos.length>0 && pos.every(p=>p && (p.account_number==null||named(p,'0741')));
  ev.account=validPositions && !!mainHistory;
  if(io.codeOnly&&!validPositions)mark(FILES.positions,'account');

  // The broker's own spendable figure. Never derived from balances.
  const pf=unwrap(f.portfolio?.json,x=>x.buying_power!==undefined);
  const bp=money(pf?.buying_power?.buying_power??pf?.buying_power);
  ev.buyingPower=bp!==null && bp>=0?bp:null;

  if(io.codeOnly&&ev.buyingPower===null)mark(FILES.portfolio,'value');
  const tr=unwrap(f.tradability?.json,x=>Array.isArray(x.results))?.results;
  if(Array.isArray(tr))for(const s of symbols){
    const rows=tr.filter(r=>r?.symbol===s);
    if(rows.length===1){
      const r=rows[0];
      if(io.codeOnly&&(typeof r.tradeable!=='boolean'||!r.state||
         (r.tradeable&&r.state==='active'&&!Array.isArray(r.account_type_tradabilities))))continue;
      ev.tradable[s]=tradable(r);
    }
  }

  if(io.codeOnly&&symbols.some(s=>ev.tradable[s]===undefined))mark(FILES.tradability,'names');

  // The calendar does not echo what was asked. Only a saved request proves a
  // quiet result covers this name from today. A report inside the earnings
  // guard, or one with an unreadable date, fails the check.
  const e=f.earnings?.json, req=e?.request;
  const cal=unwrap(e?.payload,x=>Array.isArray(x.results))?.results;
  if(Array.isArray(cal) && Array.isArray(req?.symbols) && req.start_date==null && req.end_date==null &&
     req.filter==null && (io.codeOnly?req.days===14:Number.isInteger(req.days) && req.days>=7 && req.days<=31))
    for(const s of symbols)if(req.symbols.includes(s)){
      const due=cal.filter(r=>r?.symbol===s && r.eps?.actual==null);
      if(io.codeOnly&&(cal.some(r=>!validSymbol(r?.symbol))||due.some(r=>{
        const date=r.report?.date;
        return typeof date!=='string'||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date;
      })))continue;
      ev.earnings[s]=!cal.some(r=>!validSymbol(r?.symbol)) && !due.some(r=>
        !/^\d{4}-\d\d-\d\d$/.test(r.report?.date??'') || Entry.withinSessions(r.report.date,now,A.C.EARN_DAYS));
    }

  if(io.codeOnly&&symbols.some(s=>ev.earnings[s]===undefined))mark(FILES.earnings,'names');

  // Realized trades for both taxable accounts feed the existing wash ledger.
  // Without both complete files this run, that ledger cannot clear a name.
  ev.trades=!!mainHistory && !!agenticHistory;
  return ev;
}

// Private instrument map in the existing closed schema. Unknown names are omitted.
export function instruments(ev,manifest){
  const out={};
  if(!Number.isFinite(ev?.tradableAt))return out;
  for(const r of Array.isArray(manifest?.top5)?manifest.top5:[])
    if(validSymbol(r?.sym) && typeof ev.tradable[r.sym]==='boolean')
      out[r.sym]={source:'Robinhood',scan:manifest.asOf,tradable:ev.tradable[r.sym],
        tradableAt:new Date(ev.tradableAt).toISOString()};
  return out;
}

const instant=s=>typeof s==='string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
// Remaining cash committed by resting buy orders, any symbol. A market buy or
// an order without a usable price has no bound, so the result is unknown (null).
export function pendingBuys(open){
  let total=0;
  for(const o of open){
    if(o.side!=='buy')continue;
    const qty=money(o.quantity), done=money(o.cumulative_quantity)??0;
    const px=money(o.price)??money(o.stop_price), cash=money(o.dollar_based_amount?.amount);
    if(qty!==null && px!==null && px>0)total+=Math.max(0,qty-done)*px;
    else if(cash!==null && cash>0)total+=cash;
    else return null;
  }
  return total;
}

// Derive one review row per proposed buy. `sizes` is the model's own whole
// share proposal for the whole book, computed in this build from this run's
// positions. The row is complete or it carries the failing check.
export function rows({ev,scan,cfg,st,out,sizes,pending,conflict,data,paused,now}){
  const result=[], gaps={}, C=A.C;
  const buys=Object.entries(sizes).filter(([s,q])=>cfg.levels[s] && Number.isSafeInteger(q) && q>0);
  const cost=buys.reduce((t,[s,q])=>t+q*cfg.levels[s].limit,0);
  const resting=pendingBuys(pending);
  const iso=t=>Number.isFinite(t)?new Date(t).toISOString():null;
  // Protective exits come first. An open risk-guard sale or a book above the
  // cap blocks every new entry in this run.
  const exitsClear=!out.some(r=>r.kind==='risk'||(r.kind==='lev' && st.lev>C.LEV_CAP));
  const losses=data.agentic?.recentLosses;
  for(const [s,qty] of buys){
    const lv=cfg.levels[s], q=data.quotes?.[s];
    // Limit entries only. A breakout needs an ordered trigger sequence that a
    // single quote cannot prove, so code never approves one.
    if(lv.orderType!=='limit'||lv.trigger!==lv.limit)continue;
    const ask=money(q?.ask_price), askAt=instant(q?.venue_ask_time);
    if(ask===null||!(ask>0)||!Number.isFinite(askAt)||askAt>now||q.state!=='active'||q.has_traded===false)continue;
    const held=st.positions.find(p=>p.symbol===s);
    const after=(held?held.qty*held.px:0)+qty*lv.limit;
    // Checks that are false because evidence is absent, not because it failed.
    gaps[s]=['account','allOrders',
      ...(resting===null?['exposure','buyingPower']:ev.buyingPower===null?['buyingPower']:[]),
      ...(ev.earnings[s]===undefined?['earnings']:[]),
      ...(ev.trades!==true||!Array.isArray(losses)?['wash']:[]),
      ...(typeof ev.tradable[s]!=='boolean'?['tradable']:[])];
    result.push({book:'Apex',symbol:s,scan:scan.asOf,version:scan.rulesVersion,qty,
      orderType:lv.orderType,limit:lv.limit,trigger:lv.trigger,stop:lv.stop,tp1:lv.tp1,
      ask,askAt:iso(askAt),accountAt:iso(ev.accountAt),ordersAt:iso(ev.ordersAt),checkedAt:iso(now),
      account:ev.account===true && Number.isFinite(ev.accountAt),
      allOrders:Number.isFinite(ev.ordersAt),
      noConflict:conflict(s)===false,
      // Whole proposed book plus resting buys, against the cruise line the model adds to.
      exposure:resting!==null && st.equity>0 && (st.exposure+cost+resting)/st.equity<=C.LEV_NORMAL+1e-9 &&
        after/st.equity<=C.SINGLE_MAX_EQ+1e-9,
      buyingPower:resting!==null && ev.buyingPower!==null && ev.buyingPower>=cost+resting,
      earnings:ev.earnings[s]===true,
      wash:ev.trades===true && Array.isArray(losses) && !losses.some(l=>l?.sym===s),
      // Owner, December 10 2026: a frozen weekly pick passes unless withdrawn.
      thesis:!paused.has(s) && !(Array.isArray(scan.withdrawn) && scan.withdrawn.includes(s)),
      tradable:ev.tradable[s]===true,
      exits:exitsClear});
  }
  return {rows:result,gaps};
}
