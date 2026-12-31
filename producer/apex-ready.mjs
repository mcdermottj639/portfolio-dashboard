// Private producer integration. Nothing here sends a message or touches a broker.
// All execution evidence stays in the encrypted book or ignored raw directory.
import {etDate,strictSession} from './market.mjs';
import A from '../ui/apex.js';
import R from '../ui/apex-review.js';
import Entry from '../ui/apex-entry.js';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,rmSync} from 'node:fs';
import {dirname,join} from 'node:path';
import ApexLive from '../ui/apex-live.js';
import ApexHeld from '../ui/apex-held.js';
import {setupIdentity} from './apex-alert-source.mjs';
import {collect,FILES,gapLines,instruments as codeInstruments,rows as codeRows} from './apex-evidence.mjs';

const localTime=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',timeZoneName:'short'});
export const expiryLine=until=>'Check expires by '+localTime.format(until)+'. Recheck before placing. No order sent.';
function filledBefore(o,scan){
  // Creation alone cannot date a GTC execution. A conflicting or unknown
  // fill time blocks the new entry until the history can be reconciled.
  if(o.executions!=null&&!Array.isArray(o.executions))return false;
  const times=(o.executions||[]).map(e=>e?.timestamp);
  if(o.last_transaction_at!=null)times.push(o.last_transaction_at);
  if(!times.length)return false;
  if(o.updated_at!=null)times.push(o.updated_at);
  return times.every(t=>typeof t==='string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(t) && Date.parse(t)<Date.parse(scan));
}
const validSymbol=s=>typeof s==='string' && /^[A-Z][A-Z0-9.-]{0,9}$/.test(s);
const fields=['book','symbol','scan','version','qty','orderType','limit','trigger','stop','tp1',
  'checkedAt','accountAt','ordersAt','askAt','ask','triggerAt',...R.checks];
const scrub=o=>Object.fromEntries(fields.filter(k=>['number','string','boolean'].includes(typeof o?.[k])).map(k=>[k,o[k]]));
const apexAccount=o=>o?.account_number==null || String(o.account_number).endsWith('0741');
const partial=x=>x && (x.next || x.next_cursor || x.next_page_token || x.has_more || x.truncated || x.isError || x.error);
function orders(x){
  for(let i=0;i<8 && x;i++){
    if(!apexAccount(x)||partial(x)||partial(x.pagination)||partial(x.page_info))return null;
    const rows=x.orders??x.results;
    if(Array.isArray(rows))return rows.every(o=>validSymbol(o?.symbol)&&['buy','sell'].includes(o.side)&&
      apexAccount(o))?rows:null;
    try{x=x.structuredContent??x.payload??x.data??(x.content?.[0]?.text?JSON.parse(x.content[0].text):null);}
    catch{return null;}
  }
  return null;
}
const index=rows=>Object.fromEntries((rows||[]).map(r=>[r.sym,r]));
// Held plans may predate this week's selection. A missing or future file
// cannot support the separate account and exit review.
export const heldAvailable=(legacy,scan,now)=>Array.isArray(legacy?.heldLevels) &&
  Number.isFinite(Date.parse(scan?.heldAsOf)) && Date.parse(scan.heldAsOf)<=now;
export function prepare({scan:manifest,legacy,data,proof,open,filled,positions,reviewSizes,evidence,reviewChecks},now=Date.now()){
  const m=data.main;
  if(!m)return [];
  m.apexChecks={};
  m.apexLiveChecks={};
  // Diagnostic codes are private, reset every build and never authorize an order.
  const diag=m.apexDiagnostics={scan:manifest?.asOf,at:data.generatedAt,reason:'research',symbols:{}};
  try{ApexLive.validate(manifest,now);}catch{return [];}
  // Same held exit plans as the app: weekly held plans plus held-name v2.9 entry plans.
  const scan=ApexHeld.withEntryPlans(ApexLive.build(legacy,manifest,now,proof?.instruments),m.apexEntryPlans);
  if(scan?.liveStatus!=='current'||scan.rulesVersion!=='v2.9')return [];
  const paused=new Set(m.apexPaused?.scan===scan.asOf ? m.apexPaused.names : []);
  // Withdrawal lasts for this scan even if a later refresh has no new evidence.
  for(const s of proof?.scan===scan.asOf && Array.isArray(proof.withdrawn)?proof.withdrawn:[])
    if(validSymbol(s)&&s!=='IREN'&&Object.hasOwn(scan.targets||{},s))paused.add(s);
  m.apexPaused={scan:scan.asOf,names:[...paused]};
  diag.reason="proof";
  if(proof?.schema!==1 || proof.scan!==scan.asOf)return [];
  // Validate the closed instrument schema before copying it to the encrypted
  // account. Keep private negative checks even when no approval passes.
  diag.reason="instrument";
  try{ApexLive.validateChecks(manifest,proof.instruments,now);}catch{return [];}
  m.apexLiveChecks=proof.instruments;
  const session=strictSession(etDate(new Date(now)));
  diag.reason=!heldAvailable(legacy,scan,now)?"held":!session||now<session.openAt||now>=session.closeAt?"session":"proof";
  if(!heldAvailable(legacy,scan,now)||!session||now<session.openAt||now>=session.closeAt||
     !Array.isArray(proof.withdrawn)||!proof.withdrawn.every(validSymbol))return [];
  // The scheduled review must use the reconciled, unfiltered order book.
  // Never substitute the creation-window history for old GTC executions.
  if(reviewChecks&&(!evidence?.orderCoverage||evidence.orderCoverage.missing.length)){
    diag.reason='evidence';
    return [];
  }
  const pending=reviewChecks?evidence.orderCoverage.pending:orders(open);
  const done=reviewChecks?evidence.orderCoverage.done:orders(filled);
  diag.reason=!pending?"open":!done?"history":!Array.isArray(proof.rows)?"proof":"account";
  if(!pending||!done||!Array.isArray(proof.rows)||!Array.isArray(positions)||
     !Number.isFinite(m.cash)||!(m.equity>0)||!Number.isFinite(m.equity)||m.positionsCarried!==false||
     !A.researchStatus(scan,now).ready||!Array.isArray(scan.top5))return [];
  if(!Array.isArray(m.positions)||new Set(m.positions.map(p=>p.symbol)).size!==m.positions.length||
     !positions.every(apexAccount))return [];
  const held=m.positions.map(p=>{
    const original=positions.find(x=>(x.symbol??x.ticker)===p.symbol);
    if(Number(original?.quantity??original?.qty)!==p.qty)return {};
    return {...p,avg:Number(original?.average_buy_price??original?.average_cost),maint:A.DEFAULT_CFG.maintBy?.[p.symbol]};
  });
  if(held.length!==positions.length||held.some(p=>!validSymbol(p.symbol)||!(p.avg>0&&p.qty>0&&p.px>0)))return [];
  const cfg={...A.DEFAULT_CFG,targets:{IREN:20,...scan.targets},levels:index(scan.top5),exitLevels:index(scan.heldLevels),
    themeMap:scan.themeMap||{},researchReady:true,researchVersion:scan.rulesVersion,researchAsOf:scan.asOf,snapAgeMin:(now-Date.parse(data.generatedAt))/60000,
    placedBuys:m.placedBuys,openOrders:m.openOrders};
  const st=A.state({positions:held,cash:m.cash,equity:m.equity});
  const smaMap=Object.fromEntries(Object.keys(cfg.targets).map(s=>[s,{px:Number(data.quotes?.[s]?.last_trade_price)}]));
  // The producer must additionally verify actual house margin, tax holds, earnings,
  // pending commitments and the entire proposed book at the exact quantities.
  const out=A.rules(st,{cfg,smaMap,review:true});
  // Private worksheet only. A planned size is never a broker approval.
  const proposed=new Set(), sizes={};
  for(const l of A.bookLines(st,out,cfg))if(l.side==='buy'&&Number.isSafeInteger(l.qty)&&l.qty>0){
    proposed.add(l.sym);
    sizes[l.sym]=l.qty;
    if(reviewSizes)reviewSizes[l.sym]=l.qty;
  }
  const conflict=s=>pending.some(o=>o.symbol===s&&o.side==='buy')||
    done.some(o=>o.symbol===s&&o.side==='buy'&&!filledBefore(o,scan.asOf));
  // Code-run review (December 10 2026). With no reviewer rows, every row is
  // derived here from this run's raw broker files. `evidence` is supplied only
  // by buildPrivate, never read from the proof file.
  const code=evidence&&!proof.rows.length?codeRows({ev:evidence,scan,cfg,st,out,sizes,pending,conflict,data,paused,now}):null;
  if(reviewChecks&&code){
    for(const a of code.rows){
      const gaps=code.gaps[a.symbol];
      reviewChecks[a.symbol]=Object.fromEntries(R.checks.map(k=>[k,a[k]===true?'pass':gaps.includes(k)?'evidence':'block']));
    }
    for(const s of proposed){
      const lv=cfg.levels[s], last=Number(data.quotes?.[s]?.last_trade_price);
      if(lv?.orderType!=='limit'||!(last>lv.stop&&last<=lv.limit))continue;
      const askAt=Date.parse(code.rows.find(a=>a.symbol===s)?.askAt);
      if((!Entry.sameOpenSession(askAt,now)||now-askAt>=300000)&&!evidence.missing.includes('quotes.json')){
        evidence.missing.push('quotes.json');
        (evidence.gaps??={})['quotes.json']='ask';
      }
    }
  }
  diag.reason='missing';
  // A proposed buy the code could not build a row for (no usable ask, or a
  // breakout) is unfinished verification, never a quiet block.
  if(code)for(const s of proposed)if(Object.hasOwn(scan.targets,s)&&!code.rows.some(r=>r.symbol===s))diag.symbols[s]='evidence';
  for(const raw of code?code.rows:proof.rows){
    const a=scrub(raw), s=a.symbol;
    if(!validSymbol(s)||s==='IREN'||!Object.hasOwn(scan.targets,s))continue;
    diag.symbols[s]='instrument';
    // Code-run: an unread tradability file is unfinished verification. A read
    // that says untradable stays a recorded block.
    if(code&&typeof proof.instruments[s]?.tradable!=='boolean')diag.symbols[s]='evidence';
    if(proof.instruments[s]?.tradable!==true||cfg.levels[s]?.watchOnly!==false)continue;
    diag.symbols[s]='duplicate';
    if((code?code.rows:proof.rows).filter(x=>x?.symbol===s).length!==1||scan.top5.filter(x=>x.sym===s).length!==1)continue;
    diag.symbols[s]='conflict';
    if(conflict(s))continue;
    // An extended-hours field must never stand in for a fresh regular trade.
    const q=data.quotes?.[s], observed=R.review(cfg.levels[s],scan.asOf,data,now);
    diag.symbols[s]="quote";
    if(!q||Date.parse(observed.quoteAsOf)!==Date.parse(q.last_trade_at)||observed.quote!==Number(q.last_trade_price)||
       !Entry.sameOpenSession(q.last_trade_at,now)||A.levelsFor(cfg,s)?.ownerStop)continue;
    const times=[data.generatedAt,a.accountAt,a.ordersAt,a.askAt,a.checkedAt,q.last_trade_at,proof.instruments[s].tradableAt].map(Date.parse);
    const failed=R.checks.find(k=>a[k]!==true);
    // Code-run: a check that failed for want of evidence is reported apart
    // from a check the evidence actually failed.
    diag.symbols[s]=(failed&&code?.gaps[s]?.includes(failed)?'evidence':failed) ||
      (times.some(t=>!Number.isFinite(t)||t>now||now-t>=300000)?'stale':
       !(a.ask>cfg.levels[s].stop&&a.ask<=cfg.levels[s].limit)?'ask':'sizing');
    m.apexChecks[s]=a;
  }
  // A completed review, not missing evidence: with this run's broker positions,
  // orders and account, the model itself proposes no new buy (e.g. already held at
  // target). Computed by code, never asserted by the reviewer. No ticket can follow.
  // Code-run: with no tradability read the model cannot size the name, so its
  // silence is unfinished verification, never "no buy".
  for(const r of scan.top5)if(validSymbol(r?.sym)&&!proposed.has(r.sym))
    diag.symbols[r.sym]=code&&!paused.has(r.sym)&&typeof proof.instruments[r.sym]?.tradable!=='boolean'?'evidence':'nobuy';
  Object.assign(cfg,R.context(scan,data,cfg,st,out,{},now));
  const ready=A.actionLines(st,out,cfg).filter(l=>l.side==='buy');
  const accepted={}, candidates=[];
  for(const {sym,qty} of ready){
    const a=m.apexChecks[sym], v=cfg.entryReviews[sym], lv=A.levelsFor(cfg,sym);
    const key=createHash('sha256').update(setupIdentity(scan,cfg.levels[sym])).digest('hex');
    const until=Math.min(v.approval.until,session.closeAt);
    delete diag.symbols[sym];
    accepted[sym]=a;
    candidates.push({key,strategy:scan.rulesVersion,symbol:sym,qty,scan:a.scan,until:new Date(until).toISOString(),
      message:['Apex v2.9 · '+sym+' ready for your review',qty+' shares · '+(a.orderType==='limit'?'':'trigger $'+a.trigger.toFixed(2)+' · ')+
        'limit $'+a.limit.toFixed(2),'Ask $'+a.ask.toFixed(2)+' at '+localTime.format(Date.parse(a.askAt)),
        'Stop $'+a.stop.toFixed(2)+' · target $'+a.tp1.toFixed(2)+' · '+lv.rr.toFixed(2)+'×',
        expiryLine(until),'https://mcdermottj639.github.io/portfolio-dashboard/#apex-ticket'].join('\n')});
  }
  m.apexChecks=accepted;
  return candidates;
}


// Coarse class of one gap code, for the public commit body. `old` and `ask` are clock problems,
// order and account codes are 'account', a saved reply that does not cover every pick is 'coverage', the rest
// (not saved, unreadable, incomplete history, bad withdrawal) is 'files'.
export const CAUSE_WORD=Object.freeze({old:'too old',ask:'no recent ask',absent:'not saved',pages:'unreadable',
  history:'incomplete history',withdrawal:'not a valid withdrawal',names:'misses a pick'});
export function causeClass(code){
  if(code==='old'||code==='ask')return 'timing';
  if(code==='names')return 'coverage';
  if(['absent','pages','history','withdrawal'].includes(code))return 'files';
  return 'account';
}

function withdrawalOnly(proof,manifest){
  return proof?.schema===1&&proof.scan===manifest?.asOf&&Object.keys(proof).length===4&&
    Array.isArray(proof.rows)&&proof.rows.length===0&&Array.isArray(proof.withdrawn)&&proof.withdrawn.length>0&&
    new Set(proof.withdrawn).size===proof.withdrawn.length&&
    proof.withdrawn.every(s=>validSymbol(s)&&s!=='IREN'&&Object.hasOwn(manifest?.targets??{},s));
}

// Avoid retaining an old candidate on a failed or partial run. The separate
// sidecar cannot accidentally trigger the existing protective push handler.
export function buildPrivate(raw,feed,data,positions,prior,{codeOnly=false,researchMatched=false}={}){
  const file=join(raw,'apex-ready-private.json');
  const audit=join(raw,'apex-review-private.json');
  rmSync(audit,{force:true});
  rmSync(file,{force:true});
  if(!data.main)return;
  data.main.apexChecks={};
  data.main.apexLiveChecks={};
  delete data.main.apexDiagnostics;
  data.main.apexPaused=prior?.main?.apexPaused??null;
  const read=p=>JSON.parse(readFileSync(p,'utf8'));
  // Missing order coverage blocks approvals but must not discard a withdrawal.
  const optional=path=>{try{return read(path);}catch{return null;}};
  let candidates=[],manifest,evidence=null;
  const reviewSizes={},reviewChecks=codeOnly?{}:null;
  let invalidProof=false,active=[],now;
  try{
    manifest=read(join(dirname(feed),'apex-live-v29.json'));
    // The scheduled path accepts only a current, closed-schema withdrawal.
    // A broken or unreadable file is never equivalent to an absent file.
    let proof;
    try{proof=read(join(raw,'apex-checks.json'));invalidProof=codeOnly&&!withdrawalOnly(proof,manifest);}
    catch(e){invalidProof=codeOnly&&e.code!=='ENOENT';}
    if(invalidProof)proof=null;
    if(codeOnly||!(Array.isArray(proof?.rows)&&proof.rows.length)){
      const names=(Array.isArray(manifest?.top5)?manifest.top5:[]).map(r=>r?.sym).filter(validSymbol);
      const same=proof?.schema===1&&proof.scan===manifest?.asOf;
      const withdrawn=same&&Array.isArray(proof.withdrawn)?proof.withdrawn:[];
      const paused=data.main.apexPaused;
      active=codeOnly?names.filter(s=>!manifest.withdrawn?.includes(s)&&!withdrawn.includes(s)&&
        !(paused?.scan===manifest.asOf&&paused.names?.includes(s))):names;
      evidence=collect(raw,active,Date.now(),{codeOnly,data});
      const found=codeInstruments(evidence,manifest);
      proof={schema:invalidProof||(codeOnly&&!researchMatched)?0:1,scan:manifest?.asOf,rows:[],withdrawn,
        instruments:codeOnly||Object.keys(found).length||!same||!proof.instruments?found:proof.instruments};
    }
    const inputs={scan:manifest,reviewSizes,reviewChecks,legacy:optional(feed),data,positions,proof,evidence,
      open:codeOnly?null:optional(join(raw,FILES.open)),filled:codeOnly?null:optional(join(raw,FILES.filled))};
    now=Date.now();
    candidates=prepare(inputs,now);
  }catch(e){data.main.apexChecks={};delete data.main.apexDiagnostics;if(e.code!=='ENOENT')console.warn('Apex checks incomplete. New entries withheld.');}
  now??=Date.now();
  const session=strictSession(etDate(new Date(now)));
  const outsideSession=!session||now<session.openAt||now>=session.closeAt;
  const d=data.main.apexDiagnostics;
  const researchUnavailable=(codeOnly&&!outsideSession&&!researchMatched)||!d||d.reason==='research'||!manifest?.top5?.length;
  const missingFiles=codeOnly&&(researchUnavailable||outsideSession||!active.length)?[]:evidence?.missing??[];
  if(invalidProof)missingFiles.push('apex-checks.json');
  // One fixed reason per file, for the run's report and for the app. Never broker content.
  const unusable=gapLines(Object.fromEntries(missingFiles.map(f=>[f,f==='apex-checks.json'?'withdrawal':evidence?.gaps?.[f]??'pages'])));
  // The same gaps as coarse public classes for the commit body: four fixed words with counts.
  // Never a file name, symbol, order state or account detail (those stay private, above).
  const causes={};
  const cause=c=>{causes[c]=(causes[c]||0)+1;};
  // And which saved reply it was: the file's own name with one fixed public word. An order or
  // account reason is only ever the word 'account'. A name or code this file does not know is dropped.
  const causeFiles=[];
  for(const f of missingFiles){
    const code=f==='apex-checks.json'?'withdrawal':evidence?.gaps?.[f]??'pages';
    cause(causeClass(code));
    if(gapLines({[f]:code}).length)causeFiles.push(f.replace(/\.json$/,'')+' ('+(CAUSE_WORD[code]??'account')+')');
  }
  if(d&&missingFiles.length)d.missing=missingFiles.map(f=>f.replace(/\.json$/,''));
  // Sizing is for the full book. A partial batch cannot approve a subset.
  if(codeOnly&&missingFiles.length){
    for(const c of candidates)d.symbols[c.symbol]='evidence';
    candidates=[];
    data.main.apexChecks={};
  }
  const rows=[];
  if(d&&Array.isArray(manifest?.top5))for(const r of manifest.top5){
    if(!validSymbol(r?.sym))continue;
    const q=data.quotes?.[r.sym],last=Number(q?.last_trade_price);
    const inRange=Number.isFinite(last)&&last>r.stop&&last<=r.limit;
    const accepted=candidates.find(c=>c.symbol===r.sym);
    if(codeOnly&&(outsideSession||(!active.includes(r.sym)&&!researchUnavailable)))continue;
    rows.push({symbol:r.sym,inRange,tradeAt:q?.last_trade_at??null,
      ...(codeOnly?{checks:reviewChecks[r.sym]??null,approvedQty:accepted?.qty??null,expiresAt:accepted?.until??null}:{}),
      reviewOnlyQty:reviewSizes[r.sym]??null,
      status:accepted?'candidate':d.symbols[r.sym]||d.reason});
  }

  // Counted by code, not by the reviewer: an in-range name with no usable review
  // row. A recorded block (conflict, sizing, a failed check, no buy proposed) is a
  // completed review. A refused or absent proof write stays missing ('proof') and
  // keeps the watchdog failing until a fresh review resolves it.
  const gap=r=>r.inRange&&r.status!=='candidate'&&
    (!Object.hasOwn(d.symbols,r.symbol)||['stale','quote','evidence'].includes(r.status))&&r.status!=='research';
  const skipped=rows.filter(gap).length;
  // Redacted reason classes: codes and counts only, no symbols, sizes or prices.
  // 'research' (selection not current) keeps its existing uncounted treatment but is
  // reported apart: it is neither a completed review nor broker evidence.
  const reasons={blocked:{},missing:{},research:0};
  for(const r of rows)if(r.inRange&&r.status!=='candidate'){
    if(gap(r))reasons.missing[r.status]=(reasons.missing[r.status]||0)+1;
    else if(r.status==='research')reasons.research++;
    else reasons.blocked[r.status]=(reasons.blocked[r.status]||0)+1;}
  // File names only. Which raw broker files the code-run review could not read.
  const mode=codeOnly||evidence?'code':'reviewer';
  const coverageIncomplete=invalidProof||(!outsideSession&&!researchUnavailable&&active.length>0&&
    (missingFiles.length>0||skipped>0||d.reason!=='missing'));
  const flags=codeOnly?{coverageIncomplete,researchUnavailable,outsideSession,researchMatched}:{};
  const needsReview=codeOnly?coverageIncomplete||researchUnavailable:!rows.length||rows.some(r=>r.inRange&&r.status!=='candidate');
  // A name-level gap with no file behind it still gets a class.
  if(!missingFiles.length){
    if(reasons.missing.stale)causes.timing=reasons.missing.stale;
    if(reasons.missing.quote)causes.coverage=reasons.missing.quote;
  }
  writeFileSync(audit,JSON.stringify({generatedAt:data.generatedAt,mode,...flags,missingFiles,unusable,causes,causeFiles,needsReview,skipped,reasons,rows}),{mode:0o600});
  if(codeOnly)console.log('[apex] code-run review · '+(researchUnavailable?'selection unavailable':coverageIncomplete?'coverage incomplete':outsideSession?'outside session':'coverage complete'));
  else if(evidence)console.log('[apex] code-run review'+(missingFiles.length?' · raw files not found: '+missingFiles.join(', '):' · all raw files read'));
  const fmt=o=>Object.entries(o).map(([k,v])=>k+' '+v).join(', ')||'none';
  console.log(`[apex] review: in range ${rows.filter(r=>r.inRange).length} · ready ${candidates.length} · valid blocks (${fmt(reasons.blocked)}) · missing evidence (${fmt(reasons.missing)})`+(reasons.research?` · selection not current ${reasons.research}`:''));
  if(needsReview)console.warn('APEX REVIEW INCOMPLETE. Inspect raw/apex-review-private.json now. Resolve each gap or record the specific block. Publication alone does not complete verification.');
  writeFileSync(file,JSON.stringify({generatedAt:data.generatedAt,candidates}),{mode:0o600});
}

// Pure dispatch filter for the private scheduler. The owner retains the ledger
// between clean checkouts and acknowledges a key only after confirmed delivery.
export function unsent(batch,ledger,now=Date.now()){
  if(!Entry.sameOpenSession(batch?.generatedAt,now)||!Array.isArray(ledger)||!ledger.every(k=>typeof k==='string' && /^[a-f0-9]{64}$/.test(k))||!Array.isArray(batch?.candidates)||!(Date.parse(batch.generatedAt)<=now))return [];
  const seen=new Set(ledger);
  return batch.candidates.filter(c=>{
    if(c?.strategy!=='v2.9'||!/^[a-f0-9]{64}$/.test(c.key)||seen.has(c.key)||!(Date.parse(c.until)>now)||
       Date.parse(c.until)>Date.parse(batch.generatedAt)+300000||!validSymbol(c.symbol))return false;
    seen.add(c.key);return true;
  });
}
