import {selection,instruments,legacyPlans} from './apex-alert-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {prepare,unsent,buildPrivate} from './apex-ready.mjs';
import {reviewMarker} from './snapshot-publish.mjs';
import {createRequire} from 'node:module';
const {verdict}=createRequire(import.meta.url)('../scripts/apex-review-verdict.cjs');
import R from '../ui/apex-review.js';
const at='2026-12-07T16:00:00Z',now=Date.parse(at);
const base=()=>{
  const scan=selection(),row=scan.top5[0];
  const a={...row,symbol:'Y',book:'Apex',version:scan.rulesVersion,scan:scan.asOf,qty:20,ask:100,askAt:at,ordersAt:at,accountAt:at,checkedAt:at,
    ...Object.fromEntries(R.checks.map(k=>[k,true])),privateNote:'must be stripped'};
  const positions=[{symbol:'IREN',qty:50,px:100,average_cost:100},{symbol:'X',qty:10,px:100,average_cost:100}];
  const data={generatedAt:at,quotes:{Y:{last_trade_price:100,last_trade_at:at,_fetchedAt:at}},
    main:{asOf:at,equity:10000,cash:0,positions,positionsCarried:false,placedBuys:{asOf:at,bySym:{}},openOrders:{asOf:at,bySym:{}}}};
  return {scan,legacy:legacyPlans(),data,positions,proof:{schema:1,scan:scan.asOf,instruments:instruments(scan,at),withdrawn:[],rows:[a]},open:{data:{orders:[]}},filled:{payload:{orders:[]}}};
};
test('verified whole book yields one private candidate with unchanged research and matching quantity',t=>{
  t.mock.method(Date,'now',()=>now);
  const x=base(),orig=JSON.stringify(x.scan),c=prepare(x,now);
  assert.equal(c.length,1);assert.equal(c[0].qty,20);assert.match(c[0].message,/20 shares/);assert.match(c[0].message,/2.00×/);
  assert.equal(JSON.stringify(x.scan),orig);assert.equal(x.data.main.apexChecks.Y.privateNote,undefined);
  const batch={generatedAt:at,candidates:[...c,...c]};
  assert.deepEqual(unsent(batch,[],now),c);
  assert.deepEqual(x.data.main.apexLiveChecks,instruments(x.scan,at));
  assert.deepEqual(unsent({...batch,candidates:[{...c[0],strategy:undefined}]},[],now),[]);
  for(const [ledger,clock] of [[[c[0].key],now],[null,now],[[],now+300000]])assert.deepEqual(unsent(batch,ledger,clock),[]);
});
test('a touch alone never passes, including incomplete, expired, conflicting and changed evidence',t=>{
  t.mock.method(Date,'now',()=>now);
  for(const mutate of [
    ...R.checks.map(k=>x=>delete x.proof.rows[0][k]),
    x=>delete x.proof.instruments,x=>x.proof.instruments.Y.tradable=false,x=>x.proof.instruments.Y.scan='other',
    x=>x.proof.instruments.Y.secret='unexpected',x=>x.scan=x.legacy,x=>delete x.legacy,
    x=>delete x.legacy.asOf,x=>x.legacy.asOf='2026-12-08T13:00:00Z',
    x=>x.scan.withdrawn=['Y'],x=>x.scan.rulesVersion='retired',x=>delete x.proof.scan,x=>x.proof.scan='other',x=>delete x.proof.withdrawn,
    x=>x.proof.withdrawn=[null],x=>x.open.data.pagination={next_cursor:'more'},
    x=>x.open.account_number='wrong',x=>x.positions[0].account_number='wrong',
    x=>x.positions[0]={...x.positions[1]},x=>x.positions=[x.positions[0],{...x.positions[1],qty:20}],
    x=>x.scan.top5[0].stopBasis="Jack's open stop",
    x=>{x.data.quotes.Y={...x.data.quotes.Y,last_trade_price:110,last_trade_at:'2026-12-07T15:59:59Z',
      last_extended_hours_trade_price:100,last_extended_hours_trade_at:at};},
    x=>x.open=null,x=>x.filled=null,x=>x.open.next='page',x=>x.data.main.positionsCarried=true,
    x=>x.data.main.openOrders=null,x=>x.data.main.placedBuys=null,x=>x.proof.rows[0].qty=19,
    x=>x.proof.rows[0].ask=100.01,x=>x.proof.rows[0].ask=89,x=>x.proof.rows[0].book='other',
    x=>x.proof.rows[0].ordersAt='2026-12-07T15:55:00Z',x=>x.proof.rows[0].askAt='2026-12-07T16:00:10Z',
    x=>x.scan.top5[0].stop=89,x=>x.scan.top5[0].picked=false,x=>x.scan.asOf='2026-11-30T13:00:00Z',
    x=>x.data.quotes.Y.last_trade_price=102,x=>x.data.quotes.Y.last_trade_price=88,
    x=>x.open.data.orders.push({symbol:'Y',side:'buy',state:'partially_filled'}),
    x=>x.filled.payload.orders.push({symbol:'Y',side:'buy',updated_at:at}),
    x=>x.proof.rows.push({...x.proof.rows[0]}),x=>x.scan.targets.Y=5
  ]){
    const x=base();mutate(x);assert.deepEqual(prepare(x,now),[],String(mutate));assert.deepEqual(x.data.main.apexChecks,{});
  }
});
test('breakout requires ordered trigger evidence, and the approval ages out',t=>{
  t.mock.method(Date,'now',()=>now);
  const x=base(),a=x.proof.rows[0],r=x.scan.top5[0];
  a.orderType=r.orderType='stop_limit';r.setup='A';r.trigger=null;
  a.trigger=x.proof.instruments.Y.trigger=99;
  assert.deepEqual(prepare(x,now),[]);
  a.triggerAt='2026-12-07T15:59:59Z';
  assert.equal(prepare(x,now).length,1);
  const v=R.review(r,x.scan.asOf,x.data,now);
  assert.equal(R.approval(x.scan,r,x.data,v,now+300000),null);
});
test('withdrawn setups stay blocked for that scan even on a later check',t=>{
  t.mock.method(Date,'now',()=>now);
  const x=base();x.proof.scan=x.scan.asOf;x.proof.withdrawn=['Y'];
  assert.deepEqual(prepare(x,now),[]);
  delete x.proof.withdrawn;
  assert.deepEqual(prepare(x,now),[]);
  assert.deepEqual(x.data.main.apexPaused.names,['Y']);
});

