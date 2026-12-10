// Public SEC candidates only. The publisher reviews these against current main before a data PR.
import {readFileSync,writeFileSync,mkdirSync,appendFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {universe} from './edgar-fetch.mjs';
import {TAGS,cik10} from './edgar.mjs';
import {FUND_TICKERS,newestQuarter,validateQuarter,daysBetween,isIso,EVIDENCE_WINDOW_DAYS} from './fundamentals-cache.mjs';

const validDate=s=>isIso(s)&&new Date(s).toISOString().slice(0,10)===s;
const accession=/^\d{10}-\d{2}-\d{6}$/;
const symbol=s=>s.toUpperCase().replaceAll('.','-');
export function lookup(map,ticker){
  const ids=new Set(Object.values(map).filter(r=>symbol(r.ticker)===symbol(ticker)).map(r=>r.cik_str));
  const [id]=ids;
  return ids.size===1 && Number.isSafeInteger(id) && id>0 ? cik10(id) : null;
}

// Pair duration facts by accession AND exact start/end. Do not splice filings,
// annual/YTD columns, segments, currencies or future amendments into a quarter.
export function candidate(doc,cik,asOf){
  if(!validDate(asOf)||String(doc.cik).padStart(10,'0')!==cik) throw Error('identity/date mismatch');
  const gaap=doc.facts?.['us-gaap'];
  if(!gaap)return null;
  const groups=new Map();
  // ProfitLoss can include noncontrolling interests. Require parent net income.
  const tags={revenue:TAGS.revenue,netIncome:["NetIncomeLoss"],grossProfit:TAGS.grossProfit};
  for(const [field,aliases] of Object.entries(tags))for(const tag of aliases){
    for(const r of gaap[tag]?.units?.USD||[]){
      if(!['10-Q','10-Q/A','10-K','10-K/A'].includes(r.form)||!accession.test(r.accn)||
        ![r.start,r.end,r.filed].every(validDate)||r.end>r.filed||r.filed>asOf||
        daysBetween(r.end,asOf)>EVIDENCE_WINDOW_DAYS||daysBetween(r.start,r.end)<79||
        daysBetween(r.start,r.end)>99||!Number.isFinite(r.val))continue;
      const key=[r.accn,r.form,r.filed,r.start,r.end].join('/');
      if(!groups.has(key))groups.set(key,{periodEnd:r.end,filingDate:r.filed,form:r.form,
        source:'sec:companyfacts/CIK'+cik+'/'+r.accn,fetchedAt:asOf,tags:{}});
      const q=groups.get(key);
      if(q[field]!==undefined && q[field]!==r.val)q.conflict=true;
      q[field]=r.val;
      q.tags[field]=tag;
    }
  }
  const rows=[...groups.values()].sort((a,b)=>b.periodEnd.localeCompare(a.periodEnd)||b.filingDate.localeCompare(a.filingDate));
  const q=rows[0];
  if(!q)return null;
  if(q.conflict||validateQuarter(q,asOf)||rows.slice(1).some(x=>x.periodEnd===q.periodEnd&&x.filingDate===q.filingDate))
    throw Error('ambiguous or incomplete quarter');
  return q;
}

export function classify(old,q,asOf){
  if(!q||old?.periodEnd>q.periodEnd)return old&&daysBetween(old.periodEnd,asOf)<=100?'no newer direct quarter':'review filing or exhibit';
  if(!old||q.periodEnd>old.periodEnd)return 'candidate';
  if(q.source===old.source&&q.revenue===old.revenue&&q.netIncome===old.netIncome)return 'current';
  if(old.filingDate>q.filingDate)return 'newer cache filing';
  return 'review same period';
}

export async function getJson(url,ua,request=fetch,pause=wait){
  for(let i=0;i<3;i++){
    await pause(250);
    let r;
    try{
      r=await request(url,{headers:{'User-Agent':ua,Accept:'application/json'},signal:AbortSignal.timeout(25000)});
      if(r.ok)return await r.json();
    }catch{if(i===2)throw Error('network or invalid JSON')}
    if(r && r.status<500)throw Error('HTTP '+r.status);
    if(i===2)throw Error('HTTP '+r.status);
    const retry=r?.headers?.get('retry-after');
    const delay=/^\d+$/.test(retry)?1000*Number(retry):Date.parse(retry)-Date.now();
    if(delay>120000)throw Error('Defer collection until '+retry);
    await pause(Math.max(2000*2**i,delay||0));
  }
}

// Keep these exclusions local to SEC collection. No broker or strategy changes.
const funds=new Set([...FUND_TICKERS,...'GLD IBIT EEM EFA HYG TLT XLB XLC XLE XLF XLI XLK XLP XLRE XLU XLV XLY'.split(' ')]);
export function collectionPlan(all,cache,requested=''){
  const eligible=[...new Set(all)].filter(t=>!funds.has(t));
  const selected=requested.trim()?new Set(requested.toUpperCase().split(',').map(t=>t.trim())):null;
  if(selected && [...selected].some(t=>!eligible.includes(t)))throw Error('Unknown or excluded SEC symbol');
  // Missing names first so a blocked run does not repeatedly spend its budget on current rows.
  const names=eligible.filter(t=>!selected||selected.has(t)).sort((a,b)=>
    (newestQuarter(cache,a)?.periodEnd||'').localeCompare(newestQuarter(cache,b)?.periodEnd||'')||a.localeCompare(b));
  return {names,universeSize:eligible.length};
}
export function coverage(report,names){
  const unattempted=names.filter(t=>!Object.hasOwn(report.results,t));
  return {unattempted,allRead:!report.failure && !unattempted.length && report.read===report.universeSize};
}

async function run(){
  const ua=process.env.SEC_USER_AGENT;
  if(!ua?.includes('@'))throw Error('Set SEC_USER_AGENT with a contact');
  const asOf=new Date().toISOString().slice(0,10);
  const cache=JSON.parse(readFileSync(new URL('./fundamentals-cache.json',import.meta.url)));
  const {names,universeSize}=collectionPlan(universe(),cache,process.env.SEC_SYMBOLS);
  const report={asOf,universeSize,base:process.env.GITHUB_SHA||null,expected:names.length,results:{}};
  mkdirSync('sec-output'); // Refuse to mix runs or publish stale candidates.
  let read=0,errors=0;
  try{
    const map=await getJson('https://www.sec.gov/files/company_tickers.json',ua);
    for(const t of names){
      const cik=lookup(map,t);
      if(!cik){report.results[t]={status:'review ticker mapping'};continue}
      try{
        const doc=await getJson('https://data.sec.gov/api/xbrl/companyfacts/CIK'+cik+'.json',ua);
        const q=candidate(doc,cik,asOf);
        read++;
        const old=newestQuarter(cache,t);
        let status=classify(old,q,asOf);
        // XOM's consolidated Revenues includes affiliate and other income.
        if(t==='XOM' && q && status==='candidate')status='review operating sales';
        if(t==='XOM' && q && old?.revenueBasis && old.periodEnd===q.periodEnd && old.revenue!==q.revenue)
          status='review operating sales';
        report.results[t]={status,cik,...(['candidate','review same period','review operating sales'].includes(status)?{quarter:q}:{})};
      }catch(e){
        report.results[t]={status:'review',reason:e.message,cik};
        errors++;
        if(/^(HTTP (403|429)$|Defer collection)/.test(e.message)||(!read&&errors>=3))throw e;
      }
    }
    if(!read||errors>names.length/4)throw Error('Insufficient SEC coverage');
  }catch(e){report.failure=e.message;process.exitCode=1}
  report.read=read;
  report.errors=errors;
  Object.assign(report,coverage(report,collectionPlan(universe(),cache).names));
  // Prepare input files for the existing cache ingester, never executable code.
  // Publication validates them again against current main and the filing.
  mkdirSync('sec-output/rows',{recursive:true});
  for(const [t,r] of Object.entries(report.results)){
    if(r.status==='candidate' && /^[A-Z][A-Z0-9-]{0,10}$/.test(t))
      writeFileSync('sec-output/rows/'+t+'.sec.json',JSON.stringify(r.quarter,null,2)+'\n');
  }
  writeFileSync('sec-output/report.json',JSON.stringify(report,null,2)+'\n');
  const counts={};
  for(const {status} of Object.values(report.results))counts[status]=(counts[status]||0)+1;
  const summary=[report.allRead?'All eligible issuers read':'Partial collection. Publisher must review gaps.', 'SEC reads '+read+'/'+names.length,JSON.stringify(counts),report.failure||'See sec-candidates for review. No direct writes to main.'].join('\n');
  console.log(summary);
  if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary+'\n');
}
if(process.argv[1]===fileURLToPath(import.meta.url))await run();
