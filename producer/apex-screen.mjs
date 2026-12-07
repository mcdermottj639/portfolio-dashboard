// Private read-only audit. No network, live decisions, paper imports or broker actions.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import Apex from '../ui/apex.js';
import Alt from '../ui/apex-alternatives.js';
import {buildAlternatives} from './apex-alternatives.mjs';

const check=x=>{if(!x)throw Error('Invalid or inconsistent screen evidence');};
const label=x=>typeof x==='string'&&!!x.trim();
const sym=x=>typeof x==='string'&&/^[A-Z][A-Z0-9.-]{0,9}$/.test(x);
const obj=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const count=x=>{if(x==null)return null;check(Number.isSafeInteger(x)&&x>=0);return x;};
const price=x=>Number.isFinite(x)&&x>0;
const names=xs=>{check(Array.isArray(xs)&&xs.every(sym)&&new Set(xs).size===xs.length);return xs;};
const stamp=x=>label(x)&&/T.*(Z|[+-]\d\d:\d\d)$/.test(x)&&Number.isFinite(Date.parse(x))&&
  new Date(x.slice(0,10)).toISOString().slice(0,10)===x.slice(0,10);
const cents=x=>Math.round(100*x);
const centPrice=x=>price(x)&&Number.isSafeInteger(cents(x))&&Math.abs(x*100-cents(x))<1e-7;
const increment=(o,k)=>o[k]=(o[k]||0)+1;

// Only count explicit R/R rejections. A numerical pattern cannot identify a target formula.
function geometry(rows){
  if(rows==null)return null;
  names(rows.map(r=>r.sym));
  const out={named:rows.length,priced:0,belowFloor:0,atOrAboveFloor:[],nearMiss:[],
    symmetric:[],twoAtrBothSides:[],missingOrInvalid:[]};
  for(const r of rows){
    const t=r.tp1??r.target;
    if(![r.limit,r.stop,t].every(centPrice)||!(r.stop<r.limit&&r.limit<t)){
      out.missingOrInvalid.push(r.sym);continue;
    }
    const risk=cents(r.limit)-cents(r.stop),reward=cents(t)-cents(r.limit);
    out.priced++;
    if(reward/risk>=Apex.C.RR_MIN){out.atOrAboveFloor.push(r.sym);continue;}
    out.belowFloor++;
    if(reward/risk>=Apex.C.RR_MIN-0.10)out.nearMiss.push(r.sym);
    if(Math.abs(risk-reward)<=1){
      out.symmetric.push(r.sym);
      // Each distance can differ by one cent from rounded prices and another
      // cent from doubling a rounded ATR. This is a resemblance only.
      if(price(r.atr)&&[risk,reward].every(d=>Math.abs(d-r.atr*200)<=2+1e-7))
        out.twoAtrBothSides.push(r.sym);
    }
  }
  return out;
}

function wide(w){
  if(w==null)return null;
  check(label(w.source));
  const returned=count(w.returned),added=count(w.newNames),checked=count(w.checked),picked=count(w.selected);
  if(added!=null&&returned!=null)check(added<=returned);
  if(checked!=null&&returned!=null)check(checked<=returned);
  if(picked!=null&&returned!=null)check(picked<=returned);
  if(picked!=null&&checked!=null)check(picked<=checked);
  if(w.checkedFromNew!=null)check(typeof w.checkedFromNew==='boolean');
  if(w.checkedFromNew===true&&checked!=null&&added!=null)check(checked<=added);
  return {returned,newNames:added,checked,selected:picked,
    uncheckedNew:w.checkedFromNew===true&&checked!=null&&added!=null?added-checked:null};
}
function deployment(d){
  if(d==null)return null;
  check(label(d.source)&&price(d.now)&&price(d.ifAllFill));
  const gap=Apex.C.LEV_NORMAL-d.now;
  return {now:d.now,ifAllFill:d.ifAllFill,remainingToCruise:Apex.C.LEV_NORMAL-d.ifAllFill,
    remainingToReload:Apex.C.LEV_RELOAD-d.ifAllFill,
    fractionOfCruiseGapClosed:gap>0?(d.ifAllFill-d.now)/gap:null};
}

