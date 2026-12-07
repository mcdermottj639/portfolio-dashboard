import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {reviewSec} from './apex-screen-sec.mjs';

const records=JSON.parse(readFileSync(new URL('./apex-screen-sec.json',import.meta.url)));
const asOf='2026-12-07T07:13:00-05:00', sample=records[0];
const one=(changes={},options={})=>reviewSec({asOf,symbols:[sample.symbol],records:[{...sample,...changes}],...options}).rows[0];

test('reviewed filings reproduce reported quarterly growth without issuing a decision',()=>{
  const r=reviewSec({asOf,symbols:['IDXX','EW','PTC','VLTO']});
  assert.equal(r.researchOnly,true);
  assert.equal(r.eligibility,'not_evaluated');
  assert.equal(r.productionApproval,'not_evaluated');
  assert.deepEqual(r.rows.map(x=>[x.status,+x.revenueGrowthPct.toFixed(2),+x.dilutedEpsGrowthPct.toFixed(2)]),
    [['available',9.86,17.94],['available',10.46,6],['available',-24.67,-50],['available',7.48,8.42]]);
  assert.ok(r.rows[0].revenueGrowthPct<10);
  assert.equal(r.rows[3].priorEnd,'2025-10-03');
});
test('strict acceptance cutoff normalizes time zones and ignores later revisions',()=>{
  assert.equal(one({}, {asOf:'2026-11-02T11:30:38Z'}).status,'late');
  assert.equal(one({}, {asOf:'2026-11-02T11:30:38.001Z'}).status,'available');
  const revision={...sample,acceptedAt:'2026-12-08T12:00:00Z',current:{...sample.current,revenueMillions:1}};
  assert.equal(one({}, {records:[revision,sample]}).status,'available');
  assert.equal(one({}, {records:[revision,sample],asOf:'2026-12-09T00:00:00Z'}).status,'conflict');
  assert.equal(one({}, {records:[sample,sample]}).status,'available');
});
test('freshness is explicit and missing, invalid or late evidence remains unknown',()=>{
  assert.equal(one({}, {maxAgeDays:68}).status,'available');
  assert.equal(one({}, {maxAgeDays:67}).status,'stale');
  assert.equal(one({}, {records:[]}).status,'missing');
  assert.equal(one({acceptedAt:'2026-11-02'}).status,'invalid_acceptance');
  assert.equal(one({current:{...sample.current,end:'2026-02-30'}}).status,'invalid_period');
  assert.throws(()=>one({}, {asOf:'2026-12-07T07:13:00'}));
  assert.throws(()=>one({}, {maxAgeDays:-1}));
});
test('comparable quarter, SEC accession and reported basis are required',()=>{
  for(const patch of [{prior:{...sample.prior,quarter:4}},{prior:{...sample.prior,year:2024}},
    {prior:{...sample.prior,end:'2025-12-31'}},{basis:'annual'},{filing:records[1].filing},
    {exhibit:sample.exhibit.replace('www.sec.gov','example.org')}]) {
    const result=one(patch);
    assert.equal(result.status,'review_evidence');
    assert.equal(result.revenueGrowthPct,null);
  }
});
test('unknown values stay null, nonpositive bases are flagged, real zero growth is preserved',()=>{
  const r=one({prior:{...sample.prior,revenueMillions:sample.current.revenueMillions,dilutedEps:-1}});
  assert.equal(r.revenueGrowthPct,0);
  assert.equal(r.epsStatus,'nonpositive_base');
  assert.equal(r.dilutedEpsGrowthPct,null);
  for(const value of [null,undefined,'123',0,-1]){
    const bad=one({prior:{...sample.prior,revenueMillions:value}});
    assert.equal(bad.revenueGrowthPct,null);
    assert.equal(bad.epsStatus,'available');
  }
});
test('latest available period wins and incomplete recent evidence cannot quietly fall back',()=>{
  const earlier={...sample,acceptedAt:'2026-08-01T10:00:00Z',
    current:{...sample.current,quarter:2,end:'2026-06-30'},prior:{...sample.prior,quarter:2,end:'2025-06-30'}};
  const rows=[earlier,{...sample,current:{...sample.current,revenueMillions:null}}];
  assert.equal(one({}, {records:rows,asOf:'2026-09-01T10:00:00Z'}).periodEnd,'2026-06-30');
  assert.equal(one({}, {records:rows}).status,'missing_value');
});
test('stdin CLI accepts private input and never echoes malformed payloads',()=>{
  const run=input=>spawnSync(process.execPath,[fileURLToPath(new URL('./apex-screen-sec.mjs',import.meta.url))],{input,encoding:'utf8'});
  const ok=run(JSON.stringify({asOf,symbols:['TEST'],records:[]}));
  assert.equal(ok.status,0);assert.equal(JSON.parse(ok.stdout).rows[0].status,'missing');
  const err=run('PRIVATE malformed');
  assert.equal(err.status,1);assert.doesNotMatch(err.stdout+err.stderr,/PRIVATE/);
});
