import {selection,instruments,legacyPlans} from './apex-alert-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {owner,stage} from './apex-dispatch.mjs';
import {prepare,expiryLine} from './apex-ready.mjs';
import R from '../ui/apex-review.js';

const now = Date.parse('2026-12-07T16:00:00Z');
const iso = (n=now) => new Date(n).toISOString();
const marker = who => 'APEX_ENTRY_OWNER '+who+' 2026-12-07T15:00:00Z';
const probe = 'apex-phone-test-1';
const empty = () => ({schema:1,delivered:[],uncertain:[],attempts:{}});
function checkout(t) {
  const dir=mkdtempSync(join(tmpdir(),'dispatch-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=name=>join(dir,'apex-'+name+'-private.json');
  const read=name=>JSON.parse(readFileSync(path(name),'utf8'));
  const write=(name,x)=>writeFileSync(path(name),JSON.stringify(x));
  const run=(op,x,at=now)=>{
    write('dispatch',x);
    stage(dir,op,at);
    return read(op==='emit'?'push':'next');
  };
  return {path,read,write,run};
}

test('first exact effective ownership line wins, including cutover and rollback',()=>{
  const text=[' '+marker('CLAUDE'),marker('CLAUDE')+' ','APEX_ENTRY_OWNER CLAUDE 2026-02-30T15:00:00Z',
    'APEX_ENTRY_OWNER CLAUDE 2026-12-07T17:00:00Z',marker('GPT'),marker('CLAUDE')].join('\r\n');
  assert.equal(owner(text,now),'GPT');
  assert.equal(owner(text,now+3600000),'CLAUDE');
  assert.equal(owner(marker('GPT')+'\n'+text,now+3600000),'GPT');
  assert.equal(owner('unknown',now),null);
});

test('fixed phone test, one local emission, explicit closed receipt and durable suppression',t=>{
  const a=checkout(t),b=checkout(t);
  const input={ledger:empty(),ownerText:marker('GPT'),readAt:iso(),key:probe,message:'untrusted'};
  const ledger=a.run('test',input);
  const x={...input,ledger,conditionalWriteVerified:true};
  const push=a.run('emit',x);
  assert.match(push.message,/notification test/);
  assert.doesNotMatch(push.message,/untrusted|\$/);
  assert.equal(statSync(a.path('push')).mode & 0o777,0o600);
  assert.throws(()=>a.run('emit',x));
  assert.ok(!existsSync(a.path('push')));
  assert.throws(()=>b.run('test',x)); // Uncertain on a fresh checkout.
  const ack={ledger,key:probe,nonce:push.nonce,confirmed:true,confirmedAt:iso()};
  assert.throws(()=>b.run('ack',ack));
  const done=b.run('ack',{...ack,ownerConfirmedClosedReceipt:true});
  assert.throws(()=>b.run('test',{...input,ledger:done}));
});

test('a concurrent loser cannot use the winning reservation or a failed write',t=>{
  const a=checkout(t),b=checkout(t);
  const x={ledger:empty(),ownerText:marker('GPT'),readAt:iso(),key:probe};
  const ledger=a.run('test',x);
  b.run('test',x);
  assert.throws(()=>b.run('emit',{...x,ledger,conditionalWriteVerified:true}));
  assert.throws(()=>a.run('emit',{...x,ledger}));
});

function evidence(at) {
  const scan=selection(),row=scan.top5[0];
  const proof={schema:1,scan:scan.asOf,instruments:instruments(scan,at),withdrawn:[],rows:[{...row,symbol:'Y',book:'Apex',version:scan.rulesVersion,scan:scan.asOf,
    qty:20,ask:100,askAt:at,ordersAt:at,accountAt:at,checkedAt:at,...Object.fromEntries(R.checks.map(k=>[k,true]))}]};
  const positions=['IREN','X'].map((symbol,i)=>({symbol,qty:i?10:50,px:100,average_cost:100}));
  const data={generatedAt:at,quotes:{Y:{last_trade_price:100,last_trade_at:at,_fetchedAt:at}},
    main:{asOf:at,equity:10000,cash:0,positions,positionsCarried:false,placedBuys:{asOf:at,bySym:{}},openOrders:{asOf:at,bySym:{}}}};
  return {scan,legacy:legacyPlans(),data,positions,proof,open:{data:{orders:[]}},filled:{payload:{orders:[]}}};
}
function live(t,a,age=5000) {
  const previous=evidence(iso(now-age));
  const batch={generatedAt:previous.data.generatedAt,candidates:prepare(previous,now)};
  assert.equal(batch.candidates.length,1);
  a.write('ready',batch);
  const ledger=empty();
  ledger.attempts[probe]={nonce:'f'.repeat(64),at:iso(now-60000),confirmedAt:iso(now-30000)};
  const hash=createHash('sha256').update(JSON.stringify([previous.scan,previous.legacy])).digest('hex');
  const built='1'.repeat(64);
  const publication={generatedAt:batch.generatedAt,dashboardParity:true,builtHash:built,mainHash:built,servedHash:built,
    scanHash:hash,mainScanHash:hash,servedScanHash:hash};
  return {ledger,key:batch.candidates[0].key,publication,ownerText:marker('CLAUDE'),readAt:iso()};
}

test('fresh private recheck regenerates message, acknowledgment survives fresh checkout',t=>{
  t.mock.method(Date,'now',()=>now);
  const a=checkout(t),b=checkout(t),x=live(t,a);
  const ledger=a.run('reserve',x);
  assert.deepEqual(ledger.uncertain,[x.key]);
  const fresh=evidence(iso());
  fresh.proof.rows[0].ask=99.98;
  fresh.data.quotes.Y.last_trade_at=iso(now-60000);
  const push=a.run('emit',{...x,ledger,fresh,conditionalWriteVerified:true});
  assert.match(push.message,/Ask \$99.98/);
  assert.equal(push.until,iso(now+15000));
  b.write('ready',a.read('ready'));
  assert.throws(()=>b.run('reserve',{...x,ledger}));
  const ack={ledger,key:x.key,nonce:push.nonce,confirmed:true,confirmedAt:iso()};
  assert.throws(()=>b.run('ack',{...ack,nonce:'bad'}));
  const done=b.run('ack',ack);
  assert.deepEqual(done.delivered,[x.key]);
  assert.deepEqual(done.uncertain,[]);
  assert.throws(()=>b.run('reserve',{...x,ledger:done}));
});

test('missing commissioning, invalid ledger, stale ownership and mismatched publication suppress',t=>{
  t.mock.method(Date,'now',()=>now);
  for (const mutate of [
    x=>delete x.ledger.attempts[probe],x=>delete x.ledger.uncertain,x=>x.ownerText=marker('GPT'),
    x=>x.ledger.privateNote="sensitive",x=>x.ledger.attempts[probe].message="sensitive",
    x=>x.readAt=iso(now-60000),x=>x.publication.servedHash='2'.repeat(64),x=>x.publication.dashboardParity=false
  ]) {
    const a=checkout(t),x=live(t,a);
    mutate(x);
    assert.throws(()=>a.run('reserve',x));
  }
});

test('ownership, publication, session and whole-book evidence must still pass after reservation',t=>{
  t.mock.method(Date,'now',()=>now);
  for (const mutate of [
    x=>x.ownerText=marker('GPT'),x=>x.readAt=iso(now-1),x=>x.publication.servedScanHash='3'.repeat(64),
    x=>x.fresh.proof.instruments.Y.tradableAt=iso(now-1),x=>x.fresh.proof.rows[0].askAt=iso(now-1),x=>x.fresh.data.quotes.Y.last_trade_at=iso(now-300000),
    x=>delete x.fresh.legacy,x=>x.fresh.legacy.heldLevels=[],x=>x.fresh.scan.targets.Y=19,x=>x.fresh.proof.rows[0].earnings=false,x=>x.fresh.proof.rows[0].qty=1,
    x=>x.fresh.open.data.orders.push({symbol:'Y',side:'buy'}),x=>x.fresh.proof.rows[0].accountAt=iso(now-1),
    x=>x.fresh.proof.withdrawn=['Y'],x=>x.fresh.data.quotes.Y.last_trade_price=102,
    x=>{x.clock=now+295000;x.readAt=iso(x.clock);x.fresh=evidence(x.readAt);}
  ]) {
    const a=checkout(t),x=live(t,a);
    x.ledger=a.run('reserve',x);
    x.conditionalWriteVerified=true;
    x.fresh=evidence(iso());
    mutate(x);
    assert.throws(()=>a.run('emit',x,x.clock));
    assert.ok(!existsSync(a.path('push')));
  }
});

test('durable ledger contains only opaque keys, digests and times, and emit verifies both digests',t=>{
  t.mock.method(Date,'now',()=>now);
  for (const change of ['candidate','publication']) {
    const a=checkout(t),x=live(t,a);
    const batch=a.read('ready');
    batch.candidates[0].message='private marker, shares, holdings and review details';
    a.write('ready',batch);
    x.ledger=a.run('reserve',x);
    const attempt=x.ledger.attempts[x.key];
    assert.deepEqual(Object.keys(attempt).sort(),['at','candidateHash','nonce','publicationHash']);
    for(const k of ['candidateHash','publicationHash','nonce'])assert.match(attempt[k],/^[0-9a-f]{64}$/);
    assert.doesNotMatch(JSON.stringify(x.ledger),/private marker|holdings|shares|review|message|symbol|qty|dashboardParity/);
    if(change==='candidate'){
      batch.candidates[0].message='changed after reservation';
      a.write('ready',batch);
    }else{
      x.publication.builtHash=x.publication.mainHash=x.publication.servedHash='2'.repeat(64);
    }
    assert.throws(()=>a.run('emit',{...x,fresh:evidence(iso()),conditionalWriteVerified:true}));
    assert.ok(!existsSync(a.path('push')));
  }
});

test('phone text and send deadline respect the earlier original approval expiry',t=>{
  t.mock.method(Date,'now',()=>now);
  const a=checkout(t),x=live(t,a,293000);
  const ledger=a.run('reserve',x);
  const push=a.run('emit',{...x,ledger,fresh:evidence(iso()),conditionalWriteVerified:true});
  assert.equal(push.until,iso(now+7000));
  assert.deepEqual(push.message.split('\n').filter(s=>s.startsWith('Check expires by ')),
    [expiryLine(now+7000)]);
  assert.ok(!push.message.includes(expiryLine(now+300000)));
});
