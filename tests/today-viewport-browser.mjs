// The Duo controls column is outside Safari's content viewport. These sizes
// exercise the content area, without pretending an emulated CSS inset is it.
// WebKit here is Playwright's desktop engine, not a physical iPhone simulator.
import {legacyFixture,mockApexFeeds} from './apex-live-fixture.mjs';
import assert from 'node:assert/strict';
import {checkRejectedStocks} from './rejected-stocks-checks.mjs';
import {checkTodayRedraw} from './today-redraw-checks.mjs';
import {checkFailedLoad} from './failed-load-checks.mjs';
import {checkWeakSignal} from './weak-signal-checks.mjs';
import {checkTrueDates} from './true-date-checks.mjs';
import {checkLabels} from './label-checks.mjs';
import fs from 'node:fs';
const runtime=await import(process.env.PF_PLAYWRIGHT||'playwright');
const engine=process.env.PF_BROWSER||'chromium';
assert.ok(['chromium','webkit'].includes(engine));
const base=(process.env.PF_PREVIEW_URL||'http://127.0.0.1:8767/').replace(/\/?$/,'/');
const sample=JSON.parse(fs.readFileSync('tmp/experience-preview/sample.json','utf8'));
sample.generatedAt=new Date(Date.now()-25*3600000).toISOString();
sample.generatedAtLabel='Sample, 4:41';
const stub=fs.readFileSync('producer/privacy-audit.mjs','utf8').match(/const CHART_STUB = `([\s\S]*?)`;/)[1];
const browser=await runtime[engine].launch(engine==='chromium'?{args:['--no-sandbox','--disable-dev-shm-usage']}:{});
const out='tmp/journey-evidence';fs.mkdirSync(out,{recursive:true});
try {
 const page=await browser.newPage({viewport:{width:373,height:678},timezoneId:'America/New_York',serviceWorkers:'block'});
 const errors=[],writes=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))writes.push(r.url());});
 await page.addInitScript(stub);
 await page.route('https://**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
 await page.route(/\/data\.json(?:\?.*)?$/,r=>r.fulfill({json:sample}));
 await mockApexFeeds(page);
 // Classic and the fixture change both reload the document. A visible header
 // can precede the two asynchronous fixture responses. WebKit reports a page
 // error if a second reload tears down these fetches before they complete.
 const feedsReady=()=>page.waitForFunction(()=>window.__SNAP && window.__APEX_TGT != null && Array.isArray(window.publishedApexHeldLevels?.()));
 const ready=async()=>{
   await page.waitForFunction(()=>window.__SNAP&&window.PFJourney&&document.querySelector('#ex-combined-equity'));
   await feedsReady();
 };
 await page.goto(base);await ready();
 await page.evaluate(()=>PFExperience.navigate('today'));await page.waitForTimeout(150);
 /* v269: the Weekend wrap card shows on Saturday and Sunday only; hide it so first-screen checks do not depend on the day the suite runs. */
 await page.addStyleTag({content:'[data-ll="wrap"]{display:none!important}'});await page.waitForTimeout(80);
 const initial=await page.locator('#ex-combined-equity').innerText();
 assert.match(await page.locator('#pf-fresh-left').innerText(),/Sample/,'stale warning stays visible');assert.ok(await page.locator('#pf-fresh-left').evaluate(e=>!!e.querySelector('svg.lu-ic')||/⚠/.test(e.textContent)),'stale warning keeps its warning mark (v269: a line icon replaces the emoji)');
 assert.equal(await page.locator('[data-td-freshness]').textContent(),'1 day old');
 const evidence=[];
 for(const [width,height] of [[373,678],[382,580],[385,571],[390,844],[320,568],[594,368],[669,867],[951,585]]) {
  await page.setViewportSize({width,height});await page.evaluate(()=>scrollTo(0,0));
  for(const theme of ['light','dark']) {
   await page.evaluate(theme=>PFTheme.set(theme),theme);await page.waitForTimeout(120);
   // Save the render before assertions as evidence even when a layout check fails.
   await page.screenshot({path:`${out}/${base.startsWith('https:')?'live-':''}today-content-${width}x${height}-${theme}-${engine}.png`});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${engine} ${width}: horizontal overflow`);
   assert.equal(await page.locator('#ex-combined-equity').innerText(),initial,'layout keeps both account values');
   if(width===390) {
    const stamp=page.locator('.td-hero[data-card-updated]');
    await stamp.waitFor({state:'visible'});
    const value=await stamp.getAttribute('data-card-updated');
    const instant=new Date(sample.generatedAt), tz={timeZone:'America/New_York'};
    const expected='Refreshed '+instant.toLocaleTimeString('en-US',{...tz,hour:'numeric',minute:'2-digit'})+' ET '+instant.toLocaleDateString('en-US',{...tz,month:'short',day:'numeric'});
    const plain=value.replaceAll('\u00a0',' ');
    assert.ok(plain.includes(expected) && plain.includes(' · Next '),'the card uses the source time in ET and shows its next refresh');
    assert.equal(await stamp.evaluate(e=>getComputedStyle(e,'::before').content),JSON.stringify(value));
   }
   const clipped=await page.locator('#ex-combined-equity,#ex-combined-move,.td-account-value,.td-account-head .td-link').evaluateAll(nodes=>nodes.filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className||el.id));
   assert.deepEqual(clipped,[],`${engine} ${width}: numbers and account links fit`);
   const top=await page.locator('#ex-top').boundingBox(),hero=await page.locator('.td-hero').boundingBox(),waiting=await page.locator('.td-waiting').boundingBox();
   const previewBanner=page.getByText('LOCAL PREVIEW — SYNTHETIC SAMPLE DATA',{exact:true});
   const previewHeight=await previewBanner.count()?(await previewBanner.boundingBox()).height:0;
   const waitingContentTop=waiting.y-previewHeight;
   evidence.push({engine,theme,width,height,toolbarHeight:top.height,heroHeight:hero.height,waitingTop:waiting.y,previewHeight,waitingContentTop});
   fs.writeFileSync(`${out}/${base.startsWith('https:')?'live-':''}today-content-${engine}.json`,JSON.stringify(evidence,null,2));
   if(width<=739) {
    assert.ok(top.height<=60,'one compact toolbar replaces repeated headings');
    assert.equal(await page.locator('.ex-today-title').isVisible(),true);
    assert.equal(await page.locator('#ex-context').isVisible(),false,'truncated repeated caption is gone');
    assert.equal(await page.locator('#td-theme').isVisible(),false,'appearance remains in the sticky bar');
    for(const selector of ['#pj-back','#ex-classic','.td-account-head .td-link']) {
     /* v269: a slim link may reach 44px through an invisible ::after hit area (inset:-6px 0); count it. */
     const sizes=await page.locator(selector).evaluateAll(nodes=>nodes.map(el=>{const a=getComputedStyle(el,'::after');const ext=a.content!=='none'&&a.position==='absolute'?Math.max(0,-(parseFloat(a.top)||0))+Math.max(0,-(parseFloat(a.bottom)||0)):0;return el.getBoundingClientRect().height+ext;}));
     assert.ok(sizes.every(n=>n>=44),selector+' keeps usable touch targets');
    }
   }
   if(width>=373&&width<=385) {
    // The local-only sample banner stays in screenshots, but is not product UI.
    // Keep the actual visible-heading check below as well, without normalization.
    assert.ok(waitingContentTop<=425,`${engine} ${width}: action section reaches first screen ${waitingContentTop}`);
    const nav=await page.locator('.ex-main').boundingBox();
    const heading=await page.locator('.td-waiting h2').boundingBox();
    assert.ok(heading.y+heading.height<nav.y,'Waiting on you is visible above navigation');
   }
   assert.equal(await page.locator('.ex-main [data-ex-area]').count(),5);
  }
 }
 // Find tiny positions without inflating their weight on the map. Hit-test
 // both ends of the journey so the pinned Folded header cannot cover them.
 const picker=page.locator('.td-atlas [data-atlas-pick]');
 const reachable=selector=>page.waitForFunction(sel=>{
   const el=document.querySelector(sel);
   if (!el || document.activeElement!==el) return false;
   const r=el.getBoundingClientRect();
   return r.height>=44 && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
 },'.td-atlas '+selector,{timeout:5000});
 for(const [width,height,mode] of [[466,677,'folded'],[960,676,'book']]){
   await page.setViewportSize({width,height});
   await page.evaluate(m=>PFDuo.setMode(m),mode);
   await page.waitForSelector('html[data-duo-layout="'+mode+'"][data-duo-split="on"]');
   const tiny=await page.locator('.td-atlas .pa-cell').evaluateAll(nodes=>nodes.find(n=>n.offsetWidth<44)?.dataset.atlasSymbol);
   assert.ok(tiny,'sample includes a holding smaller than a touch target');
   await picker.selectOption(tiny);
   await reachable('[data-atlas-close]');
   assert.equal(await page.locator('.td-atlas .pa-track strong').evaluate(el=>el.firstChild.textContent.trim()),tiny);
   await page.locator('.td-atlas [data-atlas-close]').click();
   await reachable('[data-atlas-pick]');
   assert.equal(await picker.inputValue(),'','the same holding can be picked again');
 }
 await page.evaluate(()=>{PFDuo.setMode('standard');scrollTo(0,0);});
 await page.setViewportSize({width:373,height:678});
 await page.evaluate(()=>PFTheme.set('light'));
 for(const wanted of ['dark','system','light']) {
  await page.locator('#theme-toggle').click();await page.waitForFunction(wanted=>PFTheme.preference()===wanted,wanted);
 }
 await page.locator('#theme-toggle').click();await page.reload();await ready();
 assert.equal(await page.evaluate(()=>PFTheme.preference()),'dark','compact theme control survives refresh');
 for(const account of ['main','agentic']) {
  await page.locator(`.td-account-head [data-ex-account="${account}"]`).click();
  await page.waitForFunction(account=>PFJourney.state.account===account&&PFJourney.state.route==='accounts',account);
  assert.equal(await page.locator('#ex-context').isVisible(),true,'other pages keep account context');
  await page.locator('#pj-back').click();await page.waitForFunction(()=>PFJourney.state.route==='today');
  assert.equal(await page.locator('#ex-combined-equity').innerText(),initial);
 }
 // A longer refresh clock must not squeeze the map's account picker or push the
 // balance change off its heading. Header clocks therefore leave out the next run.
 for(const [width,height,mode] of [[320,690,'standard'],[390,844,'standard'],[466,677,'folded'],[960,676,'standard']]) {
  await page.setViewportSize({width,height});await page.evaluate(m=>PFDuo.setMode(m),mode);await page.waitForTimeout(250);
  const picker=page.locator('#page-ex-today .pf-atlas .pa-head select');
  assert.ok(await picker.evaluate(el=>{const s=getComputedStyle(el),c=document.createElement('canvas').getContext('2d');
   c.font=s.fontWeight+' '+s.fontSize+' '+s.fontFamily;
   return el.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)>=c.measureText(el.selectedOptions[0].textContent).width+12;}),`map account picker shows its whole label at ${width} ${mode}`);
  const heading=page.locator('#page-ex-today .eqv-heading').first();
  if(width>=360)assert.ok(await heading.evaluate(el=>{const [a,b]=[el.firstElementChild,el.lastElementChild].map(n=>n.getBoundingClientRect());return b.left>=a.right-1&&b.top<a.bottom;}),`balance change stays beside its title at ${width} ${mode}`);
 }
 // Analyze search card, empty and with a result. Every action stays whole and inside the card. Before the
 // first result the ticker field leads on phones and in open Book. With a result, and always on Folded, the
 // search is one row, so the answer starts higher.
 await page.evaluate(()=>PFTheme.set('light'));await page.waitForTimeout(80);
 await page.evaluate(()=>PFExperience.navigate('analyze',{account:'main'}));
 const analyzeCard=page.locator('#analyze-app .lab-az-find');
 await analyzeCard.waitFor({state:'visible'});
 const analyzeInput=analyzeCard.locator('#az-ticker');
 const analyzeButtons=analyzeCard.locator('.az-search>.az-btn');
 const analyzeBrowse=analyzeCard.locator('.az-browse-btn');
 const analyzeScan=analyzeCard.locator('.az-pattern-btn');
 const foldAll=analyzeCard.locator('.pf-foldbar-inline');
 const views=[[320,690,'standard'],[390,844,'standard'],[430,932,'standard'],[466,677,'folded'],[678,453,'folded'],[960,676,'book'],[960,676,'standard'],[1280,800,'standard']];
 for(const state of ['empty','result']) {
  if(state==='result'){await page.evaluate(()=>runAnalysis('NVDA'));await foldAll.waitFor({state:'visible'});}
  for(const [width,height,mode] of views) {
   const at=`${state} ${width} ${mode}`;
   await page.setViewportSize({width,height});await page.evaluate(m=>PFDuo.setMode(m),mode);
   await page.waitForSelector(`html[data-duo-mode="${mode}"]`);
   if(mode!=='standard')await page.waitForSelector(`html[data-duo-layout="${mode}"][data-duo-split="on"]`);
   await page.waitForTimeout(250);await analyzeCard.scrollIntoViewIfNeeded();
   const controls=[analyzeInput,analyzeButtons.nth(0),analyzeButtons.nth(1),analyzeBrowse,analyzeScan,...(state==='result'?[foldAll]:[])];
   const inner=await analyzeCard.evaluate(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return [r.left+parseFloat(s.paddingLeft),r.right-parseFloat(s.paddingRight)];});
   const boxes=[];
   for(const control of controls) {
    assert.equal(await control.isVisible(),true,`Analyze control is visible: ${at}`);
    const box=await control.boundingBox();boxes.push(box);
    const name=await control.evaluate(el=>el.id||el.className);
    assert.ok(box.x>=inner[0]-2&&box.x+box.width<=inner[1]+2,`Analyze control stays inside the card: ${at} · ${name} ${Math.round(box.x)} to ${Math.round(box.x+box.width)}, card ${Math.round(inner[0])} to ${Math.round(inner[1])}`);
   }
   assert.equal((await analyzeScan.textContent()).trim().replace(/^📡\s*/u,''),'Scan my holdings & picks for patterns');
   assert.ok(await analyzeScan.evaluate(el=>el.scrollWidth<=el.clientWidth+1),`pattern scan label is whole: ${at}`);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`Analyze has no overflow: ${at}`);
   const [input,primary,chart,browse,,fold]=boxes;
   assert.ok(Math.abs(primary.y-chart.y)<=1&&primary.height>=42&&chart.height>=42,`Analyze and Chart align: ${at}`);
   if(state==='empty'&&(width<=460||mode==='book')) {
    assert.ok(input.y+input.height<=primary.y+1,`ticker field leads its actions: ${at}`);
    assert.ok(Math.abs(primary.width-chart.width)<=2&&primary.height>=44,`Analyze and Chart are equal 44px targets: ${at}`);
   } else if(width>360)assert.ok(Math.abs(input.y-primary.y)<=2,`one search row: ${at}`);
   // Collapse all joins the ticker row. It never drops onto a row of its own.
   if(fold)assert.ok(Math.abs(fold.y-input.y)<=2&&browse.y-(primary.y+primary.height)<=20,`Collapse all sits beside the ticker field: ${at}`);
   if(width===320||width===466||mode==='book')await analyzeCard.screenshot({path:`${out}/analyze-${state}-${width}x${height}-${mode}-${engine}.png`});
  }
 }
 // Dedicated workspace/nav suites cover Analyze refresh and deep-link re-entry
 // for both accounts; this changed journey verifies Back after the new layout.
 await page.evaluate(()=>PFDuo.setMode('standard'));await page.setViewportSize({width:390,height:844});
 await page.locator('#pj-back').click();await page.waitForFunction(()=>PFJourney.state.route==='today');
 // Use the actual keyboard entry point, including a search with no results.
 for(const [width,height,mode] of [[320,690,'standard'],[466,677,'folded'],[960,676,'book'],[1280,800,'standard']]) {
  await page.setViewportSize({width,height});await page.evaluate(m=>PFDuo.setMode(m),mode);
  await page.waitForFunction(m=>document.documentElement.dataset.duoLayout===m,mode);
  const trigger=page.locator('#pf-fresh .pf-find'), input=page.locator('#pf-find-i'), close=page.locator('.find-x');
  const focused=el=>el.evaluate(e=>e===document.activeElement);
  await trigger.focus();await page.keyboard.press('Enter');await input.fill('zzzzzx');
  await page.keyboard.press('Shift+Tab');assert.ok(await focused(close),'reverse Tab wraps to Close with no results');
  await page.keyboard.press('Tab');assert.ok(await focused(input),'Tab wraps back to search');
  await input.fill('Analyze');
  const last=page.locator('.find-r').last();
  await page.keyboard.press('Shift+Tab');assert.ok(await focused(last),'reverse Tab wraps to the last current result');
  await page.keyboard.press('Tab');assert.ok(await focused(input),'Tab from the last result stays inside Find');
  await page.keyboard.press('Escape');assert.ok(await focused(trigger),'Escape restores the original Find button');
  await page.keyboard.press('Enter');await input.fill('Analyze');await input.press('Enter');
  await page.waitForFunction(()=>PFJourney.state.route==='analyze');
  await page.locator('#pj-back').click();await page.waitForFunction(()=>PFJourney.state.route==='today');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal overflow at '+width);
 }
 await page.setViewportSize({width:390,height:844});
 await page.locator('#pf-priv').click();await page.waitForFunction(()=>document.querySelector('#ex-combined-equity').textContent.includes('•••'));
 assert.doesNotMatch(await page.locator('.td-hero').innerText(),/\$\d/);
 await page.locator('#pf-priv').click();await page.waitForFunction(()=>!document.body.classList.contains('pf-private'));
 // The retained Classic button still uses its original handler and storage key.
 await page.locator('#ex-classic').click();await page.waitForSelector('.ex-classic-return');
 assert.equal(await page.evaluate(()=>localStorage.getItem('pf_classic')),'1');
 // Classic may leave the Apex card unmounted. Wait for its active requests only.
 await page.waitForFunction(()=>window.__SNAP);
 await page.waitForLoadState("networkidle");
 await page.locator('.ex-classic-return').click();await ready();
 await checkRejectedStocks(page,out,engine);
 // Group the recorded Agentic decisions for one day without losing any row.
 await page.evaluate(() => {
  const dates=['23','23','23','22','21','20','19','20','18'];
  window.__DATA.agentic.decisions={
   gradingVersion:2,
   decisions:dates.map((date,i)=>({
    date:'2026-11-'+date,kind:'deploy',trades:[{side:'BUY',sym:'DEMO'+i}],
    grade:{verdict:'open',daysSince:2}
   }))
  };
  PFTheme.set('light');
  PFExperience.navigate('log',{account:'agentic'});
 });
 const rebalance=page.locator('#agentic-log-content');
 if(!await rebalance.isVisible())await page.locator('#agentic-app [data-sec="rebalance-log"]>.card-title').click();
 for(const [width,height,mode] of [[320,690,'standard'],[466,677,'folded'],[960,676,'book'],[1280,800,'standard']]) {
  await page.setViewportSize({width,height});await page.evaluate(m=>PFDuo.setMode(m),mode);
  await page.waitForFunction(m=>document.documentElement.dataset.duoLayout===m,mode);
  const table=rebalance.locator('.ag-log-table').first();
  const dates=table.locator('tbody th[scope="rowgroup"]');
  assert.equal(await dates.count(),4);
  assert.match(await dates.first().innerText(),/2026-11-23 · 3 decisions/);
  assert.equal(await table.locator('tbody td b').count(),7,'all seven decisions on the four newest dates are visible');
  assert.ok(await table.evaluate(el=>el.scrollWidth<=el.parentElement.clientWidth+1),'rebalance table fits at '+width);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page fits at '+width);
  const older=rebalance.locator('[data-ag-log-older]>summary');
  await older.click();
  assert.deepEqual(await rebalance.locator('[data-ag-log-older] tbody th').allTextContents(),['2026-11-19 · 1 decision','2026-11-18 · 1 decision']);
  await older.focus();
  await page.evaluate(()=>window.renderAgenticLog());
  assert.equal(await older.locator('..').evaluate(el=>el.open),true,'older history stays open when quotes repaint the log');
  assert.equal(await older.evaluate(el=>el===document.activeElement),true,'keyboard focus stays on the older-history control');
  await older.click();
  await page.evaluate(()=>window.renderAgenticLog());
  assert.equal(await older.locator('..').evaluate(el=>el.open),false,'a closed history stays closed when quotes repaint the log');
 }
 await page.locator('#pj-back').click();await page.waitForFunction(()=>PFJourney.state.route==='today');
 // Search both account logs after checking the original, unvisited log fixture.
 for(const [width,height,mode] of [[320,690,'standard'],[466,677,'folded'],[960,676,'book'],[1280,800,'standard']]) {
  await page.setViewportSize({width,height});await page.evaluate(m=>PFDuo.setMode(m),mode);
  await page.waitForFunction(m=>document.documentElement.dataset.duoLayout===m,mode);
  const trigger=page.locator('#pf-fresh .pf-find'), input=page.locator('#pf-find-i');
  for(const [label,account,other] of [['Agentic','agentic','main'],['Apex','main','agentic']]) {
   await page.evaluate(a=>PFExperience.navigate('today',{account:a}),other);
   await trigger.click();await input.fill(label+' Rebalance Log');
   assert.equal(await page.locator('.find-r[data-find-page="log"]').first().getAttribute('data-find-account'),account);
   await input.press('Enter');await page.waitForFunction(a=>PFJourney.state.route==='log'&&PFJourney.state.account===a,account);
   await trigger.click();await input.fill('Rebalance Log');
   assert.equal(await page.locator('.find-r[data-find-page="log"]').first().getAttribute('data-find-account'),account);
   await page.keyboard.press('Escape');
   await page.locator('#pj-back').click();await page.waitForFunction(()=>PFJourney.state.route==='today');
  }
 }
 // A Monday scan file can carry a newer, date-only Tuesday holdings review.
 await page.clock.setFixedTime(new Date('2026-12-15T13:00:00Z'));
 const prior='2026-12-07T07:13:00-05:00';
 const rows=[{sym:'AAPL',stop:170,tp1:230,asOf:'2026-12-15',levelsSetAt:prior},
   {sym:'IBM',stop:90,tp1:130,asOf:'2026-12-14'}];
 let heldRows=rows;
 await page.route(/\/data\/apex-targets\.json(?:\?.*)?$/,r=>r.fulfill({json:{...legacyFixture(heldRows),asOf:prior}}));
 const openHoldings=async()=>{
   await page.reload();await page.waitForFunction(()=>window.__SNAP&&window.PFExperience);
   await page.evaluate(()=>PFExperience.navigate('holdings',{account:'main'}));
 };
 await openHoldings();
 const tracks=page.locator('[data-ll="tracks"][data-card-updated="Updated Dec 15"]');
 for(const [mode,width,height] of [['standard',390,844],['book',951,669]]) {
   await page.setViewportSize({width,height});await page.evaluate(m=>PFDuo.setMode(m),mode);
   if(mode==='book') await page.waitForSelector('html[data-duo-layout="book"][data-duo-split="on"]');
   for(const theme of ['light','dark']){
     await page.evaluate(t=>PFTheme.set(t),theme);await tracks.waitFor({state:'visible'});
     assert.ok(await tracks.evaluate(el=>!el.hasAttribute('data-card-stale') &&
       getComputedStyle(el,'::before').content==='"Updated Dec 15"' && el.scrollWidth<=el.clientWidth+1));
     assert.doesNotMatch(await tracks.innerText(),/Weekly research/);
     await tracks.screenshot({path:out+'/held-review-'+mode+'-'+theme+'-'+engine+'.png'});
   }
 }
 for(const [data,expected,stale] of [[rows.slice(1),'Updated Dec 14 · stale',true],
   [[{sym:'AAPL',stop:170,tp1:230,levelsSetAt:prior}],'Updated: unknown',false]]) {
   heldRows=data;
   await openHoldings();
   const card=page.locator('[data-ll="tracks"][data-card-updated="'+expected+'"]');
   await card.waitFor({state:'visible'});assert.equal(await card.evaluate(el=>el.hasAttribute('data-card-stale')),stale);
 }
 // The option feed can lag the dashboard. Its own timestamp drives the clock.
 sample.options.asOf='2026-12-17T08:52:00-05:00';
 sample.generatedAt='2026-12-17T09:41:00-05:00';
 await page.clock.setFixedTime(new Date(sample.generatedAt));
 await page.reload();await page.waitForFunction(()=>window.__SNAP && window.PFExperience);
 await page.evaluate(()=>PFExperience.navigate('options',{account:'main'}));
 const ideas=page.locator('#options-app .card:has(#opt-idea-grid)');
 const idea=ideas.locator('#opt-idea-grid .card').first();
 await ideas.waitFor({state:'visible'});
 await page.locator('#opt-idea-dir').selectOption('Income');
 await idea.waitFor({state:'visible'});
 const assertClock=async(text,stale)=>{
   await page.waitForFunction(({text,stale})=>{
     const el=document.querySelector('#opt-idea-grid')?.closest('.card');
     const stamp=el?.dataset.cardUpdated;
     return stamp?.replaceAll('\u00a0',' ')===text && el.querySelector('#opt-idea-grid .card')?.dataset.cardUpdated===stamp &&
       el.hasAttribute('data-card-stale')===stale;
   },{text,stale},{timeout:6000});
   assert.equal(await ideas.evaluate(el=>getComputedStyle(el,'::before').content.replaceAll('\u00a0',' ')),JSON.stringify(text));
   assert.equal(await idea.evaluate(el=>getComputedStyle(el,'::before').display==='none'),!stale);
 };
 const dueText='9:35 AM due · Refreshed 8:52 AM ET Dec 17 · Next 10:35 AM ET Dec 17';
 await assertClock(dueText,false);
 for(const [width,height,mode='standard'] of [[320,690],[390,844],[466,677],[678,453],[768,840],
   [951,669],[951,669,'book'],[960,676],[960,676,'book'],[1280,800]]) {
   await page.setViewportSize({width,height});await page.evaluate(m=>PFDuo.setMode(m),mode);
   // Options stays full width even when the Book preference is selected.
   await page.waitForSelector('html[data-duo-mode="'+mode+'"]');
   for(const theme of ['light','dark']) {
     await page.evaluate(t=>PFTheme.set(t),theme);
     await ideas.evaluate(el=>{el.style.scrollMarginTop='112px';el.scrollIntoView({block:'start',behavior:'instant'});});
     await assertClock(dueText,false);
     assert.ok(await ideas.evaluate(el=>{
       const style=getComputedStyle(el,'::before'), box=el.getBoundingClientRect();
       const clockHeight=el.querySelector('.card-title').getBoundingClientRect().top-box.top-parseFloat(getComputedStyle(el).paddingTop);
       return clockHeight>0 && clockHeight<=2*parseFloat(style.lineHeight)+3 &&
         box.left>=0 && box.right<=innerWidth+1 && document.documentElement.scrollWidth<=innerWidth;
     }),engine+' '+width+' '+mode+' option clock fits in two lines');
     if(theme==='light' && [320,466,960].includes(width)) {
       await ideas.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
       await page.screenshot({path:out+'/clock-'+engine+'-'+width+'-'+mode+'.png'});
     }
   }
 }
 // Advance without reloading. The same view must clear as soon as the source catches up.
 await page.clock.setFixedTime(new Date('2026-12-17T09:50:00-05:00'));
 await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
 await assertClock('Stale · Refreshed 8:52 AM ET Dec 17 · Next 10:35 AM ET Dec 17',true);
 await page.evaluate(()=>{window.__DATA.options.asOf=window.__DATA.generatedAt;window.dispatchEvent(new Event('pageshow'));});
 await assertClock('Refreshed 9:41 AM ET Dec 17 · Next 10:35 AM ET Dec 17',false);
 await checkTodayRedraw(browser,{base,sample,stub});
 await checkFailedLoad(browser,{base,stub});
 await checkWeakSignal(browser,{base,sample,stub});
 await checkTrueDates(browser,{base,sample,stub});
 await checkLabels(browser,{base,sample,stub});
 assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);
 fs.writeFileSync(`${out}/${base.startsWith('https:')?'live-':''}today-content-${engine}.json`,JSON.stringify(evidence,null,2));
 console.log(`today-viewport-browser PASS (${engine}): actual content widths, first-screen action visibility, touch targets, themes/reload, account links/Back, privacy and Classic; synthetic data, no writes.`);
} finally {await browser.close();}