// Same private input as apex-alternatives. Record unchecked names, missing
// evidence and overlapping vetoes independently. A data gap is never a veto.
function inspectPool(scan,pool,selected){
  if(pool==null)return null;
  check(pool.asOf===scan.asOf&&label(scan.rulesVersion)&&pool.rulesVersion===scan.rulesVersion&&
    label(pool.source)&&Array.isArray(pool.candidates)&&typeof pool.complete==='boolean');
  const expected=count(pool.expectedCount),n=pool.candidates.length;
  check(expected==null||expected>=n);
  if(pool.complete)check(expected===n);
  const ids=names(pool.candidates.map(r=>r.sym));
  check(!ids.some(k=>selected.includes(k)||k===(scan.core||'IREN')||k==='IREN'));
  const byStatus={unchecked:0,documentedBlock:0,incomplete:0,allChecksReported:0};
  const overlappingBlocks={},missingGrowth=[],unclassified=[],qualityFlags=[],rows=[];
  const ranks=new Set();
  for(const r of pool.candidates){
    const k=r.sym,checks=r.checks??{};
    check(obj(checks)&&Object.keys(checks).every(g=>Alt.gates.includes(g)));
    if(r.rank!=null){check(Number.isSafeInteger(r.rank)&&r.rank>0&&!ranks.has(r.rank));ranks.add(r.rank);}
    if(r.reviewed!=null)check(typeof r.reviewed==='boolean');
    if(r.reviewed===false)check(!Object.keys(checks).length);
    check(r.growthStatus==null||['missing','observed','notRequested'].includes(r.growthStatus));
    if(r.growthStatus==='missing')missingGrowth.push(k);
    const theme=Apex.classOf(scan,k);
    if(theme==='unclassified')unclassified.push(k);
    const failed=[],unknown=[];
    for(const g of Alt.gates){
      const c=checks[g];
      if(!c||typeof c.pass!=='boolean'||!label(c.evidence)){unknown.push(g);continue;}
      if(!c.pass){failed.push(g);increment(overlappingBlocks,g);}
    }
    const status=r.reviewed===false?'unchecked':failed.length?'documentedBlock':
      unknown.length?'incomplete':'allChecksReported';
    byStatus[status]++;
    if(r.growthStatus==='missing'&&failed.includes('research')&&!label(r.independentResearchFailure))
      qualityFlags.push({sym:k,reason:'verify an independent research failure despite missing growth'});
    rows.push({sym:k,status,theme,failed,unknown});
  }
  let projection=null;
  try{if(!qualityFlags.length)projection=buildAlternatives({scan,pool});}catch{ /* retain diagnostic coverage */ }
  return {expected,recorded:n,unrecorded:expected===null?null:expected-n,byStatus,overlappingBlocks,
    missingGrowth,unclassified,qualityFlags,rows,
    // Even a valid projection only proves structural consistency of the supplied attestations.
    validatedProjectionCount:projection?.rows.length??null};
}

export function audit(input){
  const s=input.scan;check(obj(s)&&!s.paper);
  const receipt=s.schema===1&&s.fullExportVerified===false&&s.completeSelectionListReported===true;
  const asOf=receipt?s.scanAsOfReported:s.asOf;
  check(stamp(asOf)&&(receipt?Array.isArray(s.selections):obj(s.targets)&&label(s.rulesVersion)));
  const selected=names(receipt?s.selections.map(r=>r.sym):Object.keys(s.targets).filter(k=>k!==(s.core||'IREN')));
  const rejected=receipt?s.reportedRewardRiskRejects:s.vetoed?.filter(r=>r.reasonCode==='rr'||/^R\/R at entry\b/i.test(r.why||''));
  if(rejected)check(!rejected.some(r=>selected.includes(r.sym)));
  if(receipt)check(input.pool==null);
  if(s.universeCount!=null&&s.gatedCount!=null)check(s.gatedCount<=s.universeCount);
  const listed=x=>x==null?null:names(x.map(r=>typeof r==='string'?r:r.sym)).length;
  return {researchOnly:true,origin:receipt?'partial receipt':'supplied scan',asOf,
    rules:(receipt?s.exactRulesVersion:s.rulesVersion)??null,
    comparisonFloor:Apex.C.RR_MIN,selected,emptySlots:count(s.emptySlots),
    reportedUniverse:count(s.universeCount),reportedGated:count(s.gatedCount),
    reportedMissingGrowth:count(s.missingGrowthCountReported),
    namedThemeBlocks:listed(s.blockedByTheme),namedClusterBlocks:listed(s.blockedByCap),
    namedRewardRisk:geometry(rejected),wide:wide(input.wide),deployment:deployment(input.deployment),
    remainingPool:inspectPool(s,input.pool,selected)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const input=JSON.parse(readFileSync(0,'utf8'));
    console.log(JSON.stringify(audit(input.scan?input:{scan:input}),null,2));
  }catch{
    console.error('Cannot reconcile private scan evidence. See producer/APEX-SCREEN.md.');
    process.exitCode=1;
  }
}
