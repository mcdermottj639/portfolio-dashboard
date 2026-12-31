// Code-run Apex review: every check is derived from saved raw broker files.
// Synthetic values only. Field names mirror real Robinhood responses.
import {selection,legacyPlans} from './apex-alert-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,writeFileSync,rmSync,utimesSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildPrivate} from './apex-ready.mjs';
import {precheck} from './apex-precheck.mjs';
import {reviewGaps,reviewCause,reviewCauseFiles} from './snapshot-publish.mjs';
import R from '../ui/apex-review.js';

test.beforeEach(t=>{
  const savedAccount=process.env.PF_ACCOUNT;
  process.env.PF_ACCOUNT='900000741';
  t.after(()=>{if(savedAccount==null)delete process.env.PF_ACCOUNT;else process.env.PF_ACCOUNT=savedAccount;});
});

const at='2026-12-07T16:00:00Z',now=Date.parse(at),saved=now-45000;
// The one pick here is Y. Its own order history is the file the check reads; reports call it main-all-orders.
const BOOK='main-all-orders-Y.json';
const individual=[{account_type:'individual',account_type_tradability:'tradable'}];
const world=()=>{
  const scan=selection();
  return {scan,legacy:legacyPlans(),
    data:{generatedAt:at,agentic:{recentLosses:[]},
      quotes:{Y:{symbol:'Y',last_trade_price:'100.000000',last_trade_at:at,_fetchedAt:at,
        ask_price:'100.000000',venue_ask_time:at,state:'active',has_traded:true}},
      main:{asOf:at,equity:10000,cash:0,positionsCarried:false,placedBuys:{asOf:at,bySym:{}},openOrders:{asOf:at,bySym:{}},
        positions:[{symbol:'IREN',qty:50,px:100},{symbol:'X',qty:10,px:100}]}},
    positions:[{symbol:'IREN',quantity:'50.000000',average_buy_price:'100.000000',type:'long'},
      {symbol:'X',quantity:'10.000000',average_buy_price:'100.000000',type:'long'}],
    files:{
      'portfolio.json':{data:{cash:'0',buying_power:{buying_power:'5000.0000',display_currency:'USD'}}},
      'main-open-orders.json':{data:{orders:[]}},
      [BOOK]:{request:{account_number:'900000741',symbol:'Y'},payload:{data:{orders:[]}}},
      'main-orders-incremental.json':{mode:'incremental',createdAtGte:'2026-11-23',payload:{data:{orders:[]}}},
      'apex-tradability.json':{data:{results:[{symbol:'Y',state:'active',tradeable:true,account_type_tradabilities:individual}]}},
      'apex-earnings.json':{request:{symbols:['Y'],days:14},payload:{data:{results:[]}}},
      'main-trades.json':{data:{account_number:'900000741',span:'3month',trades:[],next_cursor:''}},
      'agentic-trades.json':{data:{account_number:'900003900',span:'3month',trades:[],next_cursor:''}}},
    times:{}};
};
function run(t,mutate=()=>{}){
  const x=world(),raw=mkdtempSync(join(tmpdir(),'apex-code-'));
  t.after(()=>rmSync(raw,{recursive:true,force:true}));
  mutate(x);
  const all={'apex-live-v29.json':x.scan,'apex-targets.json':x.legacy,'positions.json':{data:{positions:x.positions}},
    'quotes.json':{data:{results:Object.values(x.data.quotes)}},...x.files};
  for(const [name,value] of Object.entries(all)){
    if(value===undefined)continue;
    writeFileSync(join(raw,name),value===null?"{":JSON.stringify(value));
    const when=(x.times[name]??saved)/1000;
    utimesSync(join(raw,name),when,when);
  }
  buildPrivate(raw,join(raw,'apex-targets.json'),x.data,x.positions,x.prior,{codeOnly:true,researchMatched:x.mismatch!==true});
  const audit=JSON.parse(readFileSync(join(raw,'apex-review-private.json'),'utf8'));
  const ready=JSON.parse(readFileSync(join(raw,'apex-ready-private.json'),'utf8')).candidates;
  return {x,raw,audit,ready};
}

