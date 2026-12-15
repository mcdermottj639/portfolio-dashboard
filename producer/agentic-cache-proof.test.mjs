import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {evidenceFromCache} from './fundamentals-cache.mjs';
import {validEvidence, assessResearch} from './agentic-evidence.mjs';

// Exercise the actual sandbox adapter without running the research agents.
const wf = readFileSync(new URL('../.claude/workflows/agentic-research.js', import.meta.url),'utf8');
const start = wf.indexOf('const _FC ='), end = wf.indexOf('const _cachedList',start);
assert(start >= 0 && end > start);
const asOf = '2026-12-15';
const q = {periodEnd:'2026-09-30', filingDate:'2026-11-04', revenue:1e9, netIncome:0,
  source:'sec:companyfacts/CIK0000000123/0000000123-26-000001', filingCaution:'Delayed filing',
  operatingCashFlow:100,fieldSources:{operatingCashFlow:'https://www.sec.gov/synthetic'}};
function check(changes={}) {
  const fundamentals={ABC:{quarters:[{...q,...changes}]}};
  const row = runInNewContext(wf.slice(start,end)+'\nCACHED.ABC',{args:{fundamentals,asOf}});
  const helper=evidenceFromCache('ABC',fundamentals,asOf);
  assert.deepEqual(row ? JSON.parse(JSON.stringify(row)) : null,helper);
  return helper;
}
const e=check();
assert.equal(e.source,'https://data.sec.gov/api/xbrl/companyfacts/CIK0000000123.json');
assert.match(e.claim,/0000000123-26-000001/);
assert.match(e.claim,/Delayed filing/);
assert.match(e.claim,/www.sec.gov\/synthetic/);
assert(!validEvidence([{...e,source:q.source}],asOf));
assert(validEvidence([e],asOf));
const current={source:'mcp:synthetic',asOf,claim:'Synthetic quote and range'};
const seen=x=>({score:6,status:'observed',evidence:[x]});
const r=assessResearch({researchVersion:'evidence-v1',ranking:[{t:'ABC',px:10,lo:8,hi:11,evidence:[current]}],
  research:{evidence:{ABC:{momentum:seen(current),quality:seen(e),growth:seen(e)}}}},asOf);
assert.equal(r.eligible,1);
for(const changes of [{source:q.source+'/extra'},{source:'sec:unknown'},{filingDate:'2026-12-16'},
  {periodEnd:'2026-08-16'},{source:'mcp:FMP-test'}]) assert.equal(check(changes),null);
assert(check({periodEnd:'2026-08-17'}));
for(const source of ['mcp:Robinhood-get_sec_filing/abc','https://www.sec.gov/abc']) assert.equal(check({source}).source,source);
