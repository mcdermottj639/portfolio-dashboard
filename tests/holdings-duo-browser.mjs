// Synthetic account data and actual Chromium safe-area emulation. No broker calls.
import {mockApexFeeds} from './apex-live-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const {chromium}=await import(process.env.PF_PLAYWRIGHT||'playwright');
const base=(process.env.PF_PREVIEW_URL||'http://127.0.0.1:8767/').replace(/\/?$/,'/');
const sample=JSON.parse(fs.readFileSync('tmp/experience-preview/sample.json','utf8'));
sample.agentic.positions=[{symbol:'AAPL',qty:1.25,avgCost:100,px:120,value:150},{symbol:'TINY',qty:.025,avgCost:10,px:20,value:.5}];
Object.assign(sample.agentic.target.names[0],{ticker:'AAPL',weightPct:75,stop:100,target:140,phaseOut:false});
sample.agentic.cash=49.5;sample.agentic.equity=200;
sample.quotes.AAPL={...(sample.quotes.AAPL||{}),previous_close:100,adjusted_previous_close:100};
sample.quotes.TINY={previous_close:20};
const stub=fs.readFileSync('producer/privacy-audit.mjs','utf8').match(/const CHART_STUB = `([\s\S]*?)`;/)[1];
const browser=await chromium.launch({...(process.env.PF_CHROME?{executablePath:process.env.PF_CHROME}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
const out='tmp/journey-evidence';fs.mkdirSync(out,{recursive:true});
try{
 const page=await browser.newPage({viewport:{width:373,height:678},timezoneId:'America/New_York',serviceWorkers:'block'});
 const errors=[],writes=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))writes.push(r.url());});
 await page.addInitScript(stub);
 await page.addInitScript(()=>{if(!sessionStorage.getItem('posview-test-init')){sessionStorage.setItem('pf-posview-main','cards');sessionStorage.setItem('pf-posview-agentic','cards');sessionStorage.setItem('posview-test-init','1');}});   // v310: table is the default; these flows start from cards
 await page.route('https://**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
 await page.route(/\/data\.json(?:\?.*)?$/,r=>r.fulfill({json:sample}));
 await mockApexFeeds(page);
 await page.goto(base);await page.waitForFunction(()=>window.__SNAP&&window.PFJourney);
 // v310 (Jack, Dec 9): a fresh session opens Positions on the Compare table for both accounts; cards are secondary.
 {const fresh=await browser.newPage({viewport:{width:390,height:844},timezoneId:'America/New_York',serviceWorkers:'block'});
  await fresh.addInitScript(stub);await fresh.route('https://**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  await fresh.route(/\/data\.json(?:\?.*)?$/,r=>r.fulfill({json:sample}));await mockApexFeeds(fresh);
  await fresh.goto(base);await fresh.waitForFunction(()=>window.__SNAP&&window.PFJourney);
  for(const [acct,id] of [['main','#pos-table'],['agentic','#pos-table-ag']]){
   await fresh.evaluate(a=>PFExperience.navigate('holdings',{account:a}),acct);await fresh.waitForTimeout(400);
   assert.equal(await fresh.locator('#ws-poscards .pc-list').count(),0,acct+': cards are not the default');
   assert.equal(await fresh.locator('[data-pc-view]').innerText(),'Show cards',acct+': cards are the secondary toggle');
   assert.ok(await fresh.locator(id+' .sym').first().isVisible(),acct+': compare table opens first');
  }
  await fresh.close();}
 const settle=()=>page.waitForTimeout(300);
 const nav=async(route,account='agentic')=>{await page.evaluate(({route,account})=>PFExperience.navigate(route,{account}),{route,account});await settle();};
 await nav('holdings');
 // Both views use the same account rows, including fractional quantities and totals.
 const cards=page.locator('#ws-poscards'),search=cards.locator('input[type=search]');
 assert.equal(await page.locator('#pos-table-ag').isVisible(),false);
 assert.equal(await page.locator('.ag-trade-review summary').isVisible(),true);
 await search.fill('AAPL');
 const shown=cards.locator('.ws-pos:visible');
 assert.equal(await shown.count(),1);
 assert.match(await shown.innerText(),/1\.25/);
 assert.match(await shown.innerText(),/Share price/);
 assert.match(await shown.innerText(),/\$120\.00/);
 if(!await shown.locator('.pc-plan').count())await shown.locator('[data-ws-pos]').click();
 // Opening Positions first must work without ever rendering Plan.
 assert.match(await shown.innerText(),/Portfolio allocation/);
 assert.match(await shown.innerText(),/75.0%/);
 assert.equal(await cards.locator('[data-pc-review="AAPL"]').count(),0);
 await shown.locator('.pc-plan summary').click();
 assert.equal(await shown.locator('.pc-price-range i').evaluate(el=>el.style.left),'50%');
 // A price crossing alone is informational. Drift at the band and stop breaks still surface.
 const update=async patch=>{await page.evaluate(p=>{
   Object.assign(__DATA.agentic.target.names[0],p);PFExperience.refreshBlocks();
 },patch);await settle();};
 const warning=cards.locator('[data-pc-review="AAPL"]');
 await update({target:119});assert.equal(await warning.count(),0);
 await update({weightPct:70});assert.match(await warning.innerText(),/above target weight/);
 await update({weightPct:75,stop:121,target:140});assert.match(await warning.innerText(),/research review/);
 await update({stop:100});
 await page.evaluate(()=>{window.savedAllocation=__DATA.agentic.target;__DATA.agentic.target=null;PFExperience.refreshBlocks();});await settle();
 assert.equal(await cards.locator('.pc-notice').count(),1);
 assert.equal(await cards.locator('[data-pc-review]').count(),0);
 await page.evaluate(()=>{__DATA.agentic.target=window.savedAllocation;delete window.savedAllocation;PFExperience.refreshBlocks();});await settle();
 await search.fill('');
 await cards.locator('select').selectOption('symbol');
 const tiny=cards.locator('[data-ws-sym="TINY"]');
 await tiny.locator('[data-ws-pos]').click();
 assert.equal(await tiny.locator('.ws-research').isVisible(),true);
 await tiny.locator('[data-ws-pos]').click();
 assert.equal(await tiny.locator('.ws-research').count(),0);
 await page.evaluate(()=>setPrivacy(true));await settle();
 assert.doesNotMatch(await cards.innerText(),/\$\d|\b1\.25\b/);
 await page.evaluate(()=>setPrivacy(false));await settle();
 assert.match(await cards.locator('.pc-totals').innerText(),/\$\d/);
 const flag=cards.locator('[data-pc-review]').first();
 const flagged=await flag.getAttribute('data-pc-review');
 await search.fill('ZZZZ');await flag.click();
 assert.equal(await search.inputValue(),'');
 assert.equal(await cards.locator('.ws-open:visible').getAttribute('data-ws-sym'),flagged);
 const totals=await cards.locator('.pc-totals dd').allInnerTexts();
 await page.locator('[data-pc-view]').click();
 await page.waitForSelector('#pos-table-ag .sym');
 const totalRow=await page.locator('#pos-table-ag tbody tr').last().locator('td').allTextContents();
 assert.deepEqual(totals,[1,4,6,7,8,9].map(i=>totalRow[i].trim()));
 const row=page.locator('#pos-table-ag tbody tr').filter({has:page.locator('.sym', {hasText:'AAPL'})});
 await row.locator('.pj-row-toggle').click();
 assert.match(await row.innerText(),/1\.25/);assert.match(await row.innerText(),/\$100\.00/);assert.match(await row.innerText(),/\$120\.00/);assert.match(await row.innerText(),/\$150\.00/);assert.match(await row.innerText(),/\$25\.00/);assert.match(await row.innerText(),/20\.00%/);
 assert.equal(await page.locator('#pos-table-ag .sym').count(),2,'fractional position below $1 stays visible');
 await page.locator('#pj-holding-search-ag').fill('TINY');assert.equal(await page.locator('#pos-table-ag tbody tr:not([hidden]) .sym').count(),1);
 await page.reload();await page.waitForFunction(()=>window.PFJourney&&window.__SNAP);await settle();
 assert.equal(await page.locator('#pj-holding-search-ag').inputValue(),'TINY','refresh retains agentic query');
 await nav('holdings','main');
 const chart=page.locator('#ll-tracks');
 assert.match(await chart.locator('.ll-legend').innerText(),/Share price/i);
 assert.match(await chart.locator('[data-sym="AAPL"] .ll-pe').innerText(),/\$\d/);
 assert.match(await chart.innerText(),/Managed by you · IREN/);
 const apple=cards.locator('[data-ws-sym="AAPL"]');
 if(!await apple.locator('.pc-plan').count())await apple.locator('[data-ws-pos]').click();
 assert.match(await apple.locator('.pc-plan').innerText(),/Above target/);
 assert.equal(await apple.locator('.pc-price-range i').evaluate(el=>el.style.left),'100%');
 await page.evaluate(()=>setPrivacy(true));await settle();
 assert.equal(await apple.locator('.pc-rail').isVisible(),false);
 assert.doesNotMatch(await chart.locator('.ll-pe').first().innerText(),/\$\d/);
 await page.evaluate(()=>setPrivacy(false));await settle();
 await page.locator('[data-pc-view]').click();await page.locator('#pj-holding-search').fill('AAPL');
 await nav('holdings');assert.equal(await page.locator('#pj-holding-search-ag').inputValue(),'TINY','account filters are independent');
 await page.locator('#pj-clear-ag').click();
 await page.locator('#pos-table-ag th').filter({hasText:/^Value/}).click();await settle();
 assert.equal(await page.locator('#pos-table-ag .sym').first().innerText(),'TINY');
 await page.locator('#pos-table-ag .az-link').filter({hasText:'AAPL'}).click();await settle();
 assert.equal(await page.evaluate(()=>PFJourney.state.account),'agentic');assert.equal(await page.evaluate(()=>PFJourney.state.symbol),'AAPL');
 await page.goBack();await settle();assert.equal(await page.evaluate(()=>PFJourney.state.route),'holdings');
 await page.evaluate(()=>setPrivacy(true));await settle();assert.doesNotMatch(await page.locator('#pos-table-ag').innerText(),/\$\d/);
 await page.evaluate(()=>setPrivacy(false));await settle();
 // Assert delayed safe-area changes, not manual class injection. The old one-shot
 // probe missed this event when no window resize/orientation event was sent.
 const cdp=await page.context().newCDPSession(page);
 const insets=async(right=0,left=0)=>{await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{top:0,bottom:0,right,left}});await settle();};
 await page.setViewportSize({width:466,height:678});await insets();
 await insets(84);await page.waitForFunction(()=>document.documentElement.classList.contains('pf-side-status'));
 assert.equal(await page.evaluate(()=>parseFloat(getComputedStyle(document.body).paddingRight)),12,'cards reclaim measurable right inset');
 assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--duo-r')),'84px');
 await insets();await page.waitForFunction(()=>!document.documentElement.classList.contains('pf-side-status'));
 await insets(44,44);assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('pf-side-status')),false,'ordinary symmetric notch is protected');
 for(const mode of [
  {name:'phone',width:320,height:844},{name:'duo-host-inset',width:373,height:678},
  {name:'duo-folded',width:466,height:678,right:84},
  {name:'duo-open',width:960,height:676,right:100,rail:true},
  {name:'duo-sideways',width:678,height:453,left:85,rail:true},
  {name:'desktop',width:1440,height:900,rail:true}
 ]){
  await page.setViewportSize({width:mode.width,height:mode.height});await insets(mode.right||0,mode.left||0);
  for(const theme of ['light','dark']){
   await page.evaluate(theme=>PFTheme.set(theme),theme);
   for(const account of ['main','agentic']){
    await nav('holdings',account);
    const toggle=page.locator('[data-pc-view]');
    await toggle.click();
    assert.ok(await cards.locator('.pc-cards').isVisible());
    const expanded=cards.locator('.ws-open [data-ws-pos]');
    if(await expanded.count())await expanded.click();
    const compact=cards.locator('.pc-line').first();
    const size=await compact.boundingBox();
    assert.ok(size.height>=44&&size.height<145,mode.name+' compact row '+size.height);
    assert.deepEqual(await cards.locator('.pc-line b').evaluateAll(els=>els.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.parentElement.className)),[]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,mode.name+' cards overflow');
    assert.deepEqual(await cards.locator('dd:visible').evaluateAll(els=>els.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.previousElementSibling.textContent)),[]);
    await toggle.click();
    const suffix=account==='agentic'?'-ag':'';await page.locator('#pj-clear'+suffix).click();
    const first=page.locator('#pos-table'+suffix+' .pj-row-toggle').first();
    if(await first.isVisible()&&await first.getAttribute('aria-expanded')!=='true')await first.click();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${mode.name} ${account}: page overflow`);
    const table=page.locator('#pos-table'+suffix),box=await table.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=mode.width+1);
    const clipped=await table.locator('tbody tr.pf-open td').evaluateAll(cells=>cells.filter(c=>getComputedStyle(c).display!=='none'&&c.scrollWidth>c.clientWidth+2).map(c=>c.dataset.l||'symbol'));
    assert.deepEqual(clipped,[],`${mode.name} ${account}: clipped holding details`);
    const rail=await page.locator('.ex-main').boundingBox();assert.equal(rail.width<200,!!mode.rail,`${mode.name}: navigation orientation`);
    await page.screenshot({path:`${out}/${base.startsWith('https:')?'live-':''}holdings-${mode.name}-${account}-${theme}.png`});
   }
   for(const route of ['today','plan','markets','options']){await nav(route);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${mode.name} ${route}: page overflow`);}
  }
 }
 await page.setViewportSize({width:373,height:678});await insets();await nav('holdings');
 await page.evaluate(()=>{__DATA.agentic.positions.push({symbol:'MISS',qty:1,avgCost:null,px:0,value:0});renderAgenticPage();});await settle();
 const missing=page.locator('#pos-table-ag tbody tr').filter({has:page.locator('.sym',{hasText:'MISS'})});
 await missing.locator('.pj-row-toggle').click();assert.doesNotMatch(await missing.innerText(),/\$0\.00|GOOD|0\.00%/);
 await page.locator('.ag-trade-review summary').click();assert.ok(await page.locator('#agentic-content').isVisible(),'original target/trade review remains available');
 assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);
 console.log('holdings-duo-browser PASS: account parity, fractional/unknown rows, sort/search/Back/refresh/privacy; delayed inset + symmetric notch; folded/open/sideways, 2 accounts × 2 themes; original trade review, no writes.');
}finally{await browser.close();}
