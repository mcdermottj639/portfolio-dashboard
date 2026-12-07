// Private price monitor. Only the existing refresh may validate the book or send.
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, writeFileSync} from 'node:fs';
import {dirname, isAbsolute, join, sep} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import Apex from '../ui/apex.js';
import Entry from '../ui/apex-entry.js';
import {etDate, strictSession} from './market.mjs';

const tick=300_000, iso=t=>new Date(t).toISOString(), positive=n=>Number.isFinite(n)&&n>0;
const symbol=s=>typeof s==='string' && /^[A-Z][A-Z0-9.-]{0,9}$/.test(s);
const check=ok=>{if(!ok)throw Error('Watch input or private state unavailable');};
function instant(v){
  check(typeof v==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v));
  const t=Date.parse(v);
  check(Number.isFinite(t) && iso(t).slice(0,19)===v.slice(0,19));
  return t;
}
function selected(scan,now){
  check(Apex.researchStatus(scan,now).ready && Date.parse(scan.asOf)<=now &&
    typeof scan.rulesVersion==='string' && scan.rulesVersion.trim() && Array.isArray(scan.top5));
  return Object.keys(scan.targets).filter(s=>s!=='IREN').map(s=>{
    const rows=scan.top5.filter(r=>r?.sym===s);
    check(symbol(s) && positive(scan.targets[s]) && rows.length===1);
    const r=rows[0];
    if(r.picked!==true || r.tradable!==true)return null;
    check(['limit','stop-limit','stop_limit'].includes(r.orderType) &&
      [r.stop,r.limit,r.tp1,r.trigger].every(positive) && r.stop<r.limit && r.trigger<=r.limit &&
      (r.tp1-r.limit)/(r.limit-r.stop)>=Apex.C.RR_MIN && (r.maxPx==null || positive(r.maxPx)&&r.limit<=r.maxPx));
    const start=r.firstRecommendedAt??scan.asOf;
    check(Date.parse(start)<=Date.parse(scan.asOf));
    const due=Entry.classify({asOf:start,now}).reviewDue;
    check(typeof due==='boolean');
    return {...r,due};
  }).filter(Boolean);
}

// Re-read the regular session on every pass. A repaired gap can reveal an earlier
// touch. Store bar bounds, never a made-up execution or exact intrabar timestamp.
function observe(r,row,begin,end,now,close){
  check(Array.isArray(row.bars));
  const q=row.last,t=instant(q.at);
  check(t>=begin && t<=end && t<close && positive(q.price));
  const breakout=r.orderType!=='limit';
  let through=begin,gap=false,trigger=null,touch=null,review=false;
  const inRange=p=>p>r.stop && p<=r.limit && (!breakout || p>=r.trigger);
  for(const b of row.bars){
    const a=instant(b.from), z=instant(b.to);
    check(a>=through && z>a && z-a<=tick && z<=end && positive(b.low) && positive(b.high) && b.low<=b.high);
    if(t>=a && t<z)check(q.price>=b.low && q.price<=b.high);
    if(a!==through)gap=true;
    through=z;
    review ||= b.low<=r.stop || b.high>=r.tp1;
    // Neither the order of high/low nor a trade between the extrema is known.
    if(!touch && (!breakout || trigger!==null) && [b.low,b.high].some(inRange))
      touch={from:b.from,to:b.to};
    if(breakout && trigger===null && b.high>=r.trigger)trigger=z;
  }
  review ||= q.price<=r.stop || q.price>=r.tp1;
  const inside=inRange(q.price) && (!breakout || trigger!==null && trigger<=t);
  if(inside && (!touch || t<instant(touch.from)))touch={at:q.at};
  gap ||= through===begin || end-through>tick || (end===close && through!==close);
  const fresh=now-t<tick;
  return {through:iso(through),gap,review,touch,inside,fresh,tradeAt:q.at};
}

const roots=['https://raw.githubusercontent.com/mcdermottj639/portfolio-dashboard/main/',
  'https://mcdermottj639.github.io/portfolio-dashboard/'];