const withdrawal=()=>({schema:1,scan:selection().asOf,withdrawn:['Y'],rows:[]});
test('scheduled review derives all checks and exact approval from raw files',t=>{
  t.mock.method(Date,'now',()=>now);
  const {audit,ready}=run(t);
  assert.equal(ready.length,1);
  assert.equal(audit.mode,'code');
  assert.equal(audit.coverageIncomplete,false);
  assert.equal(audit.rows[0].approvedQty,ready[0].qty);
  assert.equal(audit.rows[0].expiresAt,ready[0].until);
  assert.deepEqual(audit.rows[0].checks,Object.fromEntries(R.checks.map(k=>[k,'pass'])));
});

test('all position pages share one account clock and an expired page blocks entry',t=>{
  t.mock.method(Date,'now',()=>now);
  function split(x){
    const account_number='900000741';
    x.files['positions.json']={data:{account_number,positions:x.positions.slice(0,1),next_cursor:'next'}};
    x.files['positions-page-002.json']={request:{account_number,cursor:'next'},
      payload:{data:{account_number,positions:x.positions.slice(1),next_cursor:null}}};
  }
  assert.equal(run(t,split).ready.length,1);
  for(const file of ['positions.json','positions-page-002.json']){
    const {audit,ready}=run(t,x=>{split(x);x.times[file]=now-300000;});
    assert.deepEqual(ready,[]);
    assert.ok(audit.missingFiles.includes('positions.json'));
  }
});

test('manual checks, extra instruments, malformed or untrusted withdrawals cannot authorize or pause',t=>{
  t.mock.method(Date,'now',()=>now);
  for(const value of [null,{...withdrawal(),rows:[{}]},{...withdrawal(),instruments:{}},{...withdrawal(),scan:at},
    {...withdrawal(),withdrawn:[]},{...withdrawal(),withdrawn:['Y','Y']},{...withdrawal(),withdrawn:['IREN']}]){
    const {x,audit,ready}=run(t,x=>x.files['apex-checks.json']=value);
    assert.deepEqual(ready,[]);
    assert.deepEqual(x.data.main.apexChecks,{});
    assert.deepEqual(x.data.main.apexPaused.names,[]);
    assert.equal(audit.mode,'code');
    assert.equal(audit.coverageIncomplete,true);
    assert.deepEqual(audit.missingFiles,['apex-checks.json']);
  }
});

test('only an exact withdrawal persists, even with order evidence missing',t=>{
  t.mock.method(Date,'now',()=>now);
  const {x,audit,ready}=run(t,x=>{x.files['apex-checks.json']=withdrawal();delete x.files['main-open-orders.json'];});
  assert.deepEqual(x.data.main.apexPaused.names,['Y']);
  assert.deepEqual(ready,[]);
  assert.equal(audit.coverageIncomplete,false);
  const next=run(t,y=>y.prior=x.data);
  assert.deepEqual(next.ready,[]);
  assert.equal(next.audit.coverageIncomplete,false);
});

