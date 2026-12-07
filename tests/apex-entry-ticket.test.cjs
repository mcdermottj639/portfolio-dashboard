const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../ui/apex.js');
const { classify } = require('../ui/apex-entry.js');

const asOf = '2026-12-07T07:13:00-05:00';
const stamp = '2026-12-07T15:54:00Z';
const st = A.state({ positions:[{symbol:'IREN',qty:500,px:20,avg:20}], cash:10000 });
const esc = s => String(s).replaceAll('<','&lt;').replaceAll('>','&gt;');
function view(quote, { orderType='limit', priorClose=null, fresh=true, now=stamp }={}) {
  return { ...classify({ limit:100, target:120, quote, priorClose, orderType, asOf, now, fresh }),
    priorClose, quote:fresh ? quote : null, quoteAsOf:fresh ? stamp : null };
}
function fixture(reviews={}, opts={}) {
  const names = Object.keys(reviews).length ? Object.keys(reviews) : ['ABC'];
  const cfg = { ...A.DEFAULT_CFG, themeCap:false, researchReady:true, researchAsOf:asOf, snapAgeMin:4,
    targets:Object.fromEntries(names.map(sym => [sym,10])),
    levels:Object.fromEntries(names.map(sym => [sym, { orderType:'limit', trigger:100, limit:100, tp1:120, stop:90, stopBasis:'swing low' }])),
    entryReviews:reviews, ...opts };
  const out = A.rules(st,{ cfg, smaMap:{}, earningsMap:{} });
  const T = A.ticket(st,out,cfg);
  const html = A.ticketHtml(T,esc);
  const lines = A.bookLines(st,out,cfg);
  const prompt = A.portfolioPrompt(st,out,cfg,{ rows:[{sym:'UNVERIFIED',trigger:12,tp1:20}] });
  return { T,html,lines,prompt };
}

test('retain research sizing but exclude unverified prices from Confirm', () => {
  const { T,html,lines,prompt } = fixture({
    DEEP:view(115), CLOSE:view(102), TOUCH:view(100), PRIOR:view(103,{priorClose:115}), UNKNOWN:view(130,{fresh:false})
  });
  const bare = fixture({DEEP:null,CLOSE:null,TOUCH:null,PRIOR:null,UNKNOWN:null});
  const actions = rows => rows.map(r => [r.side,r.sym,r.qty,r.px]);
  assert.deepEqual(actions(lines),actions(bare.lines));
  assert.deepEqual(T.buys.map(b => b.group),['deep','waiting','near','deep','unknown']);
  assert.ok(T.buys.every(b => !b.placed && b.orderType==='limit'));
  assert.equal((html.match(/data-apex-entry="deep"/g)||[]).length,2);
  assert.match(html,/Quote \$115.00 · 13.0% drop to limit/);
  assert.match(html,/10:54 AM ET/);
  assert.match(html,/Prior close \$115.00 · limit 13.0% below close/);
  assert.match(html,/Quote missing or stale/);
  assert.match(html,/session 5 close 2026-12-11 ET/);
  assert.doesNotMatch(html,/\$130.00|undefined|NaN/);
  assert.match(prompt,/verify duration and expiry/);
  assert.doesNotMatch(prompt,/^• BUY/m);
  assert.doesNotMatch(prompt,/UNVERIFIED/);
});

test('trigger conditions stay visible even below the limit or without a quote', () => {
  const levels = { ABC:{ orderType:'stop_limit',trigger:99,limit:100,tp1:120,stop:90,stopBasis:'swing low' } };
  for (const q of [view(98,{orderType:'stop_limit'}),null]) {
    const {T,html} = fixture({ABC:q},{levels});
    assert.equal(T.buys[0].group,'conditional');
    assert.match(html,/Conditional · verify trigger/);
    assert.match(html,/Verify trigger \$99.00/);
    assert.doesNotMatch(html,/At or below limit · check execution/);
  }
});

test('target, stop and session five flag review without alleging a fill or changing the limit', () => {
  const due = view(null,{fresh:false,now:'2026-12-11T21:00:00Z'});
  const {T,html} = fixture({TARGET:view(120),STOP:view(90),DUE:due});
  assert.ok(T.buys.every(b => b.group==='review' && b.entry===100 && !b.placed));
  assert.match(html,/Quote reached target/);
  assert.match(html,/Quote at or below stop/);
  assert.match(html,/Review due · session 5 close 2026-12-11 ET/);
  assert.match(fixture({ABC:{calendarUnavailable:true}}).html,/Refresh exchange calendar/);
});

test('open orders show review even while folded, filled buys suppress the unfilled cue', () => {
  const placedBuys = { asOf:stamp, bySym:{ OPEN:{at:stamp,state:'open'}, DONE:{at:stamp,state:'filled'} } };
  const {html} = fixture({OPEN:view(126),DONE:view(126)},{placedBuys});
  assert.match(html,/data-apex-placed-fold="buy"/);
  assert.match(html,/Review OPEN<\/span>/);
  assert.equal((html.match(/Quote reached target/g)||[]).length,1);
  assert.match(html,/>Filled<\/span>/);
  assert.doesNotMatch(html,/Nothing to do/);
});

