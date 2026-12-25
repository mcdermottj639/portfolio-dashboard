const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const M=require('../ui/journey.js');
test('only valid symbols are carried into read-only research',()=>{
 for(const v of [null,undefined,{},'<img>',"A');alert(1)//",'a b','',123])assert.equal(M.symbol(v),'');
 assert.equal(M.symbol(' brk.b '),'BRK.B');assert.equal(M.symbol('nvda'),'NVDA');
});
test('account aliases cannot cross into another namespace',()=>{
 assert.equal(M.account('agentic'),'agentic');for(const v of ['main',null,'margin','all'])assert.equal(M.account(v),'main');
});
test('unknown numbers remain unknown and real zero remains zero',()=>{
 for(const v of ['',null,undefined,{},false,NaN,Infinity])assert.equal(M.num(v),null);
 assert.equal(M.num(0),0);assert.equal(M.num('10.5'),10.5);
});
test('route hash admits only app destinations, never bootstrap keys or ticker data',()=>{
 assert.equal(M.pageRoute('#view=plan'),'plan');assert.equal(M.pageRoute('#view=holdings'),'holdings');
 for(const h of ['#key=private','#view=analyze&symbol=AAPL','#view=notfound','#view=javascript',''])assert.equal(M.pageRoute(h),null);
});
test('history schema discards arbitrary secrets and raw financial fields',()=>{
 const r=M.clean({v:1,route:'plan',account:'agentic',symbol:'NVDA',index:2,y:100,details:[1,3],pass:'secret',value:80000});
 assert.deepEqual(Object.keys(r),['v','route','account','origin','symbol','index','y','details']);assert.equal(r.account,'agentic');assert.equal(r.origin,'','origin only travels with analyze');
 assert.deepEqual(r.details,[1,3]);assert.equal(r.index,2);
});
test('malformed history entries fail closed',()=>{
 assert.equal(M.clean(null),null);assert.equal(M.clean({v:2,route:'today'}),null);assert.equal(M.clean({v:1,route:'unknown'}),null);
 const r=M.clean({v:1,route:'today',index:-10,y:Infinity,details:[-1,0,2.1,1000,'3'],symbol:'javascript:bad'});
 assert.equal(r.index,0);assert.equal(r.y,0);assert.equal(r.symbol,'');assert.deepEqual(r.details,[0]);
});
test('selection choices deduplicate but retain a researched, unheld name',()=>{
 const s={positions:[{symbol:'AAPL'},{symbol:'AAPL'}]},t=[{ticker:'MSFT'},{sym:'AAPL'},{sym:'BAD<script>'}];
 assert.deepEqual(M.choices(s,t,'GOOGL'),['AAPL','MSFT','GOOGL']);assert.deepEqual(s.positions,[{symbol:'AAPL'},{symbol:'AAPL'}]);
});
test('missing source coverage creates no invented holding',()=>assert.deepEqual(M.choices(null,null,''),[]));
test('new assets, version and offline shell move together',()=>{
 const html=fs.readFileSync('index.html','utf8'),sw=fs.readFileSync('sw.js','utf8');
 for(const name of ['options-math.js','options-view.js','options-view.css','momentum.js','full.css','pulse.css','pulse-live.js','pulse-live.css','equity-view.js','equity-view.css','atlas.js','atlas.css','holding-comparison.js','holding-comparison.css','price-alerts.js','price-alerts.css','apex-live.js','apex-week.js','apex-held.js','apex-entry.js','apex-alternatives.js','apex-review.js','apex-reference.js','apex-reference-view.js','apex-stock-results.js','apex-performance.js','apex-benchmark.js','layout.js','layout.css','journey.js','journey.css','theme.js','today-model.js','today.js','today.css','apex-paper.js','apex-paper.css']){assert.ok(html.includes('ui/'+name+'?v=342'));assert.ok(sw.includes('ui/'+name+'?v=342'));}
 assert.ok(html.includes('ui/duo.css?v=342')&&sw.includes('ui/duo.css?v=342'),'Duo layouts are linked and precached');
 assert.ok(html.includes('ui/duo.js?v=342')&&sw.includes('ui/duo.js?v=342'),'side-status measure script is linked and precached');
 assert.ok(html.includes("APP_VERSION='v343'"));assert.ok(sw.includes("'pf-v343'"));
});
test('freshness header shows the full date and time with AM/PM and ET (Jack, Nov 17 2026)',()=>{
 const html=fs.readFileSync('index.html','utf8');
 assert.ok(!html.includes("replace(/(\\d{1,2}:\\d{2})\\s*(?:AM|PM)\\b/gi,'$1')"),'header keeps AM/PM');
 assert.ok(!html.includes('<span class="pf-fl-word">Snapshot: </span>'));
 assert.ok(!html.includes(".replace(/\\s+(?:ET|EST|EDT)\\s*$/i,'')"),'header keeps the ET suffix');
 assert.ok(html.includes('class="pf-fresh-actions"'),'phone controls use compact layout');
 assert.ok(html.includes('.pf-find-word')&&html.includes('.pf-refresh-word'),'controls retain icon-only mode');
});
test('Find exposes page destinations before lazy card titles exist',()=>{
 const html=fs.readFileSync('index.html','utf8');
 assert.ok(html.includes('data-find-page="')&&html.includes('window.__pfGoPage=goPage'));
 assert.ok(html.includes('Find a page, card, metric or ticker…'));
 assert.ok(html.includes('Page destinations are indexed separately'));
});
test('source integration is display-only and preserves confirmation entry points',()=>{
 const j=fs.readFileSync('ui/journey.js','utf8');assert.doesNotMatch(j,/place_equity_order|review_equity_order|fetch\([^)]*,\s*\{[^}]*method\s*:/);
 const html=fs.readFileSync('index.html','utf8');assert.ok(html.includes('Apex.render'));assert.ok(html.includes('function azConfirmGo'));
 assert.ok(html.includes('function setPlanAccount'));assert.ok(html.includes('window.__privScan'));
});
