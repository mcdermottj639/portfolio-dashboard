// Price observations only. Never feed IEX data into research, account checks or orders.
// Alpaca Basic covers a single venue. Missing minutes can mean no eligible trades.
// https://docs.alpaca.markets/us/docs/about-market-data-api
// https://docs.alpaca.markets/us/reference/stockbars
import {manifestPath,watchList,setupIdentity} from '../apex-alert-source.mjs';
import {etDate,strictSession} from '../market.mjs';

const minute=60000;
const positive=x=>Number.isFinite(x)&&x>0;
const iso=t=>new Date(t).toISOString();
const requireValid=x=>{if(!x)throw Error('Price coverage unavailable');};
const roots=['https://raw.githubusercontent.com/mcdermottj639/portfolio-dashboard/main/',
  'https://mcdermottj639.github.io/portfolio-dashboard/'];

function windowAt(now){
  const session=strictSession(etDate(new Date(now)));
  requireValid(session!==undefined);
  // Poll on five-minute boundaries, once at close and once more for late bars.
  return session && now>=session.openAt+minute && now<session.closeAt+10*minute ? session : null;
}
export function isWindow(now=Date.now()){return !!windowAt(now);}

async function read(fetcher,url,headers={}){
  const response=await fetcher(String(url),{headers:{'Cache-Control':'no-cache',...headers},
    redirect:'error',signal:AbortSignal.timeout(10000)});
  requireValid(response.ok);
  return response;
}
async function publication(fetcher){
  const path=manifestPath+'?check='+crypto.randomUUID();
  const copies=await Promise.all(roots.map(async root=>{
    const bytes=await (await read(fetcher,root+path)).arrayBuffer();
    return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  }));
  requireValid(copies[0]===copies[1]);
  return copies[0];
}

// One batched request normally covers the entire session. Replay catches short
// touches, delayed bars and restarts. Never treat a partial page as the full feed.
async function barsFor(env,fetcher,rows,start,end){
  const headers={'APCA-API-KEY-ID':env.ALPACA_KEY,'APCA-API-SECRET-KEY':env.ALPACA_SECRET};
  requireValid(Object.values(headers).every(s=>typeof s==='string'&&/^\S+$/.test(s)));
  const data=new Map(rows.map(r=>[r.sym,[]]));
  const url=new URL('https://data.alpaca.markets/v2/stocks/bars');
  url.search=new URLSearchParams({symbols:[...data.keys()].join(','),feed:'iex',timeframe:'1Min',
    start:iso(start),end:iso(end-1),asof:'-',adjustment:'raw',currency:'USD',sort:'asc',limit:'10000'});
  const tokens=new Set();
  for(let page=0;page<4;page++){
    const body=await (await read(fetcher,url,headers)).json();
    requireValid(body?.bars && typeof body.bars==='object' && !Array.isArray(body.bars) && !body.error);
    for(const [sym,bars] of Object.entries(body.bars)){
      requireValid(data.has(sym) && Array.isArray(bars));
      for(const bar of bars)data.get(sym).push(bar);
      requireValid(data.get(sym).length<=390);
    }
    const token=body.next_page_token;
    if(token==null)return data;
    requireValid(typeof token==='string' && token.length>0 && !tokens.has(token));
    tokens.add(token);
    url.searchParams.set('page_token',token);
  }
  throw Error('Incomplete pagination');
}

async function deliveryKey(scan,r){
  // Same setup identity as producer/apex-ready.mjs for single-sender reconciliation.
  const bytes=new TextEncoder().encode(setupIdentity(scan,r));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}

function observe(r,bars,start,end){
  let expected=start,gap=false,hit=null;
  for(const b of bars){
    const t=Date.parse(b.t);
    requireValid(typeof b.t==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:00(?:\.0{1,9})?Z$/.test(b.t) &&
      t>=expected && t<end && iso(t).slice(0,19)===b.t.slice(0,19) &&
      [b.o,b.h,b.l,b.c,b.v,b.n].every(positive) && b.l<=Math.min(b.o,b.c) && Math.max(b.o,b.c)<=b.h);
    if(t!==expected)gap=true;
    expected=t+minute;
    // Use an actual observed print. This price-only monitor cannot see
    // private eligibility, open orders or subsequent withdrawals.
    if(!hit && b.l<=r.limit)hit={t,price:b.l};
  }
  gap ||= expected!==end;
  if(!hit)return {gap};
  return {gap,event:{symbol:r.sym,limit:r.limit,at:iso(hit.t),observed:hit.price,kind:'review'}};
}

// 'partial' records sparse coverage, including missing symbols. Actual observed
// touches can still be reported with their original minute. Callers must persist
// the key across runs and check sole-sender ownership before each notification.
export async function scanPrices(env,now=Date.now(),fetcher=fetch){
  try{
    const session=windowAt(now);
    if(!session)return {status:'closed',events:[]};
    const bytes=await publication(fetcher);
    const {scan,rows}=watchList(JSON.parse(bytes),now,session.day);
    const coverage={strategy:scan.rulesVersion,scan:scan.asOf,watched:rows.map(r=>r.sym)};
    if(!rows.length)return {...coverage,status:'empty',events:[]};
    // Exclude the scan's minute if it contains any pre-publication trades.
    const start=Math.max(session.openAt,Math.ceil(Date.parse(scan.asOf)/minute)*minute);
    const end=Math.min(session.closeAt,Math.floor(now/minute)*minute);
    if(start>=end)return {...coverage,status:'partial',events:[]};
    const bars=await barsFor(env,fetcher,rows,start,end);
    let partial=false;
    const events=[];
    let recent=null;
    for(const r of rows){
      const {gap,event}=observe(r,bars.get(r.sym),start,end);
      // First touch is retained for alert dedup. Only a recent completed
      // in-range close can separately request a fresh private review.
      const latest=bars.get(r.sym).at(-1);
      if(!r.due&&latest&&latest.c>r.stop&&latest.c<=r.limit&&now-Date.parse(latest.t)<300000)
        recent=Math.max(recent??0,Date.parse(latest.t));
      partial ||= gap;
      if(event)events.push({...event,key:await deliveryKey(scan,r)});
    }
    if(events.length)requireValid(await publication(fetcher)===bytes);
    if(env.REVIEW_MODE==='live'&&recent!==null)coverage.reviewAt=recent;
    return {...coverage,status:partial?'partial':'ok',events};
  }catch{
    // Errors may contain headers, query strings, tokens or private context.
    throw Error('Price coverage unavailable');
  }
}