test('only published alternatives appear, with no order row, broker link or Confirm substitution', () => {
  const alt = {sym:'OTHER',rank:1,limit:100,target:120,stop:90,review:view(112)};
  const {T,html,prompt} = fixture({ABC:view(102)},{alternatives:[alt]});
  assert.equal(T.alternatives[0].group,'deep');
  assert.match(html,/Alternatives · review only/);
  assert.match(html,/#1 OTHER/);
  assert.doesNotMatch(html,/data-apex-ticket-row="OTHER"|stocks\/OTHER/);
  assert.doesNotMatch(prompt,/OTHER|UNVERIFIED/);
  assert.match(fixture().html,/verified list unavailable/);
  assert.match(fixture({},{alternatives:[]}).html,/No alternatives cleared the scan and current checks/);
  const stale = fixture({},{researchReady:false,alternatives:[alt]});
  assert.equal(stale.T.alternatives,null);
  assert.doesNotMatch(stale.html,/data-apex-alternatives|OTHER/);
  const unsafe = fixture({},{alternatives:[{...alt,sym:'<script>'}]});
  assert.doesNotMatch(unsafe.html,/<script>/);
});

test('stale scan keeps a short pause, dated levels and missing held research in view', () => {
  const account = A.state({positions:['IREN','OLD','MISS'].map(symbol => ({symbol,qty:6,avg:80,px:100})), cash:20000});
  const cfg = {...A.DEFAULT_CFG, researchReady:false, researchAsOf:asOf, researchStatus:{state:'stale',reason:'Detailed reason'},
    targets:{}, levels:{MISS:{stop:75,tp1:170}}, exitLevels:{OLD:{stop:90,tp1:120}}};
  const T = A.ticket(account,[],cfg), html = A.ticketHtml(T,esc);
  assert.deepEqual(T.stops.map(r => r.sym),['OLD','MISS']);
  assert.equal(T.stops[1].stop,null);
  assert.equal(T.stops[1].tp1,null);
  const [visible,details] = html.split('<details class="at-scan" data-apex-scan-details>');
  assert.match(visible,/New buys paused · scan overdue/);
  assert.match(visible,/Verify levels · Dec 7, 2026/);
  assert.match(visible,/Check levels/);
  assert.doesNotMatch(visible,/Detailed reason|\$75.00|\$170.00|IREN/);
  assert.match(details,/<summary>Scan details<\/summary>[\s\S]*data-apex-ticket-empty>Detailed reason/);
});

test('a smaller recorded stop stays flagged in the fold even at the planned price', () => {
  const account = A.state({positions:[{symbol:'PART',qty:10,avg:80,px:100}],cash:20000});
  const cfg = {...A.DEFAULT_CFG, researchReady:true, researchAsOf:asOf, targets:{},
    exitLevels:{PART:{stop:90,tp1:120}},
    openOrders:{asOf:stamp,bySym:{PART:{stop:90,stopQty:3,limit:120,limitQty:10}}}};
  const T = A.ticket(account,[],cfg), html = A.ticketHtml(T,esc);
  assert.match(html,/1 on file[\s\S]*Review PART<\/span>[\s\S]*data-apex-ticket-row="PART"/);
  assert.match(html,/Check mismatch/);
  assert.match(html,/stop \$90.00 \(3 sh\) · limit \$120.00 \(10 sh\)/);
  assert.doesNotMatch(html,/protected|Nothing to do|✓ Placed/);
  assert.equal(A.bookLines(account,[],cfg).length,0);
});

test('sell summary shows the actual proposed limit and full exit prices, never the last as a sell price', () => {
  const account = A.state({positions:[{symbol:'SALE',qty:5,avg:800,px:2345}],cash:20000});
  const cfg = {...A.DEFAULT_CFG, researchReady:true, researchAsOf:asOf, snapAgeMin:3, targets:{},
    exitLevels:{SALE:{stop:1987.43,tp1:3456.78}}};
  const out = [{kind:'risk',title:'Sell review',ticket:{side:'sell',sym:'SALE',qty:5,px:2311.25}}];
  const html = A.ticketHtml(A.ticket(account,out,cfg),esc);
  const summary = html.split('data-apex-ticket-row="SALE"')[1].split('</summary>')[0];
  assert.match(summary,/Sell limit<\/span><b>\$2,311.25/);
  assert.match(summary,/Stop<\/span><b>\$1,987.43/);
  assert.match(summary,/Take-profit<\/span><b>\$3,456.78/);
  assert.doesNotMatch(summary,/2,345/);
  assert.doesNotMatch(html,/text-overflow:ellipsis/);
});

test('only a fresh in-range observation enters actions, never a watch or existing order',()=>{
 const levels={ABC:{orderType:'limit',trigger:100,limit:100,tp1:120,stop:90,stopBasis:'swing low',tradable:true}};
 const check=(q,opts={})=>fixture({ABC:{...view(q),sessionOpen:true}}, {levels,...opts});
 for(const q of [101,100.001,90,80,120,null]){
   const x=check(q);
   assert.doesNotMatch(x.prompt,/^• BUY/m);
   assert.match(x.html,/data-apex-watch="ABC"|data-apex-paused/);
   assert.doesNotMatch(x.html,/data-apex-ticket-qty/);
 }
 for(const q of [100,99]){
   const pending=check(q);
   assert.doesNotMatch(pending.prompt,/^• BUY/m);
   const approval={qty:pending.lines[0].qty,until:Date.now()+60000,ask:q,checkedAt:stamp};
   const passed=check(q,{entryReviews:{ABC:{...view(q),sessionOpen:true,approval}}});
   assert.match(passed.prompt,/^• BUY/m);
   assert.match(passed.html,/Ready to act · 1/);
 }
 for(const opts of [{snapAgeMin:200},{researchReady:false},{placedBuys:{bySym:{ABC:{at:stamp,state:'open'}}}},
   {entryReviews:{ABC:{...view(99),sessionOpen:false}}},{entryReviews:{ABC:{...view(99),sessionOpen:true,reviewDue:true}}}]){
   assert.doesNotMatch(check(99,opts).prompt,/^• BUY/m);
 }
});
