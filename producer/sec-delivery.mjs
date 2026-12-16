// Verify the actual public cache independently of the SEC collection job.
import {validEvidence} from './agentic-evidence.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {evidenceFromCache,newestQuarter,validateQuarter,planFill,KEEP_QUARTERS,isIso} from './fundamentals-cache.mjs';

export function audit(bytes,asOf,served){
  if(!isIso(asOf))throw Error('Invalid audit date');
  if(served && !bytes.equals(served))throw Error('Published cache differs from checked commit');
  const cache=JSON.parse(bytes),names=Object.keys(cache),missing=[];
  if(!names.length)throw Error('Empty cache');
  for(const ticker of names){
    const rows=cache[ticker].quarters;
    if(!Array.isArray(rows)||rows.length>KEEP_QUARTERS||new Set(rows.map(q=>q.periodEnd)).size!==rows.length)
      throw Error(ticker+' invalid retention or duplicate quarter');
    const q=newestQuarter(cache,ticker),e=evidenceFromCache(ticker,cache,asOf);
    if(q && (validateQuarter(q,asOf)||[q.filingDate,q.fetchedAt].some(d=>d!=null&&(!isIso(d)||d>asOf))))
      throw Error(ticker+' invalid or future evidence');
    if(!e){missing.push(ticker);continue}
    // Check the translated citation against both parts of the stored key.
    const parts=q.source.split('/');
    const matchesSource=parts[0]==='sec:companyfacts'
      ? parts.length===3 && e.source==='https://data.sec.gov/api/xbrl/companyfacts/'+parts[1]+'.json'
        && e.claim.split(', ').includes('SEC accession '+parts[2])
      : e.source===q.source;
    if(!matchesSource||!validEvidence([e],asOf)||e.asOf!==q.periodEnd||(q.filingCaution&&!e.claim.includes(q.filingCaution)))
      throw Error(ticker+' evidence or caution mismatch');
  }
  return {asOf,sha256:createHash('sha256').update(bytes).digest('hex'),servedMatched:!!served,
    cached:names.length,usable:names.length-missing.length,missing,
    due:planFill(names,cache,{}, {asOf}).sec.map(x=>x.ticker)};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const bytes=readFileSync(new URL('./fundamentals-cache.json',import.meta.url));
  const result=audit(bytes,new Date().toISOString().slice(0,10),process.argv[2]?readFileSync(process.argv[2]):undefined);
  console.log(JSON.stringify({...result,base:process.env.GITHUB_SHA||null},null,2));
}
