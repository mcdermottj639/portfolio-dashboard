import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import Alt from '../ui/apex-alternatives.js';
import {audit} from './apex-screen.mjs';
const asOf='2026-12-07T07:13:00-05:00',rulesVersion='fixture';
const scan={asOf,rulesVersion,targets:{FIRST:10},themeMap:{SECOND:'health'}};
const checks=Object.fromEntries(Alt.gates.map(g=>[g,{pass:true,evidence:'synthetic-private'}]));
const row={sym:'SECOND',rank:2,orderType:'limit',limit:100,stop:90,target:115,maxPx:100,checks};
const pool=candidates=>({asOf,rulesVersion,source:'fixture',complete:true,expectedCount:candidates.length,candidates});
test('unknown coverage, zero coverage and a validated empty list stay distinct',()=>{
  const a=audit({scan});
  assert.equal(a.namedRewardRisk,null);assert.equal(a.remainingPool,null);assert.equal(a.emptySlots,null);
  assert.equal(audit({scan:{...scan,vetoed:[]}}).namedRewardRisk.named,0);
  assert.equal(audit({scan,pool:pool([])}).remainingPool.validatedProjectionCount,0);
  assert.equal(audit({scan,pool:pool([row])}).remainingPool.validatedProjectionCount,1);
});
test('cent geometry, overlapping labels and exact cutoff survive display rounding',()=>{
  const rr=(sym,target,extra={})=>({sym,reasonCode:'rr',limit:100,stop:90,tp1:target,atr:5,...extra});
  const r=audit({scan:{...scan,vetoed:[rr('ONE',110),rr('TWO',114.99,{rr:1.5}),rr('EDGE',115),
    rr('UNKNOWN',null),{sym:'OTHER',why:'unrelated',rr:1}]}}).namedRewardRisk;
  assert.deepEqual(r,{named:4,priced:3,belowFloor:2,atOrAboveFloor:['EDGE'],nearMiss:['TWO'],
    symmetric:['ONE'],twoAtrBothSides:['ONE'],missingOrInvalid:['UNKNOWN']});
});
test('unreviewed names are not failures and undocumented failures stay unknown',()=>{
  const veto={pass:false,evidence:'reference'};
  const p=pool([{sym:'NEW',reviewed:false},{sym:'MISS',growthStatus:'missing',checks:{theme:{pass:false}}},
    {sym:'BLOCK',growthStatus:'missing',checks:{research:veto,theme:veto}},row]);
  const r=audit({scan,pool:{...p,complete:false,expectedCount:8}}).remainingPool;
  assert.deepEqual(r.byStatus,{unchecked:1,documentedBlock:1,incomplete:1,allChecksReported:1});
  assert.equal(r.unrecorded,4);assert.deepEqual(r.overlappingBlocks,{research:1,theme:1});
  assert.equal(r.qualityFlags.length,1);assert.equal(r.validatedProjectionCount,null);
  assert.deepEqual(r.unclassified,['NEW','MISS','BLOCK']);
  assert.ok(!JSON.stringify(r).includes('synthetic-private'));
});
test('reject cross-vintage, duplicate, inconsistent or paper inputs',()=>{
  for(const p of [{...pool([]),rulesVersion:'old'},{...pool([]),asOf:'yesterday'},pool([row,row]),
    pool([{sym:'FIRST'}]),{...pool([]),expectedCount:3},pool([{...row,reviewed:false}])])
    assert.throws(()=>audit({scan,pool:p}));
  assert.throws(()=>audit({scan:{...scan,paper:true}}));
  assert.throws(()=>audit({scan:{...scan,asOf:'2026-12-07'}}));
});
test('a partial receipt cannot establish the weekly export or gate geometry',()=>{
  const receipt={schema:1,fullExportVerified:false,completeSelectionListReported:true,scanAsOfReported:asOf,
    selections:[{sym:'FIRST'}],reportedRewardRiskRejects:[{sym:'MISS',reportedRewardRisk:1.499}]};
  const a=audit({scan:receipt});
  assert.equal(a.rules,null);assert.equal(a.namedRewardRisk.priced,0);assert.equal(a.reportedUniverse,null);
  assert.throws(()=>audit({scan:receipt,pool:pool([])}));
});
test('wide coverage requires compatible denominators and leverage is conditional',()=>{
  const wide={source:'summary',returned:100,newNames:80,checked:20,selected:0};
  const deployment={source:'summary',now:1.10,ifAllFill:1.30};
  assert.equal(audit({scan,wide}).wide.uncheckedNew,null);
  const r=audit({scan,wide:{...wide,checkedFromNew:true},deployment});
  assert.equal(r.wide.uncheckedNew,60);
  assert.ok(Math.abs(r.deployment.fractionOfCruiseGapClosed-.25)<1e-10);
  assert.equal(audit({scan,deployment:{...deployment,now:1.9}}).deployment.fractionOfCruiseGapClosed,null);
  assert.throws(()=>audit({scan,wide:{...wide,selected:21}}));
  assert.throws(()=>audit({scan,wide:{...wide,checked:null,selected:101}}));
  assert.throws(()=>audit({scan:{...scan,universeCount:10,gatedCount:11}}));
});
test('CLI accepts raw exports and fails privately',()=>{
  const run=input=>spawnSync(process.execPath,[fileURLToPath(new URL('./apex-screen.mjs',import.meta.url))],{input,encoding:'utf8'});
  assert.deepEqual(JSON.parse(run(JSON.stringify(scan)).stdout),audit({scan}));
  const bad=run('synthetic-private');assert.equal(bad.status,1);
  assert.ok(!bad.stderr.includes('synthetic-private'));assert.equal(bad.stdout,'');
});