test('reports each unreadable, incomplete, expired or missing raw file and withholds new entries',t=>{
  t.mock.method(Date,'now',()=>now);
  for(const [file,mutate] of [
    ['apex-earnings.json',x=>x.files['apex-earnings.json'].request.days=13],
    ['apex-earnings.json',x=>x.files['apex-earnings.json'].request.days=15],
    ['apex-earnings.json',x=>x.files['apex-earnings.json'].request.symbols=[]],
    ['apex-earnings.json',x=>x.files['apex-earnings.json'].payload.data.results=[{symbol:'Y',report:{date:'invalid'}}]],
    ['apex-tradability.json',x=>x.files['apex-tradability.json'].data.results=[]],
    ['portfolio.json',x=>x.times['portfolio.json']=now-270000],
    ['main-orders-incremental.json',x=>x.files['main-orders-incremental.json'].payload.data.next='more'],
    ['main-open-orders.json',x=>x.files['main-open-orders.json']={content:[{text:'{'}]}],
    ['main-all-orders.json',x=>delete x.files[BOOK]],
    ['main-all-orders.json',x=>x.files[BOOK].request.created_at_gte='2026-11-01'],
    ['main-all-orders.json',x=>x.files[BOOK].request.account_number='900010741'],
    ['main-all-orders.json',x=>x.times[BOOK]=now-270000],
    ['quotes.json',x=>x.files['quotes.json']=undefined],
    ['quotes.json',x=>x.files['quotes.json']={results:[],next:'more'}],
    ['quotes.json',x=>delete x.data.quotes.Y.venue_ask_time],
    ['quotes.json',x=>x.data.quotes.Y._fetchedAt='2026-12-07T15:00:00Z']
  ]){
    const {audit,ready}=run(t,mutate);
    assert.deepEqual(ready,[],file);
    assert.deepEqual(audit.missingFiles,[file],file);
    assert.equal(audit.coverageIncomplete,true,file);
    assert.equal(audit.rows[0].approvedQty,null);
    if(file==='apex-earnings.json')assert.equal(audit.rows[0].checks.earnings,'evidence');
  }
});

test('unknown range, valid blocks, moved prices and unavailable research are distinct',t=>{
  t.mock.method(Date,'now',()=>now);
  const gap=run(t,x=>delete x.data.quotes.Y);
  assert.deepEqual(gap.audit.missingFiles,['quotes.json']);
  assert.equal(gap.audit.skipped,0);
  assert.equal(gap.audit.coverageIncomplete,true);
  const blocked=run(t,x=>x.files['apex-earnings.json'].payload.data.results=[{symbol:'Y',report:{date:'2026-12-08'}}]);
  assert.deepEqual(blocked.ready,[]);
  assert.equal(blocked.audit.rows[0].checks.earnings,'block');
  assert.equal(blocked.audit.coverageIncomplete,false);
  const moved=run(t,x=>x.data.quotes.Y.ask_price='110.00');
  assert.deepEqual(moved.ready,[]);
  assert.equal(moved.audit.coverageIncomplete,false);
  const stale=run(t,x=>x.scan=selection('2026-11-30T13:00:00Z'));
  assert.equal(stale.audit.researchUnavailable,true);
  assert.equal(stale.audit.coverageIncomplete,false);
});

test('no apparent review pass or gap outside the regular market session',t=>{
  t.mock.method(Date,'now',()=>Date.parse('2026-12-07T21:00:00Z'));
  const {audit,ready}=run(t,x=>delete x.files['apex-tradability.json']);
  assert.deepEqual(ready,[]);
  assert.equal(audit.outsideSession,true);
  assert.deepEqual(audit.rows,[]);
  assert.equal(audit.coverageIncomplete,false);
  assert.deepEqual(audit.missingFiles,[]);
});

test('one missing unheld quote withholds the whole proposal and reports only the gap',t=>{
  t.mock.method(Date,'now',()=>now);
  const {audit,ready,x}=run(t,x=>{
    x.scan.top5.push({...x.scan.top5[0],sym:'Z'});
    x.scan.targets.Z=8;
    x.files['apex-earnings.json'].request.symbols.push('Z');
    x.files['apex-tradability.json'].data.results.push({...x.files['apex-tradability.json'].data.results[0],symbol:'Z'});
    x.files['main-all-orders-Z.json']={request:{account_number:'900000741',symbol:'Z'},payload:{data:{orders:[]}}};
  });
  assert.deepEqual(ready,[]);
  assert.deepEqual(x.data.main.apexChecks,{});
  assert.equal(audit.coverageIncomplete,true);
  assert.deepEqual(audit.missingFiles,['quotes.json']);
  assert.equal(audit.rows.length,2);
  assert.equal(audit.rows[1].inRange,false);
});