test('withdrawals survive a missing order file and the closing bell caps eligibility',t=>{
  t.mock.method(Date,'now',()=>now);
  const x=base();
  x.proof.withdrawn=['Y'];
  assert.deepEqual(prepare({...x,open:null},now),[]);
  assert.deepEqual(x.data.main.apexPaused.names,['Y']);
  const y=base(), late='2026-12-07T20:59:00Z';
  const atClose=JSON.parse(JSON.stringify(y).replaceAll(at,late));
  t.mock.method(Date,'now',()=>Date.parse(late));
  assert.equal(prepare(atClose,Date.parse(late))[0].until,'2026-12-07T21:00:00.000Z');
});

test('older GTC buys need affirmative pre-scan execution times',t=>{
  t.mock.method(Date,'now',()=>now);
  const old='2026-12-04T16:00:00Z';
  for(const [fields,n] of [[{},0],[{updated_at:old,last_transaction_at:at},0],
      [{last_transaction_at:old,executions:[{timestamp:at}]},0],
      [{executions:[{timestamp:old}]},1],[{last_transaction_at:old},1]]){
    const x=base();
    x.filled.payload.orders.push({symbol:'Y',side:'buy',created_at:old,...fields});
    assert.equal(prepare(x,now).length,n);
  }
});

test('private build uses only the separate manifest and clears queued approvals on incomplete input',t=>{
  t.mock.method(Date,'now',()=>now);
  const raw=mkdtempSync(join(tmpdir(),'apex-ready-'));
  t.after(()=>rmSync(raw,{recursive:true,force:true}));
  const x=base(),write=(name,value)=>writeFileSync(join(raw,name),JSON.stringify(value));
  const run=prior=>{
    buildPrivate(raw,join(raw,'apex-targets.json'),x.data,x.positions,prior);
    return JSON.parse(readFileSync(join(raw,'apex-ready-private.json'),'utf8')).candidates;
  };
  write('apex-targets.json',x.legacy);
  write('apex-checks.json',x.proof);
  write('main-open-orders.json',x.open);
  write('main-orders-incremental.json',x.filled);
  assert.deepEqual(run(),[]);
  write('apex-live-v29.json',x.scan);
  assert.equal(run()[0].strategy,'v2.9');
  rmSync(join(raw,'apex-targets.json'));
  write('apex-checks.json',{...x.proof,withdrawn:['Y']});
  assert.deepEqual(run(),[]);
  assert.deepEqual(x.data.main.apexPaused.names,['Y']);
  assert.deepEqual(x.data.main.apexChecks,{});
  const prior=structuredClone(x.data);
  rmSync(join(raw,'apex-live-v29.json'));
  assert.deepEqual(run(prior),[]);
  assert.deepEqual(x.data.main.apexLiveChecks,{});
  assert.deepEqual(x.data.main.apexPaused.names,['Y']);
});

