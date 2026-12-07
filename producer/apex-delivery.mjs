// Offline staging only. No upload, rewrite, trading, or amendment to frozen studies.
// The caller must verify provenance, completeness, source rights and privacy,
// reconcile open PRs and recheck main before a reviewed data-only publication.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {isDeepStrictEqual} from 'node:util';
import Apex from '../ui/apex.js';
import Alternatives from '../ui/apex-alternatives.js';

const checkout = fileURLToPath(new URL('../', import.meta.url));
const check = ok => { if (!ok) throw Error('REJECTED'); };
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const text = x => typeof x === 'string' && x.trim().length > 0;
const positive = x => Number.isFinite(x) && x > 0;
const ticker = x => typeof x === 'string' && /^[A-Z][A-Z0-9.-]{0,9}$/.test(x);
const strings = s => new Set(s.trim().split(/\s+/));
const fields = (o,allowed) => check(object(o) && Object.keys(o).every(k => allowed.has(k)));
const envelope = strings(`asOf rulesVersion core coreOwner targets pickBudget emptySlots themeMapVersion
  themeCap themeMap clusterCap blockedByTheme blockedByCap added removed dropped top5 heldLevels
  vetoed gatedCount universeCount record notes alternatives blockedByClusterLimit sources`);
const rowFields = strings(`sym name status theme cluster asOf levelsSetAt carriedForward tradable tradableAt
  composite momentum fundamental fundamentals rsi fwdPE trailingPE pe peSource peType revGrowth
  revGrowthPct epsGrowth dataGap dataGaps rr rrAtStopLimit vol entryState orderType multiplier newsStatus
  entry trigger limit maxPx tp1 stop stopBasis tp1Basis atr earnings earningsDate extended picked wideNet
  why review date source note levelsNote reason reasonCode gate rank firstRecommendedAt priorClose setup blocked
  vetoed weightPct`);
