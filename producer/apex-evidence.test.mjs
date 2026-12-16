// Code-run Apex review: every check is derived from saved raw broker files.
// Synthetic values only. Field names mirror real Robinhood responses.
import {selection,legacyPlans} from './apex-alert-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,utimesSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildPrivate} from './apex-ready.mjs';
import {reviewMarker} from './snapshot-publish.mjs';
import {collect,pendingBuys,rows,FILES,WRITE_ALLOWANCE_MS} from './apex-evidence.mjs';
import R from '../ui/apex-review.js';
import A from '../ui/apex.js';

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
      'main-orders-incremental.json':{mode:'incremental',createdAtGte:'2026-11-23',payload:{data:{orders:[]}}},
      'apex-tradability.json':{data:{results:[{symbol:'Y',state:'active',tradeable:true,account_type_tradabilities:individual}]}},
      'apex-earnings.json':{request:{symbols:['Y'],days:14},payload:{data:{results:[]}}},
      'main-trades.json':{data:{account_number:'900000741',span:'3month',trades:[],next_cursor:''}},
      'agentic-trades.json':{data:{account_number:'900003900',span:'3month',trades:[],next_cursor:''}}},
    times:{}};
};
const order=(symbol,side,extra={})=>({symbol,side,type:'limit',state:'confirmed',quantity:'10.000000',
  cumulative_quantity:'0.000000',price:'100.000000',stop_price:null,dollar_based_amount:null,executions:[],...extra});
function run(t,mutate=()=>{}){
  const x=world(),raw=mkdtempSync(join(tmpdir(),'apex-code-'));
  t.after(()=>rmSync(raw,{recursive:true,force:true}));
  mutate(x);
  const all={'apex-live-v29.json':x.scan,'apex-targets.json':x.legacy,'positions.json':{data:{positions:x.positions}},...x.files};
  for(const [name,value] of Object.entries(all)){
    if(value===undefined)continue;
    writeFileSync(join(raw,name),JSON.stringify(value));
    const when=(x.times[name]??saved)/1000;
    utimesSync(join(raw,name),when,when);
  }
  buildPrivate(raw,join(raw,'apex-targets.json'),x.data,x.positions);
  const audit=JSON.parse(readFileSync(join(raw,'apex-review-private.json'),'utf8'));
  const ready=JSON.parse(readFileSync(join(raw,'apex-ready-private.json'),'utf8')).candidates;
  return {x,raw,audit,ready,marker:reviewMarker(raw)};
}

test('complete raw evidence yields one verified ticket with code-measured times and no reviewer file',t=>{
  t.mock.method(Date,'now',()=>now);
  const {x,raw,audit,ready,marker}=run(t);
  assert.equal(ready.length,1);
  assert.equal(ready[0].qty,20);assert.match(ready[0].message,/20 shares · limit \$100\.00/);
  assert.equal(marker,'apex review ok');
  assert.equal(audit.mode,'code');assert.deepEqual(audit.missingFiles,[]);assert.equal(audit.skipped,0);
  const a=x.data.main.apexChecks.Y;
  for(const k of R.checks)assert.equal(a[k],true,k);
  assert.equal(a.qty,20);assert.equal(a.ask,100);assert.equal(a.askAt,new Date(now).toISOString());
  // Read time is the save time less the write allowance. Completion is the build clock.
  assert.equal(Date.parse(a.accountAt),saved-WRITE_ALLOWANCE_MS);
  assert.equal(Date.parse(a.ordersAt),saved-WRITE_ALLOWANCE_MS);
  assert.equal(Date.parse(a.checkedAt),now);
  assert.equal(x.data.main.apexLiveChecks.Y.tradable,true);
  assert.ok(!readdirSync(raw).includes('apex-checks.json'));
  // The served approval ages out exactly as a reviewer row would.
  const row=x.scan.top5[0],v=R.review(row,x.scan.asOf,x.data,now);
  assert.equal(R.approval(x.scan,{...row,tradable:true,tradableAt:at},x.data,v,now+300000),null);
});

test('a raw file that was never saved is unfinished verification, never a block or a pass',t=>{
  t.mock.method(Date,'now',()=>now);
  for(const name of ['apex-tradability.json','apex-earnings.json','main-trades.json','agentic-trades.json','portfolio.json']){
    const {audit,ready,marker}=run(t,x=>x.files[name]=undefined);
    assert.deepEqual(ready,[],name);
    assert.equal(audit.rows[0].status,'evidence',name);
    assert.ok(audit.missingFiles.includes(name));
    assert.equal(audit.skipped,1,name);assert.equal(marker,'apex review skipped 1',name);
    assert.deepEqual(audit.reasons.missing,{evidence:1});
  }
  // Order coverage keeps its existing code.
  const open=run(t,x=>x.files['main-open-orders.json']=undefined);
  assert.deepEqual(open.ready,[]);assert.equal(open.audit.rows[0].status,'open');assert.equal(open.audit.skipped,1);
});

