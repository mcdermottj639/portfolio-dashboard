const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../ui/experience-model.js');

// Missing quotes must not look like zero-return observations; margin weights are not capped.
const data={generatedAt:'2026-09-16T15:00:00Z',quotes:{A:{previous_close:90}},agentic:{equity:1000,cash:100,positions:[{symbol:'A',qty:5,px:100,value:500},{symbol:'B',qty:2,px:200,value:400}]}};
const before=JSON.stringify(data);
const ag=M.snapshot(data,null,'agentic');
assert.equal(ag.day,50); assert.equal(ag.dayCoverage,1); assert.equal(ag.partialDay,true);
assert.equal(ag.positions[1].day,null); assert.equal(ag.equity,1000);
assert.equal(JSON.stringify(data),before,'read-only model must not mutate producer state');
assert.equal(M.snapshot({},null,'agentic').equity,null);
assert.equal(M.snapshot({},null,'main').available,false);
const main=M.snapshot({}, {stats:{totalVal:500,cashVal:-500},enriched:[{symbol:'A',qty:10,px:100,val:1000,dayP:null,dayD:0}]},'main');
assert.equal(main.equity,500);assert.equal(main.cash,-500);assert.equal(main.day,null);
for(const v of [null,undefined,'',false,NaN,Infinity])assert.equal(M.number(v),null);
assert.equal(M.number(0),0);
assert.equal(M.age('invalid'),null);
assert.equal(M.age('2026-09-17',Date.parse('2026-09-16')),null);
assert.equal(M.age('2026-09-16T14:00:00Z',Date.parse('2026-09-16T15:00:00Z')),60);
// Cash-flow changes remain visible as account value; invalid/duplicate observations cannot
// create spurious chart points. Account selection must never borrow the other account's history.
const histories={main:{equityHistory:[{t:'2026-09-02',equity:1200},{t:'bad',equity:8},{t:'2026-09-01',equity:1000},{t:'2026-09-02',equity:1500},{t:'2026-09-03',equity:null}]},agentic:{equityHistory:[{t:'2026-09-01',equity:50}]}};
assert.deepEqual(M.valueHistory(histories,'main').map(p=>p.equity),[1000,1500]);
assert.deepEqual(M.valueHistory(histories,'agentic').map(p=>p.equity),[50]);
assert.deepEqual(M.valueHistory({},'main'),[]);
const groups=M.composition([{symbol:'A',value:800},{symbol:'B',value:100},{symbol:'C',value:50},{symbol:'D',value:50},{symbol:'X',value:null}]);
assert.deepEqual(groups.map(p=>[p.label,p.share]),[['A',80],['B',10],['C',5],['Other',5]]);
assert.deepEqual(M.composition([]),[]);
assert.deepEqual(M.breadth([{day:null},{day:0},{day:2},{day:-1},{}]),{up:1,down:1,flat:1,missing:2});
// v255: What if? removed (Jack, Nov 18 2026); the model no longer exports scenario().
assert.equal(M.scenario,undefined);
const evidence=M.evidence({research:{evidence:{A:{quality:{evidence:[{claim:'untrusted',source:'javascript:alert(1)'},{claim:'file source',source:'https://example.com/filing',asOf:'2026-09-15'}]}}}}},'A');
assert.equal(evidence[0].href,null);assert.equal(evidence[1].href,'https://example.com/filing');
const root=path.join(__dirname,'..'),html=fs.readFileSync(path.join(root,'index.html'),'utf8');
for(const id of ['page-portfolio','page-picks','page-markets','page-options','page-analyze','app','agentic-app','picks-app','plan-agentic-app'])assert.ok(html.includes('id="'+id+'"'),'preserve '+id);
for(const key of ['snapshot','holdings','performance','heatmap','risk','allocation','income','technicals','fundamentals','smalls','flow','rebalance-log'])assert.ok(html.includes('data-sec="'+key+'"'),'preserve '+key);
for(const script of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)){
  if(!script[0].includes('application/json'))new Function(script[1]);
}
new Function(fs.readFileSync(path.join(root,'ui/experience.js'),'utf8'));
const experience=fs.readFileSync(path.join(root,'ui/experience.js'),'utf8');
// Navigation B (Jack, Nov 17 2026) supersedes the five-area labels Today / Portfolio / Research / Signals / Activity.
// Areas are Today / Apex / Agentic / Research / More; account-scoped routes live in Apex (pf_acct main) or Agentic (agentic).
for(const route of ['technicals','fundamentals','flow']){
  assert.match(experience,new RegExp(route+": \\{area:'apex', scoped:true, hidden:true"),'account area owns '+route);
}
assert.match(experience,/const defaults = \{today:'today',apex:'accounts',agentic:'accounts',research:'markets',more:'decisions'\}/,'five areas, in order, with their defaults');
const routeIds=[...experience.matchAll(/^    (\w+): \{area:'(\w+)'/gm)].map(m=>m[1]);
assert.deepEqual(routeIds.slice().sort(),['accounts','acctresearch','activity','analyze','apexpaper','decisions','flow','fundamentals','heatmap','holdings','income','log','markets','options','performance','plan','predictions','risk','screens','smartmoney','technicals','today'],'the Navigation B route ids are kept (v255 removed What if?, scenario), plus apexpaper (v244) and acctresearch (v253: the account research tab)');
assert.match(experience,/    acctresearch: \{area:'apex', scoped:true, hidden:true, label:'Research', tab:'picks'\}/,'the account research tab is the plan page, account-scoped');
// v244: the Apex v2.9 paper page is an Apex-only route (not account-scoped, pinned to the self-directed account, never the area's remembered route).
assert.match(experience,/    apexpaper: \{area:'apex', account:'main', transient:true, label:'Apex Simulation', tab:'apexpaper'\}/);
assert.ok(html.includes('id="page-apexpaper"')&&html.includes('id="apexpaper-app"'),'paper research page container');
assert.equal(require('../ui/journey.js').pageRoute('#view=scenario'),null,'v255: an old What if? link opens the default page');
for(const id of routeIds)assert.match(require('../ui/journey.js').pageRoute('#view='+id)||'',new RegExp('^'+id+'$'),'journey admits #view='+id);
for(const route of ['plan','accounts','holdings','performance','heatmap','risk','income','technicals','fundamentals','flow'])assert.match(experience,new RegExp('    '+route+": \\{area:'apex', scoped:true"),route+' is account-scoped');
for(const route of ['markets','screens','analyze','smartmoney','predictions'])assert.match(experience,new RegExp('    '+route+": \\{area:'research'"),route+' is in Research');
for(const route of ['decisions','activity'])assert.match(experience,new RegExp('    '+route+": \\{area:'more'"),route+' is in More');
assert.match(experience,/    options: \{area:'research', label:'Options', tab:'options'\}/,'v279: Options lives in Research');
assert.match(experience,/    log: \{area:'apex', scoped:true, hidden:true, label:'Rebalance log', tab:'portfolio', section:'rebalance-log'\}/,'v278: the Rebalance log is an account Overview section, not a More chip');
assert.match(experience,/areaOf = \(key, acct\)/);assert.match(experience,/accountArea = \{main:'apex',agentic:'agentic'\}/);
assert.match(experience,/area==='apex'\?'main':area==='agentic'\?'agentic':undefined/,'Apex always selects the self-directed account, Agentic the agentic one');
const version=html.match(/APP_VERSION='v(\d+)'/)[1];
const sw=fs.readFileSync(path.join(root,'sw.js'),'utf8');assert.ok(sw.includes("'pf-v"+version+"'"));
for(const asset of ['experience.css','experience-model.js','experience.js','sd-rules.js','apex-paper.js','apex-paper.css']){
  assert.ok(html.includes('ui/'+asset+'?v='+version));assert.ok(sw.includes('ui/'+asset+'?v='+version));
}
assert.doesNotMatch(experience,/01 \/ What moved|02 \/ Where|03 \/ Your next/);
assert.match(experience,/class="ex-cta"/);
assert.match(experience,/ex-div-left/);
assert.match(experience,/Open the plan/);
assert.match(experience,/No active ticket/);assert.doesNotMatch(experience,/None in flight/);
assert.match(experience,/d\?\.agentic\?\.lastTicket/,'Activity uses separately published finished-ticket history');
assert.match(experience,/decisionEvents=history.length\?\[\]:decisions/,'Activity falls back to the decision ledger without inventing ticket stages');
assert.match(experience,/not independent proof of broker fills/,'historical ticket stages keep the execution-evidence caveat');
assert.match(experience,/Not in this app/);
assert.doesNotMatch(experience,/Not connected/);
const css=fs.readFileSync(path.join(root,'ui/experience.css'),'utf8');
assert.match(css,/\.ex-brief-hero\{display:grid/);
assert.match(css,/\.ex-ring\{width:112px/);
assert.match(css,/\.ex-cta\{display:block/);
// Workspace stamps: full date + time + AM/PM + ET from the same toLocaleString options as Today/journey; a day-only source shows no invented time; no source = omitted.
assert.deepEqual(M.stamp('2026-11-17T14:41:00Z'),{text:'Nov 17, 9:41 AM ET',dateOnly:false});
assert.match(M.stamp('2026-07-04T22:05:00Z').text,/^Jul 4, 6:05 PM ET$/);
assert.deepEqual(M.stamp('2026-11-11'),{text:'Nov 11',dateOnly:true});
assert.equal(M.heldStamp({levelsSetAt:'2026-12-01',asOf:'2026-12-07'},'2026-12-08'),'Levels set Dec 1');
assert.equal(M.heldStamp({asOf:'2026-12-07'},'2026-12-08'),'Held record Dec 7');
assert.equal(M.heldStamp({},'2026-12-08'),'Held file Dec 8');
assert.equal(M.heldStamp({},null),'Held date unavailable');
assert.equal(M.stamp('garbage'),null);assert.equal(M.stamp(null),null);
{const now=Date.parse('2026-11-17T17:00:00Z');
 const d={generatedAt:'2026-11-17T14:41:00Z',picks:{ts:'2026-11-16'},agentic:{target:{asOf:'2026-11-01'}}};
 const mainS=M.freshnessStamps(d,'main',{now,apexTarget:{asOf:'2026-11-17T12:00:00Z'}});
 assert.deepEqual(mainS.map(x=>x.key),['research','scan'],'no Account stamp: the freshness bar is the one account time');assert.equal(mainS[0].text,'Nov 17, 7:00 AM ET');assert.equal(mainS[1].dateOnly,true);
 const agS=M.freshnessStamps(d,'agentic',{now});assert.deepEqual(agS.map(x=>x.key),['research'],'Agentic has no Last scan and no Account stamp');assert.equal(agS[0].state,'stale','a target older than the 14-day cycle is stale');
 assert.equal(M.freshnessStamps({agentic:{target:{asOf:'2026-11-08'}}},'agentic',{now})[0].state,'ok','9 days into the 14-day cycle is not stale (v255)');
 assert.equal(M.researchCycle('2026-11-08',now).text,'9 days into the 14-day cycle');assert.equal(M.researchCycle('2026-11-01',now).text,'16 days old · 2 days past the 14-day cycle');assert.equal(M.researchCycle('2026-11-01',now).overdue,true);assert.equal(M.researchCycle(null,now),null);
 assert.deepEqual(M.freshnessStamps({generatedAt:'2026-11-17T10:00:00Z'},'main',{now}),[],'the account time is never a workspace stamp');
 assert.deepEqual(M.freshnessStamps({},'main',{now}),[],'no sources, no stamps');}
// Ages are New York calendar days, so the hour never adds or hides one.
{const midday=Date.parse('2026-11-17T18:00:00Z'), evening=Date.parse('2026-11-18T01:00:00Z');
 for(const now of [midday,evening]){
  const scan=ts=>M.freshnessStamps({picks:{ts}},'main',{now})[0].state, target=asOf=>M.freshnessStamps({agentic:{target:{asOf}}},'agentic',{now})[0].state;
  assert.equal(scan('2026-11-16'),'ok','yesterday is one day old');assert.equal(scan('2026-11-15'),'stale');
  assert.equal(target('2026-11-03'),'ok','day 14 is inside the cycle');assert.equal(target('2026-11-02'),'stale');
  assert.equal(M.researchCycle('2026-11-08',now).days,9);assert.equal(M.researchCycle('2026-11-03',now).overdue,false);}}
console.log('PASS: display models, missing data, source links, preserved destinations, script syntax, cache versions, today brief visuals');


/* Agentic history stays compact while all recorded decisions remain accessible. */
{
 const vm=require('node:vm');
 const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
 const from=html.indexOf('const AG_LOG_DAYS=4;'),to=html.indexOf('/* Sleeve attribution',from);
 assert.ok(from>0&&to>from,'Agentic log renderer present');
 const src=html.slice(from,to);
 const run=(dates)=>{
   const el={innerHTML:'',querySelector:()=>null};
   const decisions=dates.map((day,i)=>({
     date:'2026-11-'+String(day).padStart(2,'0'),kind:'deploy',
     trades:[{side:'BUY',sym:'TEST'+i}],grade:{verdict:'open',daysSince:i,buyReturnPct:1,alpha:0}
   }));
   const context={window:{__DATA:{agentic:{decisions:{gradingVersion:2,decisions,stats:{},byModelVersion:{}}}}},
     document:{getElementById:id=>id==='agentic-log-content'?el:null},
     agSkillMeter:()=>'',decBuyStrip:()=>'',decMarkStrip:()=>'',agSleeveStrip:()=>'',fmt:(n,p=1)=>Number(n).toFixed(p),
     agEsc:x=>String(x)};
   vm.runInNewContext(src+'\nrenderAgenticLog();',context);
   return el.innerHTML;
 };
 // A second entry on the fourth date stays with its day, even when the source
 // supplies it after a different date. Neither decision is discarded or regraded.
 const large=run([23,23,22,21,20,19,20,18]);
 const cut=large.indexOf('<details class="trk-detail" data-ag-log-older>');
 assert.ok(cut>0,'older history behind native details');
 const visible=large.slice(0,cut),hidden=large.slice(cut);
 assert.match(large,/View 2 older days/);
 assert.equal((visible.match(/data-ag-log-day/g)||[]).length,4,'four recent dates');
 assert.equal((visible.match(/2026-11-23/g)||[]).length,1,'one heading for two decisions on the same date');
 assert.match(visible,/2026-11-20<\/b> · 2 decisions/);
 assert.match(visible,/TEST0/);assert.match(visible,/TEST1/);assert.match(visible,/TEST6/);
 assert.doesNotMatch(visible,/TEST5/);assert.match(hidden,/TEST5/);assert.match(hidden,/TEST7/);
 assert.equal((large.match(/\+TEST\d/g)||[]).length,8,'all decision rows stay present');
 const short=run([23,23]);
 assert.doesNotMatch(short,/data-ag-log-older/,'short histories have no unnecessary expander');
 assert.match(short,/2026-11-23<\/b> · 2 decisions/);
}