test('failed verification records only bounded reasons and clears them on recovery',t=>{
  t.mock.method(Date,'now',()=>now);
  for(const [change,code] of [
    [x=>x.filled=null,'history'],[x=>x.open.next='more','open'],
    [x=>x.proof.rows[0].ask=101,'ask'],[x=>x.proof.rows[0].qty=19,'sizing'],
    [x=>x.proof.rows[0].buyingPower=false,'buyingPower'],
    [x=>x.proof.rows[0].ordersAt='2026-12-07T15:55:00Z','stale']
  ]){
    const x=base();change(x);assert.deepEqual(prepare(x,now),[]);
    const d=x.data.main.apexDiagnostics;
    assert.equal(d.symbols.Y||d.reason,code);
    assert.ok(!JSON.stringify(d).includes('privateNote'));
    Object.assign(x,{...base(),data:x.data});
    assert.equal(prepare(x,now)[0].qty,20);
    assert.equal(x.data.main.apexDiagnostics.symbols.Y,undefined);
  }
});
test('instrument-only run exposes the gap and review size privately, never a ticket',t=>{
  t.mock.method(Date,'now',()=>now);
  const x=base(),raw=mkdtempSync(join(tmpdir(),'apex-review-'));
  t.after(()=>rmSync(raw,{recursive:true,force:true}));
  x.proof.rows=[];
  for(const [name,value] of Object.entries({'apex-live-v29':x.scan,'apex-targets':x.legacy,'apex-checks':x.proof,'main-open-orders':x.open,'main-orders-incremental':x.filled}))
    writeFileSync(join(raw,name+'.json'),JSON.stringify(value));
  buildPrivate(raw,join(raw,'apex-targets.json'),x.data,x.positions);
  const audit=JSON.parse(readFileSync(join(raw,'apex-review-private.json')));
  assert.equal(audit.needsReview,true);
  // No reviewer rows: the code-run review takes over and reports its missing raw files.
  assert.equal(audit.rows[0].status,'evidence');assert.equal(audit.mode,'code');
  assert.ok(audit.missingFiles.includes('apex-tradability.json'));
  assert.equal(audit.rows[0].reviewOnlyQty,20);
  assert.deepEqual(x.data.main.apexChecks,{});
  assert.ok(!JSON.stringify(x.data).includes('reviewOnlyQty'));
});
test('code counts a skipped in-range review and marks the commit; a recorded block or approval does not',t=>{
  t.mock.method(Date,'now',()=>now);
  const run=mutate=>{
    const x=base(),raw=mkdtempSync(join(tmpdir(),'apex-skip-'));
    t.after(()=>rmSync(raw,{recursive:true,force:true}));
    mutate(x);
    for(const [name,value] of Object.entries({'apex-live-v29':x.scan,'apex-targets':x.legacy,'apex-checks':x.proof,'main-open-orders':x.open,'main-orders-incremental':x.filled}))
      if(value!==undefined)writeFileSync(join(raw,name+'.json'),JSON.stringify(value));
    buildPrivate(raw,join(raw,'apex-targets.json'),x.data,x.positions);
    return [JSON.parse(readFileSync(join(raw,'apex-review-private.json'))),reviewMarker(raw)];
  };
  // No review row, no proof file at all, and a completion time in the future.
  for(const skip of [x=>x.proof.rows=[],x=>x.proof=undefined,
    x=>x.proof.rows[0].checkedAt=new Date(now+30000).toISOString()]){
    const [audit,marker]=run(skip);
    assert.equal(audit.skipped,1);assert.equal(marker,'apex review skipped 1');
    assert.deepEqual(verdict('data: snapshot Dec 9 2026, 10:38 AM ET · picks current · '+marker),{state:'skipped',count:1});
  }
  // A reviewed block is a completed review. So is an approval or an out-of-range price.
  for(const done of [x=>x.proof.rows[0][R.checks[0]]=false,x=>{},x=>x.data.quotes.Y.last_trade_price=1e6]){
    const [audit,marker]=run(done);
    assert.equal(audit.skipped,0);assert.equal(marker,'apex review ok');
  }
  assert.ok(!reviewMarker(tmpdir()+'/none'));
  assert.equal(verdict('data: snapshot X · picks current · apex review ok').state,'ok');
  for(const s of ['data: snapshot X · picks current','apex review skipped 0','apex review ok trailing',undefined])
    assert.equal(verdict(s).state,'unknown');
});