const unsafe = /(?:[•*]{2,}\s*\d{4}|\b(?:0741|3900|agentic|roth|ira|password|passphrase|secret|token|api[_ -]?key|authorization|bearer|cookie|credentials?|account[_ -]?(?:id|number|balance)|buying power|margin debt|order[_ -]?id|position size|shares held|fmp|alpha\s*vantage|financialmodelingprep)\b|\b\d+(?:\.\d+)?\s*(?:sh|shares|contracts)\b|\b(?:gh[pousr]_|github_pat_|sk-)[\w-]+|[\w.+-]+@[\w.-]+\.\w+|[?&](?:key|signature|auth|access_token)=|[<>]\/?[a-z]+[ >]|(?:javascript|data|file):\/\/)/i;
function scrub(x) {
  if (typeof x === 'number') check(Number.isFinite(x));
  if (typeof x === 'string') {
    const v=x.normalize('NFKC');
    check(!unsafe.test(v));
    check(!/(?:docs|drive)[.]google[.]com|claude[.]ai|https?:[/][/][^/\s]*@|(?:javascript|file):|<[/!a-z][^>]*>|\b(?:acct|account|cash|equity|balance|debt|margin)\s*[:=#]?\s*[$]?\d{5,}|\b(?:buy|sell|held|own)\s+\d+(?:[.]\d+)?\s+[A-Z]{1,6}\b/i.test(v));
  }
  if (Array.isArray(x)) x.forEach(scrub);
  else if (object(x)) for (const [k,v] of Object.entries(x)) {
    check(!['__proto__','prototype','constructor'].includes(k));
    scrub(v);
  }
}
function flat(o, allowed) {
  fields(o,allowed);
  for (const v of Object.values(o))
    check(!object(v) && (!Array.isArray(v) || v.every(text)));
}

// JSON.parse silently keeps the last duplicate, including escaped aliases.
// Python is already required by validate-data.py. Never forward diagnostics.
function decode(bytes) {
  const strict = spawnSync('python3',['-I','-c',`
import json,sys
def unique(pairs):
    obj=dict(pairs)
    if len(obj)!=len(pairs): raise ValueError()
    return obj
json.loads(sys.stdin.buffer.read().decode("utf8"),object_pairs_hook=unique)
`],{input:bytes,stdio:['pipe','ignore','ignore']});
  check(strict.status===0);
  const doc=JSON.parse(bytes.toString('utf8'));
  check(object(doc));
  return doc;
}
const fmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
function eastern(ms) {
  const p=Object.fromEntries(fmt.formatToParts(ms).map(x=>[x.type,x.value]));
  return p.year+'-'+p.month+'-'+p.day;
}
function monday(ms) {
  const t=new Date(eastern(ms)+'T12:00Z');
  t.setUTCDate(t.getUTCDate()-(t.getUTCDay()+6)%7);
  return t.toISOString().slice(0,10);
}
function instant(s) {
  check(typeof s==='string' && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(s));
  const t=Date.parse(s);
  check(Number.isFinite(t) && new Date(s.slice(0,10)).toISOString().slice(0,10)===s.slice(0,10));
  return t;
}
function rows(xs, allowNames=false) {
  check(Array.isArray(xs));
  const result=new Map();
  for(const row of xs) {
    const bare=allowNames&&ticker(row);
    if(!bare)flat(row,rowFields);
    const sym=bare?row:row.sym;
    check(ticker(sym)&&!result.has(sym));
    result.set(sym,row);
  }
  return result;
}
// Historical exports include optional aggregate results, controls and versioned
// horizon tables. Accept only these shapes, never arbitrary nested metadata.
function record(r){
  const summary=strings('rulesVersion n5 hit5 avgAlpha5 n30 hit30 avgAlpha30 n60 hit60 avgAlpha60 n90 hit90 avgAlpha90 note');
  fields(r,new Set([...summary,'control','controlV1','byVersion']));
  const values=o=>{
    for(const k of summary)if(k in o&&o[k]!=null){
      if(k==='note'||k==='rulesVersion')check(text(o[k]));
      else if(/^n/.test(k))check(Number.isSafeInteger(o[k])&&o[k]>=0);
      else check(Number.isFinite(o[k]));
    }
  };
  values(r);
  for(const k of ['control','controlV1'])if(r[k]!=null){
    fields(r[k],summary);
    values(r[k]);
  }
  if(r.byVersion!=null){
    const walk=(v,depth)=>{
      check(object(v)&&depth<=3);
      for(const [k,x] of Object.entries(v)){
        if(depth===3){
          if(k==='note')check(x===null||text(x));
          else check(['n','hit','avgAlpha','avgAlphaQQQ','medianAlpha','techShare',
            'avgLeverage','marginCostPp','maxDrawdown','turnoverPct'].includes(k)&&(x===null||Number.isFinite(x)));
        }else{
          check((depth<2?/^v[0-9]+(?:[.][0-9]+)*$/:/^(5|30|60|90)$/).test(k));
          walk(x,depth+1);
        }
      }
    };
    walk(r.byVersion,0);
  }
}
function evidenceDate(value,at){
  if(typeof value==='string'&&/^\d{4}-\d\d-\d\d$/.test(value)){
    check(Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value&&value<=eastern(at));
  }else check(instant(value)<=at);
}
const percent=x=>Number.isFinite(x)&&x>=0&&x<=100;
function validate(s,now) {
  fields(s,envelope);
  scrub(s);
  const at=instant(s.asOf), day=eastern(at);
  // The paper consumer uses the literal date prefix. Do not silently shift
  // a later live recovery into Monday’s cohort or reuse last week before 09:30.
  check(s.asOf.slice(0,10)===day && monday(at)===monday(now) && Apex.researchStatus(s,now).ready);
  check(s.rulesVersion==='v2.8.5' && s.core==='IREN' && s.coreOwner===true);
  check(s.themeMapVersion===Apex.THEME_MAP_VERSION && object(s.themeMap));
  for(const [k,v] of Object.entries(s.themeMap))check(ticker(k)&&text(v));
  const cap=s.themeCap;
  flat(cap,strings('theme max current planned wholeAccount wholeAccountPlanned'));
  check(cap.theme===Apex.C.THEME_CAPPED && cap.max===100*Apex.C.THEME_MAX);
  for(const k of ['current','planned','wholeAccount','wholeAccountPlanned'])if(k in cap)check(percent(cap[k]));
  // Existing excess exposure can remain while the strategy avoids adding
  // to the capped group. A plan cannot create or increase an excess.
  if(cap.planned>cap.max)check(cap.current>=cap.planned);
  const ai=s.clusterCap?.ai;
  if(s.clusterCap!==undefined){
    fields(s.clusterCap,strings('ai'));
    flat(s.clusterCap.ai,strings('current cap room asShareOfStock planned'));
    check(ai.cap===45);
    // AI is a percent of equity on a margin book and may exceed 100.
    for(const k of ['current','planned'])if(k in ai)check(Number.isFinite(ai[k])&&ai[k]>=0);
    if('asShareOfStock' in ai)check(percent(ai.asShareOfStock));
    if('room' in ai)check(Number.isFinite(ai.room)&&ai.room<=ai.cap);
    if(ai.planned>ai.cap)check(ai.current>=ai.planned);
  }
  if(s.record!==undefined)record(s.record);
  if(s.sources!==undefined)check(Array.isArray(s.sources)&&s.sources.every(text));
  if(s.notes!==undefined)check(Array.isArray(s.notes)&&s.notes.every(text));
  if(s.alternatives!==undefined)check(Alternatives.read(s,Apex.C.RR_MIN)!==null);

  const top=rows(s.top5), held=rows(s.heldLevels);
  const rejected=[rows(s.vetoed),rows(s.blockedByTheme),rows(s.blockedByCap)];
  for(const key of ['removed','dropped','blockedByClusterLimit'])if(s[key]!==undefined)rejected.push(rows(s[key],true));
  if(s.added!==undefined)rows(s.added,true);
  for(const r of s.vetoed){
    check(text(r.why)||text(r.reason)||text(r.reasonCode));
    // An explicit R/R rejection must survive the present liveLedger adapter.
    if(r.reasonCode==='rr'||/^R\/R at entry/i.test(r.why||''))check(/^R\/R at entry/.test(r.why||''));
  }
  for(const [sym,r] of held){
    check(sym!==s.core);
    check(text(r.stopBasis)&&!Apex.levelsFor({levels:{[sym]:r}},sym).ownerStop);
    for(const k of ['levelsSetAt','asOf'])if(k in r)evidenceDate(r[k],at);
    check(positive(r.stop)&&positive(r.tp1)&&r.stop<r.tp1);
  }
  const selected=Object.keys(s.targets);
  check(selected.length<=4&&(s.emptySlots===undefined||s.emptySlots===4-selected.length));
  if(s.pickBudget!==undefined)check(percent(s.pickBudget)&&Object.values(s.targets).reduce((a,b)=>a+b,0)<=s.pickBudget+1e-8);
  for(const k of ['gatedCount','universeCount'])if(s[k]!==undefined)check(Number.isSafeInteger(s[k])&&s[k]>=0);
  if(!selected.length)check(s.universeCount>0&&s.gatedCount!==undefined);
  if(s.universeCount!==undefined)check(s.universeCount>=selected.length);
  if(s.gatedCount!==undefined)check(s.gatedCount>=selected.length&&(s.universeCount===undefined||s.gatedCount<=s.universeCount));
  for(const [sym,r] of top){
    if(r.picked!==undefined)check(r.picked===selected.includes(sym));
    for(const k of ['levelsSetAt','asOf'])if(k in r)evidenceDate(r[k],at);
    if(r.firstRecommendedAt!==undefined)check(instant(r.firstRecommendedAt)<=at);
  }
  for(const sym of selected){
    const r=top.get(sym),weight=s.targets[sym];
    check(ticker(sym)&&sym!==s.core&&positive(weight)&&weight<=100*Apex.C.SINGLE_MAX_EQ);
    check(!rejected.some(list=>list.has(sym)));
    check(r&&r.tradable===true&&!r.blocked&&!r.vetoed&&text(r.stopBasis));
    check(['limit','stop_limit','stop-limit'].includes(r.orderType));
    if(r.orderType!=='limit')check(positive(r.trigger)&&r.trigger<=r.limit);
    // In the overextended half-size setup an explicit null allows no price
    // increase. Keep the source export unchanged. The resting limit is the
    // ceiling and is still subject to the same unrounded risk test below.
    let ceiling=r.maxPx;
    if(ceiling===null){
      check(r.entryState==='overextended'&&r.extended===true&&r.orderType==='limit'&&
        r.multiplier===0.5&&r.trigger===r.limit&&positive(r.entry)&&r.entry>r.limit&&
        positive(r.atr)&&positive(r.rr)&&text(r.why));
      // The trade check can follow the scan. Require the same Eastern date.
      check(text(r.tradableAt));
      if(/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d ET$/.test(r.tradableAt))
        check(r.tradableAt.slice(0,10)===day);
      else check(eastern(instant(r.tradableAt))===day);
      // Allow cent rounding in the printed ATR and prices. A support-based
      // stop can differ from the ATR distance.
      if(/^2\s*(?:x|×)\s*ATR$/i.test(r.stopBasis.trim()))
        check(Math.abs((r.limit-r.stop)-2*r.atr)<=0.020000001);
      ceiling=r.limit;
    }
    check([r.stop,r.limit,r.tp1,ceiling].every(positive)&&r.stop<r.limit&&r.limit<r.tp1&&r.limit<=ceiling);
    const lv=Apex.levelsFor({levels:{[sym]:r}},sym);
    check(!lv.ownerStop&&Number.isFinite(lv.rr)&&lv.rr>=Apex.C.RR_MIN);
    // Printed ratios can differ by a hundredth after level rounding. The
    // executable, unrounded ratio above is binding. rrAtStopLimit is separate.
    if(r.rr!=null)check(positive(r.rr)&&Math.abs(r.rr-lv.rr)<=0.010000001);
    // Planned is the projected share. Never add it to current. The actual
    // allocation calculation must be reconciled privately before publication.
    const aiPick=[r.cluster,r.theme,s.themeMap[sym]].some(v=>/^(ai|ai[-_ ]compute)$/i.test(v));
    if(aiPick)check(ai&&ai.current>=0&&ai.current<ai.cap&&
      (ai.planned===undefined||ai.planned<=ai.cap)&&(ai.room===undefined||ai.room>0));
    if(Apex.themeOf(s,sym)===Apex.C.THEME_CAPPED||aiPick)
      check(Number.isFinite(cap.current)&&cap.current>=0&&cap.current<cap.max&&
            Number.isFinite(cap.planned)&&cap.planned>=0&&cap.planned<=cap.max);
  }
}

// Resolve the actual destination parent, including symlink aliases. Exclusive
// hard-link publication avoids clobbering a file or exposing a partial copy.
function stage(file,bytes) {
  const parent=fs.realpathSync(path.dirname(file)),out=path.join(parent,path.basename(file));
  for(let d=parent;;d=path.dirname(d)){
    check(d!==path.resolve(checkout)&&!fs.existsSync(path.join(d,'.git')));
    if(path.dirname(d)===d)break;
  }
  const dir=fs.mkdtempSync(path.join(parent,'.apex-'));
  const tmp=path.join(dir,'candidate');
  try {
    fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o600});
    fs.linkSync(tmp,out);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
}
export function deliver(source,main,output,now=Date.now()){
  try {
    const bytes=fs.readFileSync(source), base=fs.readFileSync(main);
    const candidate=decode(bytes), prior=decode(base);
    validate(candidate,now);
    const older=instant(prior.asOf);
    if(isDeepStrictEqual(candidate,prior))return 'IDENTICAL';
    if(older>=instant(candidate.asOf)||monday(older)===monday(now))return 'CONFLICT';
    stage(output,bytes);
    return 'READY_REVIEW';
  }catch{return 'REJECTED';}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2);
  const result=args.length===3?deliver(...args):'REJECTED';
  console.log(result);
  if(!['READY_REVIEW','IDENTICAL'].includes(result))process.exitCode=1;
}