test('all-order page clocks bind the approval; stale or incomplete companion pages block it',t=>{
  t.mock.method(Date,'now',()=>now);
  const page=(x,age=120000,cursor='second')=>{
    x.files[BOOK].payload.data.next_cursor='second';
    x.files[BOOK.replace('.json','-page-002.json')]={request:{account_number:'900000741',symbol:'Y',cursor},payload:{data:{orders:[]}}};
    x.times[BOOK.replace('.json','-page-002.json')]=now-age;
  };
  const ok=run(t,x=>page(x));
  assert.equal(ok.ready.length,1);
  assert.equal(Date.parse(ok.x.data.main.apexChecks.Y.ordersAt),now-150000);
  assert.equal(Date.parse(ok.ready[0].until),now+150000);
  for(const mutate of [x=>page(x,270000),x=>page(x,120000,'wrong'),x=>page(x,-3000)]){
    const invalid=run(t,mutate);
    assert.deepEqual(invalid.ready,[]);
    assert.deepEqual(invalid.audit.missingFiles,['main-all-orders.json']);
  }
});

test('old GTC partial fills conflict by execution time, not creation or terminal state',t=>{
  t.mock.method(Date,'now',()=>now);
  const cancelled=(x,timestamp)=>{
    x.files[BOOK].payload.data.orders.push({id:'private-gtc',symbol:'Y',side:'buy',state:'cancelled',
      created_at:'2026-10-15T15:30:00Z',quantity:'5',cumulative_quantity:'2',executions:[{quantity:'2',timestamp}]});
  };
  const fresh=run(t,x=>cancelled(x,'2026-12-07T15:59:00Z'));
  assert.deepEqual(fresh.ready,[]);
  assert.equal(fresh.audit.rows[0].status,'conflict');
  assert.equal(fresh.audit.rows[0].checks.noConflict,'block');
  assert.equal(fresh.audit.coverageIncomplete,false);
  assert.ok(!JSON.stringify(fresh.audit).includes('private-gtc'));
  const past=run(t,x=>cancelled(x,'2026-11-15T15:59:00Z'));
  assert.equal(past.ready.length,1);
  const unknown=run(t,x=>cancelled(x,undefined));
  assert.deepEqual(unknown.ready,[]);
  assert.deepEqual(unknown.audit.missingFiles,['main-all-orders.json']);
});

test('local research without matching deployed bytes never qualifies',t=>{
  t.mock.method(Date,'now',()=>now);
  const {audit,ready,x}=run(t,x=>{x.mismatch=true;});
  assert.deepEqual(ready,[]);
  assert.equal(audit.researchUnavailable,true);
  assert.equal(audit.researchMatched,false);
  assert.deepEqual(x.data.main.apexChecks,{});
});

// Dec 24 2026: three refreshes in a row could not finish this check, and nothing said why.
const past=(id,extra)=>({id,side:'buy',symbol:'Z',type:'limit',price:'18.00',state:'confirmed',created_at:'2026-09-18T19:00:00Z',
  last_transaction_at:'2026-09-18T19:05:00Z',quantity:'10',cumulative_quantity:'0',executions:[],...extra});
const part={cumulative_quantity:'4',executions:[{quantity:'4',timestamp:'2026-09-18T19:05:00Z'}]};
test('an old voided or part-filled order in the full history no longer stops the whole check',t=>{
  t.mock.method(Date,'now',()=>now);
  const {audit,ready}=run(t,x=>x.files[BOOK].payload.data.orders=[past('a',{state:'voided',symbol:'Y'}),
    past('b',{state:'partially_filled_rest_cancelled',symbol:'Y',...part}),past('c',{state:'locate_failed',symbol:'Y'})]);
  assert.equal(ready.length,1);
  assert.deepEqual([audit.missingFiles,audit.unusable,audit.skipped],[[],[],0]);
  // A fill since the pick still blocks a second buy of the same name.
  const again=run(t,x=>x.files[BOOK].payload.data.orders=[past('d',{state:'partially_filled_rest_cancelled',symbol:'Y',
    price:'100.00',created_at:'2026-12-07T15:40:00Z',last_transaction_at:'2026-12-07T15:41:00Z',cumulative_quantity:'4',
    executions:[{quantity:'4',timestamp:'2026-12-07T15:41:00Z'}]})]);
  assert.deepEqual(again.ready,[]);
});