test('unusable, mislabeled, paged, future or old evidence never passes',t=>{
  t.mock.method(Date,'now',()=>now);
  const gap=[
    x=>x.files['apex-earnings.json']={data:{results:[]}},                       // no saved request
    x=>x.files['apex-earnings.json'].request.symbols=['Z'],                     // another name was asked
    x=>x.files['apex-earnings.json'].request.days=3,                            // window too short
    x=>x.files['apex-earnings.json'].request.start_date='2026-12-20',           // window does not start today
    x=>x.files['apex-earnings.json'].payload.data.next='more',
    x=>x.files['apex-tradability.json']={isError:true,content:[{type:'text',text:'denied'}]},
    x=>x.files['apex-tradability.json'].data.results.push({...x.files['apex-tradability.json'].data.results[0]}),
    x=>x.files['portfolio.json'].data.buying_power={buying_power:'n/a'},
    x=>x.files['main-trades.json'].data.account_number='900003900',            // wrong account echoed
    x=>x.files['main-trades.json'].data.next_cursor='page2',
    x=>x.files['agentic-trades.json'].data.account_number='900000741',
    x=>x.times['portfolio.json']=now+60000,                                     // saved "in the future"
    x=>x.times['apex-tradability.json']=now+60000,
    x=>delete x.data.quotes.Y.ask_price,
    x=>delete x.data.quotes.Y.venue_ask_time,
    x=>x.data.quotes.Y.state='halted',
    x=>delete x.data.agentic,
  ];
  for(const m of gap){
    const {audit,ready}=run(t,m);
    assert.deepEqual(ready,[],String(m));
    assert.equal(audit.rows[0].status,'evidence',String(m));assert.equal(audit.skipped,1,String(m));
  }
  // A position row naming another account stops the whole review, as before.
  const other=run(t,x=>x.positions[0].account_number='900003900');
  assert.deepEqual(other.ready,[]);assert.equal(other.audit.rows[0].status,'account');assert.equal(other.audit.skipped,1);
  // Evidence older than five minutes is stale, exactly as before. Still a gap.
  for(const m of [x=>x.times['positions.json']=now-300000,x=>x.times['main-open-orders.json']=now-300000,
    x=>x.data.quotes.Y.venue_ask_time='2026-12-07T15:54:59Z']){
    const {audit,ready}=run(t,m);
    assert.deepEqual(ready,[],String(m));
    assert.equal(audit.rows[0].status,'stale',String(m));assert.equal(audit.skipped,1);
  }
});

test('a restriction the evidence actually shows is a recorded block with its own reason',t=>{
  t.mock.method(Date,'now',()=>now);
  const soon={symbol:'Y',year:2027,quarter:1,eps:{estimate:'1.00',actual:null},report:{date:'2026-12-08',timing:'pm',verified:true}};
  for(const [m,code] of [
    [x=>x.files['portfolio.json'].data.buying_power.buying_power='1999.99','buyingPower'],
    // Resting buys in other names commit cash and exposure first.
    [x=>x.files['main-open-orders.json'].data.orders.push(order('Z','buy',{quantity:'40.000000',cumulative_quantity:'5.000000'})),'buyingPower'],
    [x=>{x.files['portfolio.json'].data.buying_power.buying_power='50000';
      x.files['main-open-orders.json'].data.orders.push(order('Z','buy',{quantity:'120.000000'}));},'exposure'],
    [x=>x.files['apex-earnings.json'].payload.data.results.push(soon),'earnings'],
    [x=>x.files['apex-earnings.json'].payload.data.results.push({...soon,report:{date:'soon'}}),'earnings'],
    [x=>x.data.agentic.recentLosses.push({sym:'Y',date:'2026-12-01',account:'main'}),'wash'],
    [x=>x.files['main-open-orders.json'].data.orders.push(order('Y','buy')),'conflict'],
    [x=>x.data.quotes.Y.ask_price='100.010000','ask'],
    [x=>x.files['apex-tradability.json'].data.results[0].tradeable=false,'nobuy'],
    [x=>x.files['apex-tradability.json'].data.results[0].account_type_tradabilities=[],'nobuy'],
    [x=>x.files['apex-tradability.json'].data.results[0].internal_halt_reason='review','nobuy'],
  ]){
    const {audit,ready,marker}=run(t,m);
    assert.deepEqual(ready,[],code);
    assert.equal(audit.rows[0].status,code);assert.equal(audit.skipped,0,code);assert.equal(marker,'apex review ok',code);
  }
  // A reported quarter and a later report do not block.
  const later=run(t,x=>x.files['apex-earnings.json'].payload.data.results.push(
    {...soon,eps:{actual:'1.10'}},{...soon,report:{date:'2026-12-21'}}));
  assert.equal(later.ready.length,1);
  // A sell resting in the same name, or a buy resting elsewhere that fits, changes nothing.
  const fits=run(t,x=>x.files['main-open-orders.json'].data.orders.push(order('Y','sell'),order('Z','buy')));
  assert.equal(fits.ready.length,1);
});