async function published(){
  const [main,served]=await Promise.all(roots.map(async root=>{
    const res=await fetch(root+'data/apex-targets.json?check='+Date.now(),
      {redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15_000)});
    check(res.ok);
    return Buffer.from(await res.arrayBuffer());
  }));
  check(main.equals(served));
  return main.toString('utf8');
}
function command(exe,input,prefix){
  check(isAbsolute(exe));
  // No shell, no private payloads in argv, errors or inherited child output.
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>['PATH','HOME','LANG'].includes(k)||k.startsWith(prefix)));
  return JSON.parse(execFileSync(exe,[],{env,input:JSON.stringify(input),encoding:'utf8',
    stdio:['pipe','pipe','pipe'],timeout:25_000,killSignal:'SIGKILL',maxBuffer:4*1024*1024}));
}
function privateDir(path){
  check(isAbsolute(path));
  const dir=realpathSync(path), repo=realpathSync(dirname(fileURLToPath(import.meta.url))+'/..');
  const st=lstatSync(dir);
  check(dir!==repo && !dir.startsWith(repo+sep) && st.isDirectory() && !(st.mode&0o077) && st.uid===process.getuid());
  return dir;
}
function save(file,state){
  const tmp=file+'.'+randomUUID();
  writeFileSync(tmp,JSON.stringify(state),{flag:'wx',mode:0o600,flush:true});
  renameSync(tmp,file);
}
export function init(path){
  writeFileSync(join(privateDir(path),'watch.json'),JSON.stringify({schema:1,records:{},checks:[]}),
    {flag:'wx',mode:0o600,flush:true});
}