test('a name already held at target is a code-derived valid block; a refused or absent proof stays a visible failure',t=>{
  t.mock.method(Date,'now',()=>now);
  const run=mutate=>{
    const x=base(),raw=mkdtempSync(join(tmpdir(),'apex-reason-'));
    t.after(()=>rmSync(raw,{recursive:true,force:true}));
    mutate(x);
    for(const [name,value] of Object.entries({'apex-live-v29':x.scan,'apex-targets':x.legacy,'apex-checks':x.proof,'main-open-orders':x.open,'main-orders-incremental':x.filled}))
      if(value!==undefined)writeFileSync(join(raw,name+'.json'),JSON.stringify(value));
    buildPrivate(raw,join(raw,'apex-targets.json'),x.data,x.positions);
    return [JSON.parse(readFileSync(join(raw,'apex-review-private.json'))),reviewMarker(raw)];
  };
  // Broker positions already hold Y at its target: the model proposes no buy, so no
  // ticket is owed. Instruments-only proof (no passing rows), as apex-clock.md says.
  let [audit,marker]=run(x=>{x.positions.push({symbol:'Y',qty:20,px:100,average_cost:100});x.proof.rows=[];});
  assert.equal(audit.rows[0].status,'nobuy');assert.equal(audit.skipped,0);assert.equal(marker,'apex review ok');
  assert.deepEqual(audit.reasons,{blocked:{nobuy:1},missing:{},research:0});
  assert.deepEqual(x0candidates(audit),[]);
  // The reviewer cannot buy its way to "nobuy": a proposed buy with no row is still missing.
  [audit,marker]=run(x=>{x.proof.rows=[];});
  assert.equal(audit.rows[0].status,'evidence');assert.equal(marker,'apex review skipped 1');
  assert.deepEqual(audit.reasons.missing,{evidence:1});
  // A refused or absent proof write cannot be reclassified, even when Y is held at target.
  for(const refused of [x=>x.proof=undefined,x=>{x.positions.push({symbol:'Y',qty:20,px:100,average_cost:100});x.proof=undefined;}]){
    [audit,marker]=run(refused);
    assert.equal(audit.skipped,1);assert.equal(marker,'apex review skipped 1');
    assert.deepEqual(audit.reasons.missing,{evidence:1});
  }
  // A stale row for a name the model still wants to buy stays missing evidence.
  [audit]=run(x=>x.proof.rows[0].askAt='2026-12-07T15:54:00Z');
  assert.equal(audit.skipped,1);
  // Reason classes are codes and counts only.
  assert.ok(!/"Y"|\b20\b|100/.test(JSON.stringify(audit.reasons)));
});
const x0candidates=a=>a.rows.filter(r=>r.status==='candidate');