test('an unfinished check records the file and one fixed reason, for the log and for the app',t=>{
  t.mock.method(Date,'now',()=>now);
  for(const [change,file,why,cls] of [
    [x=>x.files[BOOK]=undefined,'main-all-orders','not saved','files'],
    [x=>x.files[BOOK].payload.data.orders=[past('a',{state:'inactive'})],'main-all-orders','an inactive order','account'],
    [x=>x.files[BOOK].payload.data.next_cursor='more','main-all-orders','unreadable or a page is missing','files'],
    [x=>x.files['apex-earnings.json'].request.symbols=['Z'],'apex-earnings','does not cover every pick','coverage'],
    [x=>x.times['portfolio.json']=now-400000,'portfolio','older than five minutes or outside market hours','timing'],
    // A pick in the quote reply whose last trade is past the window is timing, not a missing pick.
    [x=>x.data.quotes.Y.last_trade_at=new Date(now-400000).toISOString(),'quotes','older than five minutes or outside market hours','timing'],
    [x=>x.files['main-trades.json'].data.next_cursor='page2','main-trades','the three-month history is incomplete','files']
  ]){
    const {x,raw,audit,ready}=run(t,change);
    assert.deepEqual(ready,[],file);
    assert.equal(audit.skipped,1,file);
    assert.ok(audit.unusable.includes(file+'.json ('+why+')'),file+': '+audit.unusable.join(' '));
    assert.ok(x.data.main.apexDiagnostics.missing.includes(file));
    assert.deepEqual(reviewGaps(raw),audit.unusable);
    assert.doesNotMatch(JSON.stringify([audit.unusable,x.data.main.apexDiagnostics.missing]),/900000741|Z\b|18\.00/);
    // The public line carries the class and a count, and nothing the private lines name.
    const line=reviewCause(raw);
    assert.match(line,/^apex review cause: (?:(?:timing|files|coverage|account) \d{1,2}(?:, )?){1,4}$/,file);
    assert.ok(audit.causes[cls]>=1&&line.includes(cls+' '+audit.causes[cls]),file+': '+line);
    assert.doesNotMatch(line,/json|orders|portfolio|trades|earnings|inactive|900000741|\bY\b|\bZ\b/,file);
    // The file line names the reply with one fixed word. An order reason is only 'account'.
    const word={files:why==='not saved'?'not saved':why.startsWith('unreadable')?'unreadable':'incomplete history',
      coverage:'misses a pick',timing:'too old',account:'account'}[cls];
    const named=reviewCauseFiles(raw);
    assert.match(named,/^apex review files: /,file);
    assert.ok(named.includes(file+' ('+word+')'),file+': '+named);
    assert.doesNotMatch(named,/json|inactive|located|limit|900000741|\bY\b|\bZ\b|\d/,file);
  }
  // A finished check, a damaged audit or an unknown class says nothing in public.
  const fine=run(t);
  assert.equal(fine.audit.skipped,0);assert.deepEqual(fine.audit.causes,{});assert.equal(reviewCause(fine.raw),'');
  for(const bad of [{skipped:1},{skipped:1,causes:{timing:'2'}},{skipped:1,causes:{'main-all-orders.json':1}},{skipped:0,causes:{timing:1}},{skipped:1,causes:{account:0}}]){
    writeFileSync(join(fine.raw,'apex-review-private.json'),JSON.stringify(bad));
    assert.equal(reviewCause(fine.raw),'',JSON.stringify(bad));
  }
  writeFileSync(join(fine.raw,'apex-review-private.json'),JSON.stringify({skipped:4,causes:{account:1,timing:250,files:2,other:9}}));
  assert.equal(reviewCause(fine.raw),'apex review cause: timing 99, files 2, account 1');
  // Only exact items reach the file line, once each, and never without a cause line.
  writeFileSync(join(fine.raw,'apex-review-private.json'),JSON.stringify({skipped:2,causes:{files:1},
    causeFiles:['quotes (not saved)','quotes (not saved)','main-open-orders (an inactive order)','x (account 900000741)',7,'BUY 10 Y (not saved)','apex-earnings (misses a pick)']}));
  assert.equal(reviewCauseFiles(fine.raw),'apex review files: quotes (not saved), apex-earnings (misses a pick)');
  writeFileSync(join(fine.raw,'apex-review-private.json'),JSON.stringify({skipped:0,causes:{files:1},causeFiles:['quotes (not saved)']}));
  assert.equal(reviewCauseFiles(fine.raw),'');
  assert.equal(reviewCauseFiles(run(t).raw),'');
  // Only the exact printable shape reaches a log.
  const {raw}=run(t);
  writeFileSync(join(raw,'apex-review-private.json'),JSON.stringify({unusable:['quotes.json (not saved)','x.json (account 900000741)',7,'BUY 10 Y']}));
  assert.deepEqual(reviewGaps(raw),['quotes.json (not saved)']);
});