// One writer and one durable reservation before any wake. The private sender
// has its own independent delivery ledger. A wake never counts as an alert.
export async function poll({path,feed,wake=null,clock=Date.now,publication=published}){
  const dir=privateDir(path),file=join(dir,'watch.json'),lock=join(dir,'running');
  mkdirSync(lock,{mode:0o700});
  try{
    check(lstatSync(file).isFile() && !(lstatSync(file).mode&0o077));
    const state=JSON.parse(readFileSync(file,'utf8'));
    check(state.schema===1 && state.records?.constructor===Object && Array.isArray(state.checks));
    const start=clock(), session=strictSession(etDate(new Date(start)));
    check(session!==undefined);
    if(!session || start<session.openAt || start>=session.closeAt+2*tick)return 'closed';
    const log={at:iso(start),mode:wake?'wake':'shadow',status:'gap',rows:[]};
    state.checks.push(log);
    save(file,state);
    const bytes=await publication(),scan=JSON.parse(bytes),rows=selected(scan,start);
    if(!rows.length){log.status='empty';save(file,state);return log.status;}
    const begin=Math.max(session.openAt,Date.parse(scan.asOf)),end=Math.min(start,session.closeAt);
    check(begin<=end);
    const reply=await feed({schema:1,scan:scan.asOf,symbols:rows.map(r=>r.sym),from:iso(begin),to:iso(end)});
    const now=clock(), checked=instant(reply.checkedAt);
    check(now>=start && now-start<tick && checked>=start && checked<=now && reply.schema===1 &&
      reply.source==='Robinhood' && reply.currency==='USD' && reply.session==='regular' &&
      reply.scan===scan.asOf && Array.isArray(reply.withdrawn) && reply.withdrawn.every(symbol) &&
      Array.isArray(reply.suppress) && reply.suppress.every(symbol) && Array.isArray(reply.rows));
    const pending=[];
    for(const r of rows){
      const key=createHash('sha256').update(JSON.stringify([scan.asOf,scan.rulesVersion,r.sym,
        r.orderType,r.trigger,r.limit,r.stop,r.tp1])).digest('hex');
      const rec=state.records[key]??={scan:scan.asOf,symbol:r.sym,limit:r.limit,lastWake:0,review:false};
      check(Number.isFinite(rec.lastWake) && rec.lastWake<=now && typeof rec.review==='boolean');
      if(reply.withdrawn.includes(r.sym) || Object.values(state.records).some(x=>
        x.scan===scan.asOf && x.symbol===r.sym && x.review))rec.review=true;
      const event={key,status:'gap'};
      log.rows.push(event);
      const matches=reply.rows.filter(x=>x?.symbol===r.sym);
      if(matches.length!==1)continue;
      let obs;
      try{obs=observe(r,matches[0],begin,Math.min(checked,session.closeAt),now,session.closeAt);}
      catch{continue;}
      rec.review ||= obs.review;
      if(obs.touch && (!rec.firstTouch || instant(obs.touch.from??obs.touch.at)<instant(rec.firstTouch.from??rec.firstTouch.at)))
        rec.firstTouch=obs.touch;
      Object.assign(event,obs);
      event.status=rec.review||r.due?'review':obs.gap?'gap':!obs.fresh?'stale':
        now>=session.closeAt?'closed':!obs.inside?(obs.touch?'earlier-touch':'outside'):
        reply.suppress.includes(r.sym)?'suppressed':'in-range';
      // The normal hourly refresh continues. Bound expensive extra checks to
      // at most two per hour per setup. Hold an uncertain request across restarts.
      const held=state.checks.some(c=>c.wake==='uncertain' && c.rows.some(e=>e.request &&
        state.records[e.key].scan===scan.asOf && state.records[e.key].symbol===r.sym));
      const newSession=rec.lastWake<session.openAt;
      if(['outside','earlier-touch','suppressed'].includes(event.status))rec.rearm=true;
      const retry=Array.isArray(reply.recheck) && reply.recheck.includes(r.sym);
      if(event.status==='in-range' && !held && (newSession || rec.rearm || retry) &&
        now-rec.lastWake>=6*tick)pending.push({rec,event});
    }
    log.status=log.rows.some(x=>x.gap || ['gap','stale'].includes(x.status))?'partial':'observed';
    save(file,state);
    if(wake && pending.length){
      check(await publication()===bytes);
      const at=clock();
      check(at>=now && at-start<tick && at<session.closeAt);
      const current=pending.filter(({event})=>at-instant(event.tradeAt)<tick);
      if(current.length){
        const id=randomUUID();
        for(const {rec,event} of current){rec.lastWake=at;rec.rearm=false;event.request=id;}
        log.wake='uncertain';
        save(file,state);
        const ack=await wake({schema:1,id,scan:scan.asOf,symbols:current.map(x=>x.rec.symbol),
          expiresAt:iso(Math.min(session.closeAt,...current.map(x=>instant(x.event.tradeAt)+tick)))});
        check(ack?.id===id && ack.accepted===true);
        log.wake='accepted';
        save(file,state);
      }
    }
    return log.status;
  }finally{rmdirSync(lock);}
}

async function main(){
  const {APEX_WATCH_DIR:path,APEX_WATCH_FEED:feed,APEX_WATCH_REFRESH:refresh,APEX_WATCH_MODE:mode='shadow'}=process.env;
  const [action,...extra]=process.argv.slice(2);
  check(!extra.length && ['--init','--once','--loop'].includes(action));
  if(action==='--init')return init(path);
  check(['shadow','wake'].includes(mode) && isAbsolute(feed) && (mode==='shadow'||isAbsolute(refresh)));
  do{
    try{
      const status=await poll({path,feed:x=>command(feed,x,'APEX_WATCH_FEED_'),wake:mode==='wake'?x=>command(refresh,x,'APEX_WATCH_REFRESH_'):null});
      console.log('Apex watch '+mode+' '+status);
      if(action==='--once' && status==='partial')process.exitCode=1;
    }catch{
      console.error('Apex watch incomplete. Check private inputs, host and lock.');
      if(action==='--once')process.exitCode=1;
    }
    if(action==='--loop')await sleep(tick-Date.now()%tick);
  }while(action==='--loop');
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(()=>{console.error('Apex watch configuration unavailable.');process.exitCode=1;});
