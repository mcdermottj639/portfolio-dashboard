// Synthetic regression suite. No network, live accounts, publication or notifications.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {selection, legacyPlans} from './apex-alert-fixture.mjs';
import {buildPrivate} from './apex-ready.mjs';
import {lossesFromTrades} from './realizedpnl.mjs';
import {encryptEnvelope} from './emit.mjs';
import {checkPublication} from './apex-dispatch-publication.mjs';

const at = '2026-12-07T16:00:00Z';
const now = Date.parse(at);
const loss = {symbol:'Y', timestamp:'2026-12-04T16:00:00Z', side:'sell',
  quantity:'10', price:'92.00', realized_gain:'-100.00'};

function fixture(t, {stale, withLoss = false, wrapped = false} = {}) {
  t.mock.method(Date, 'now', () => now);
  const dir = mkdtempSync(join(tmpdir(), 'apex-regression-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const scan = selection(), legacy = legacyPlans();
  const positions = [{symbol:'IREN', qty:50, px:100}, {symbol:'X', qty:10, px:100}];
  const rawPositions = positions.map(p => ({symbol:p.symbol, type:'long',
    quantity:String(p.qty), average_buy_price:String(p.px)}));
  // Only the four-character, non-routable test suffixes needed by the account checks.
  const mainTrades = {data:{account_number:'0741', span:'3month', trades:[]}};
  const agentic = {data:{account_number:'3900', span:'3month', trades:withLoss ? [loss] : []}};
  const agenticTrades = wrapped ? {content:[{type:'text', text:JSON.stringify(agentic)}]} : agentic;
  const files = {
    'apex-live-v29.json':scan, 'apex-targets.json':legacy,
    'positions.json':{data:{positions:rawPositions}},
    'portfolio.json':{data:{cash:'0', buying_power:{buying_power:'5000.00'}}},
    'main-open-orders.json':{data:{orders:[]}},
    'main-orders-incremental.json':{mode:'incremental', createdAtGte:'2026-11-23', payload:{data:{orders:[]}}},
    'apex-tradability.json':{data:{results:[{symbol:'Y', state:'active', tradeable:true,
      account_type_tradabilities:[{account_type:'individual', account_type_tradability:'tradable'}]}]}},
    'apex-earnings.json':{request:{symbols:['Y'], days:14}, payload:{data:{results:[]}}},
    'main-trades.json':mainTrades, 'agentic-trades.json':agenticTrades
  };
  for (const [name, body] of Object.entries(files)) {
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify(body), {mode:0o600});
    const time = (now - (stale === name ? 360000 : 45000)) / 1000;
    utimesSync(path, time, time);
  }
  // Mirror the real per-account loss parser and combination in build-data.mjs.
  const recentLosses = [
    ...lossesFromTrades(agenticTrades, {account:'agentic', asOf:at, days:31}),
    ...lossesFromTrades(mainTrades, {account:'main', asOf:at, days:31})
  ];
  const data = {generatedAt:at, agentic:{recentLosses},
    quotes:{Y:{symbol:'Y', last_trade_price:'100.00', last_trade_at:at, _fetchedAt:at,
      ask_price:'100.00', venue_ask_time:at, state:'active', has_traded:true}},
    main:{asOf:at, equity:10000, cash:0, positionsCarried:false, positions,
      placedBuys:{asOf:at, bySym:{}}, openOrders:{asOf:at, bySym:{}}}};
  buildPrivate(dir, join(dir, 'apex-targets.json'), data, rawPositions);
  const read = name => JSON.parse(readFileSync(join(dir, name), 'utf8'));
  return {data, scan, legacy, batch:read('apex-ready-private.json'), audit:read('apex-review-private.json')};
}

// Three in-memory copies simulate identical local, remote and deployed bytes.
// checkPublication authenticates the envelope and reruns the app's approval logic.
async function publication({data, scan, legacy, batch}) {
  const pass = randomUUID();
  const copies = x => Array.from({length:3}, () => Buffer.from(JSON.stringify(x)));
  const snapshots = copies(await encryptEnvelope(JSON.stringify(data), pass));
  return {now, pass, snapshots, scans:copies(scan), legacyCopies:copies(legacy),
    batch, key:batch.candidates[0]?.key};
}

test('Control | complete evidence produces one authenticated candidate', async t => {
  const f = fixture(t);
  assert.equal(f.batch.candidates.length, 1);
  const result = await checkPublication(await publication(f));
  assert.equal(result.mainHash, result.servedHash);
});

test('Control | a mismatched served copy is rejected', async t => {
  const input = await publication(fixture(t));
  input.snapshots[2] = Buffer.from('{}');
  await assert.rejects(checkPublication(input));
});

test('Control | six-minute-old open orders block readiness', t => {
  const f = fixture(t, {stale:'main-open-orders.json'});
  assert.equal(f.batch.candidates.length, 0);
  assert.equal(f.audit.rows[0].status, 'stale');
});

test('Control | a recent loss in the other taxable account blocks readiness', t => {
  const f = fixture(t, {withLoss:true});
  assert.equal(f.batch.candidates.length, 0);
  assert.equal(f.audit.rows[0].status, 'wash');
});

test('Expiry | six-minute-old tradability must block readiness', t => {
  const f = fixture(t, {stale:'apex-tradability.json'});
  assert.equal(f.batch.candidates.length, 0);
});

test('Expiry | authenticated readback must reject expired tradability', async t => {
  const f = fixture(t, {stale:'apex-tradability.json'});
  // Even after the producer is repaired, independently check the reader
  // against an older producer that included a stale approval.
  if (!f.batch.candidates.length) {
    t.mock.restoreAll();
    Object.assign(f, fixture(t));
    f.data.main.apexLiveChecks.Y.tradableAt = new Date(now - 360000).toISOString();
  }
  await assert.rejects(checkPublication(await publication(f)));
});

test('Loss coverage | identical loss in an MCP text envelope must block readiness', t => {
  const f = fixture(t, {withLoss:true, wrapped:true});
  assert.equal(f.batch.candidates.length, 0);
});

test('Loss coverage | a wrapped loss must never become an authenticated candidate', async t => {
  const f = fixture(t, {withLoss:true, wrapped:true});
  if (!f.batch.candidates.length) return;
  await assert.rejects(checkPublication(await publication(f)));
});

import {coveredTradeHistory} from './realizedpnl.mjs';
test('Both accounts use a complete history, including the December window in January', () => {
  const january='2027-01-04T16:00:00Z';
  for (const suffix of ['0741','3900']) {
    const history={account_number:suffix,span:'3month',trades:[{...loss,timestamp:'2026-12-28T16:00:00Z'}]};
    const content=[{type:'text',text:JSON.stringify({data:history})}];
    for(const raw of [history,{result:history},{result:JSON.stringify(history)},{data:history},
      {payload:{data:history}},{content},content,{structuredContent:{data:history},content}]) {
      assert.deepEqual(coveredTradeHistory(raw,suffix,january),history);
      assert.equal(lossesFromTrades(raw,{asOf:january}).length,1);
    }
    for (const invalid of [{...history,span:'ytd',trades:[]},{...history,span:'week'}, {content:[...content,...content]},
      {data:history,next_cursor:'more'}, {payload:{data:history,pagination:{has_more:true}}},
      {content,structuredContent:{...history,trades:[]}}, {content, isError:true}, {data:history,account_number:'0000'},
      {...history, trades:[{...loss,realized_gain:null}]},{...history,trades:[{...loss,timestamp:'2026-12-40'}]},
      {...history,trades:[{...loss,account_number:'0000'}]}, {...history,trades:[null]}]) {
      assert.equal(coveredTradeHistory(invalid,suffix,january),null);
    }
  }
});

test('Instrument time bounds the approval even when all other reads are newer',async t=>{
  const f=fixture(t);
  f.data.main.apexLiveChecks.Y.tradableAt = new Date(now-299000).toISOString();
  // The advertised time must also shorten. Old producers could overstate it.
  await assert.rejects(checkPublication(await publication(f)));
  f.batch.candidates[0].until = new Date(now+1000).toISOString();
  const input=await publication(f);
  await checkPublication(input);
  await assert.rejects(checkPublication({...input,now:now+1000}));
});

test('January partial coverage adds only attributable losses and preserves the December guard',async()=>{
  const {retainObservedLosses}=await import('./realizedpnl.mjs');
  const prior=[{sym:'DEC',date:'2026-12-29',account:'agentic',realized:-70}];
  const options={asOf:'2027-01-04T16:00:00Z',account:'agentic'};
  const reply={account_number:'3900',span:'ytd',trades:[
    {...loss,timestamp:'2027-01-04T15:00:00Z'},null,
    {...loss,symbol:'FOREIGN',account_number:'0741',timestamp:'2027-01-04T15:00:00Z'},
    {...loss,symbol:'SMALL',realized_gain:-20,timestamp:'2027-01-04T15:00:00Z'}]};
  const raw={structuredContent:reply,content:[{type:'text',text:JSON.stringify(reply)}]};
  const next=retainObservedLosses(prior,raw,options);
  assert.deepEqual(next.map(e=>e.sym),['DEC','Y']);
  assert.deepEqual(retainObservedLosses(next,raw,options),next);
  assert.deepEqual(retainObservedLosses(prior,{account_number:'0741',payload:reply},options),prior);
});

test('one daily floor spans distinct trade pages, never duplicate reply copies',async t=>{
  const {retainObservedLosses}=await import('./realizedpnl.mjs');
  const {readBrokerPages}=await import('./broker-pages.mjs');
  const opt={asOf:at,account:'agentic'};
  const raw=mkdtempSync(join(tmpdir(),'loss-pages-'));
  t.after(()=>rmSync(raw,{recursive:true,force:true}));
  const page=(id,next_cursor)=>({data:{account_number:'3900',span:'3month',next_cursor,
    trades:[{...loss,trade_id:id,realized_gain:'-20'}]}});
  const a=page('one','c2'),b=page('two','');
  for(const value of [[a,b],{pages:[a,b]},{content:[a,b].map(p=>({type:'text',text:JSON.stringify(p)}))}]) {
    assert.deepEqual(retainObservedLosses([],value,opt).map(e=>e.sym),['Y']);
    assert.equal(coveredTradeHistory(value,'3900',at),null);
  }
  assert.deepEqual(retainObservedLosses([], [a,a],opt),[]);
  const file='agentic-trades.json';
  writeFileSync(join(raw,file),JSON.stringify(a));
  assert.equal(coveredTradeHistory(readBrokerPages(raw,file),'3900',at),null);
  writeFileSync(join(raw,'agentic-trades-page-002.json'),JSON.stringify({
    request:{account_number:'3900',span:'3month',cursor:'c2'},payload:b}));
  const both=coveredTradeHistory(readBrokerPages(raw,file),'3900',at);
  assert.equal(both.trades.length,2);
  assert.deepEqual(lossesFromTrades(both,opt).map(e=>e.sym),['Y']);
  assert.equal(coveredTradeHistory({...both,span:'ytd'},'3900',at),null);
});