test('withdrawal is the only thesis input, and a reviewer file may carry it without rows',t=>{
  t.mock.method(Date,'now',()=>now);
  const {x,audit,ready}=run(t,x=>x.files['apex-checks.json']={schema:1,scan:x.scan.asOf,withdrawn:['Y'],instruments:{},rows:[]});
  assert.deepEqual(ready,[]);assert.deepEqual(x.data.main.apexPaused.names,['Y']);
  assert.equal(audit.mode,'code');assert.equal(audit.skipped,0);
  const base={ev:{accountAt:saved,ordersAt:saved,account:true,buyingPower:5000,tradable:{Y:true},earnings:{Y:true},trades:true},
    scan:x.scan,cfg:{levels:{Y:{...x.scan.top5[0]}}},st:{equity:10000,exposure:6000,lev:.6,positions:[]},out:[],sizes:{Y:20},
    pending:[],conflict:()=>false,data:x.data,paused:new Set(),now};
  assert.equal(rows(base).rows[0].thesis,true);
  assert.equal(rows({...base,paused:new Set(['Y'])}).rows[0].thesis,false);
  assert.equal(rows({...base,scan:{...x.scan,withdrawn:['Y']}}).rows[0].thesis,false);
  // Protective exits come first.
  assert.equal(rows({...base,out:[{kind:'risk'}]}).rows[0].exits,false);
  assert.equal(rows({...base,out:[{kind:'lev'}],st:{...base.st,lev:A.C.LEV_CAP+.01}}).rows[0].exits,false);
  assert.equal(rows({...base,out:[{kind:'lev'},{kind:'review'}]}).rows[0].exits,true);
  // Per-name cap counts shares already held.
  assert.equal(rows({...base,st:{...base.st,positions:[{symbol:'Y',qty:1,px:100}]}}).rows[0].exposure,false);
});

test('code never approves a breakout, and reviewer rows still take the reviewer path',t=>{
  t.mock.method(Date,'now',()=>now);
  const breakout=run(t,x=>{const r=x.scan.top5[0];r.orderType='stop_limit';r.setup='A';r.trigger=null;});
  // Without a verified trigger the selection stays watch-only, as on the reviewer path.
  assert.deepEqual(breakout.ready,[]);assert.equal(breakout.audit.rows[0].status,'nobuy');
  const a=x=>({...x.scan.top5[0],symbol:'Y',book:'Apex',version:x.scan.rulesVersion,scan:x.scan.asOf,qty:20,ask:100,
    askAt:at,ordersAt:at,accountAt:at,checkedAt:at,...Object.fromEntries(R.checks.map(k=>[k,true]))});
  const hand=run(t,x=>{for(const k of ['apex-tradability.json','apex-earnings.json'])x.files[k]=undefined;
    x.files['apex-checks.json']={schema:1,scan:x.scan.asOf,withdrawn:[],rows:[a(x)],
      instruments:{Y:{source:'Robinhood',scan:x.scan.asOf,tradable:true,tradableAt:at}}};});
  assert.equal(hand.ready.length,1);assert.equal(hand.audit.mode,'reviewer');assert.deepEqual(hand.audit.missingFiles,[]);
});

test('resting buy commitments are bounded or unknown, never assumed zero',()=>{
  assert.equal(pendingBuys([]),0);
  assert.equal(pendingBuys([order('Z','sell'),order('Z','buy',{quantity:'10',cumulative_quantity:'4',price:'50'})]),300);
  assert.equal(pendingBuys([order('Z','buy',{type:'market',price:null,stop_price:'20.5',quantity:'2'})]),41);
  assert.equal(pendingBuys([order('Z','buy',{quantity:null,price:null,dollar_based_amount:{amount:'250.00'}})]),250);
  assert.equal(pendingBuys([order('Z','buy',{type:'market',price:null})]),null);
});

test('collect reads envelopes and wrappers, and reports only file names',t=>{
  const x=world(),raw=mkdtempSync(join(tmpdir(),'apex-collect-'));
  t.after(()=>rmSync(raw,{recursive:true,force:true}));
  x.files['positions.json']={content:[{type:'text',text:JSON.stringify({data:{positions:x.positions}})}]};
  x.files['apex-tradability.json']={request:{symbols:['Y']},payload:x.files['apex-tradability.json']};
  for(const [name,value] of Object.entries(x.files))writeFileSync(join(raw,name),JSON.stringify(value));
  rmSync(join(raw,'agentic-trades.json'));
  const ev=collect(raw,['Y','Q'],Date.now()+1000);
  assert.equal(ev.account,true);assert.equal(ev.buyingPower,5000);assert.deepEqual(ev.tradable,{Y:true});
  assert.deepEqual(ev.earnings,{Y:true});assert.equal(ev.trades,false);
  assert.deepEqual(ev.missing,['agentic-trades.json']);
  assert.ok(Object.values(FILES).every(f=>/^[a-z-]+\.json$/.test(f)));
});
