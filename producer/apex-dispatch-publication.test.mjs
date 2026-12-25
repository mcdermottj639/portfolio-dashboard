import {selection,instruments,legacyPlans} from './apex-alert-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import R from '../ui/apex-review.js';
import {encryptEnvelope} from './emit.mjs';
import {checkPublication,checkSnapshot} from './apex-dispatch-publication.mjs';
test('bind the candidate to the authenticated published account and identical weekly file',async()=>{
  const pass='synthetic only',generatedAt='2026-12-07T15:00:00Z';
  const terms={orderType:'limit',trigger:10,limit:10,stop:9,tp1:12};
  const scan=selection(generatedAt,10);
  const a={book:'Apex',symbol:'Y',qty:3,scan:scan.asOf,version:scan.rulesVersion,...terms,ask:10,askAt:generatedAt,
    accountAt:generatedAt,ordersAt:generatedAt,checkedAt:generatedAt,...Object.fromEntries(R.checks.map(k=>[k,true]))};
  const key=createHash('sha256').update(JSON.stringify([a.scan,a.version,a.symbol,'limit',10,10,9,12])).digest('hex');
  const batch={generatedAt,candidates:[{key,strategy:scan.rulesVersion,symbol:'Y',qty:3,scan:scan.asOf,until:'2026-12-07T15:05:00Z'}]};
  const bytes=x=>Buffer.from(JSON.stringify(x)),three=x=>[bytes(x),bytes(x),bytes(x)];
  const main={apexLiveChecks:instruments(scan),apexChecks:{Y:a},positionsCarried:false,asOf:generatedAt,placedBuys:{asOf:generatedAt,bySym:{}},openOrders:{asOf:generatedAt,bySym:{}}};
  const seal=async extra=>three(await encryptEnvelope(JSON.stringify({generatedAt,main:{...main,...extra},
    quotes:{Y:{last_trade_at:generatedAt,last_trade_price:10,_fetchedAt:generatedAt}}}),pass));
  const snapshots=await seal({});
  const input={now:Date.parse(generatedAt),pass,batch,key,snapshots,scans:three(scan),legacyCopies:three(legacyPlans())};
  const evidence=await checkPublication(input);
  assert.equal(evidence.mainHash,evidence.servedHash);
  assert.equal(evidence.dashboardParity,undefined);
  for(const patch of [{legacyCopies:[...input.legacyCopies.slice(1),bytes({})]},
    {scans:three(legacyPlans())},{snapshots:await seal({apexLiveChecks:{}})},{now:input.now+300000},{snapshots:await seal({apexPaused:{scan:scan.asOf,names:['Y']}})},
    {batch:{...batch,candidates:[{...batch.candidates[0],until:'2026-12-07T15:06:00Z'}]}},
    {snapshots:[...snapshots.slice(1),bytes({})]},{scans:three({...scan,targets:{}})},
    {scans:[...input.scans.slice(1),bytes({})]},{pass:'wrong'},{batch:{...batch,generatedAt:'other'}},
    {batch:{...batch,candidates:[{...batch.candidates[0],qty:4}]}}]){
    await assert.rejects(checkPublication({...input,...patch}));
  }
});

test('ordinary parity binds exact encrypted bytes and build time without reading research or disclosing account data',async()=>{
  const pass='fixture',generatedAt='2026-12-15T21:41:00.123Z';
  const bytes=Buffer.from(JSON.stringify(await encryptEnvelope(JSON.stringify({generatedAt,private:'synthetic canary'}),pass,{zip:false})));
  const snapshots=[bytes,Buffer.from(bytes),Buffer.from(bytes)];
  const input={snapshots,pass,generatedAt};
  const verified=await checkSnapshot(input);
  assert.deepEqual(verified,{generatedAt,servedHash:createHash('sha256').update(bytes).digest('hex')});
  // The smaller form of the same file is bound the same way.
  const zipped=Buffer.from(JSON.stringify(await encryptEnvelope(JSON.stringify({generatedAt}),pass,{zip:true})));
  assert.deepEqual(await checkSnapshot({...input,snapshots:Array(3).fill(zipped)}),{generatedAt,servedHash:createHash('sha256').update(zipped).digest('hex')});
  await assert.rejects(checkSnapshot({...input,snapshots:Array(3).fill(zipped),pass:'incorrect'}));
  for(const extra of [{pass:'incorrect'},{generatedAt:'2026-12-15T22:00:00Z'},{generatedAt:null},
    {snapshots:snapshots.slice(1)},{snapshots:[bytes,,bytes]},{snapshots:[Buffer.from('{}'),...snapshots.slice(1)]},
    {snapshots:[bytes,Buffer.from('other'),bytes]},{snapshots:[bytes,bytes,Buffer.concat([bytes,Buffer.from(' ')])]},
    {snapshots:Array(3).fill(Buffer.from(JSON.stringify({generatedAt})))}])
    await assert.rejects(checkSnapshot({...input,...extra}));
});