test('each pick is checked against its own short order history, never the whole account\'s',t=>{
  t.mock.method(Date,'now',()=>now);
  // The whole-account file alone no longer counts, and is not needed.
  const old=run(t,x=>{x.files['main-all-orders.json']={request:{account_number:'900000741'},payload:{data:{orders:[]}}};delete x.files[BOOK];});
  assert.deepEqual(old.ready,[]);
  assert.deepEqual(old.audit.missingFiles,['main-all-orders.json']);
  assert.ok(old.audit.unusable.includes('main-all-orders.json (not saved)'));
  // An order for another ticker inside the pick's history, or a history asked for another ticker, stops it.
  for(const change of [x=>x.files[BOOK].payload.data.orders=[past('z',{state:'cancelled'})],x=>x.files[BOOK].request.symbol='Z',
    x=>delete x.files[BOOK].request.symbol]){
    const {ready,audit}=run(t,change);
    assert.deepEqual(ready,[]);
    assert.deepEqual(audit.missingFiles,['main-all-orders.json']);
  }
  // The reply Robinhood gives for a ticker never traded, guide text included, is enough.
  const empty=run(t,x=>x.files[BOOK].payload={data:{orders:[]},guide:'For dollar-based orders describe in dollars.'});
  assert.equal(empty.ready.length,1);
  assert.deepEqual([empty.audit.missingFiles,empty.audit.skipped],[[],0]);
});

test('the check before the build names the same files and changes nothing',t=>{
  t.mock.method(Date,'now',()=>now);
  const {raw}=run(t);
  const before=readdirSync(raw).sort();
  assert.deepEqual(precheck(raw,['Y'],now),[]);
  // A second pick with nothing saved also lacks its own order history.
  assert.deepEqual(precheck(raw,['Y','W'],now).map(s=>s.split(' ')[0]).sort(),['apex-earnings.json','apex-tradability.json','main-all-orders.json','quotes.json']);
  rmSync(join(raw,BOOK));
  assert.deepEqual(precheck(raw,['Y'],now),['main-all-orders.json (not saved)']);
  assert.ok(precheck(raw,['Y'],now+400000).includes('portfolio.json (older than five minutes or outside market hours)'));
  assert.deepEqual(readdirSync(raw).sort(),before.filter(f=>f!==BOOK));
});
