// Code-run Apex review: every check is derived from saved raw broker files.
// Synthetic values only. Field names mirror real Robinhood responses.
import {selection,legacyPlans} from './apex-alert-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,utimesSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildPrivate} from './apex-ready.mjs';
import R from '../ui/apex-review.js';

test.beforeEach(t=>{
  const savedAccount=process.env.PF_ACCOUNT;
  process.env.PF_ACCOUNT='900000741';
  t.after(()=>{if(savedAccount==null)delete process.env.PF_ACCOUNT;else process.env.PF_ACCOUNT=savedAccount;});
});

const at='2026-12-07T16:00:00Z',now=Date.parse(at),saved=now-45000;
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
      'main-all-orders.json':{request:{account_number:'900000741'},payload:{data:{orders:[]}}},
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
    ['main-all-orders.json',x=>delete x.files['main-all-orders.json']],
    ['main-all-orders.json',x=>x.files['main-all-orders.json'].request.created_at_gte='2026-11-01'],
    ['main-all-orders.json',x=>x.files['main-all-orders.json'].request.account_number='900010741'],
    ['main-all-orders.json',x=>x.times['main-all-orders.json']=now-270000],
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
    x.files['main-all-orders.json'].payload.data.next_cursor='second';
    x.files['main-all-orders-page-002.json']={request:{account_number:'900000741',cursor},payload:{data:{orders:[]}}};
    x.times['main-all-orders-page-002.json']=now-age;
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
    x.files['main-all-orders.json'].payload.data.orders.push({id:'private-gtc',symbol:'Y',side:'buy',state:'cancelled',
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
