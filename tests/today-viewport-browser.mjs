// Temporary: why does the Agentic plan header show no date in WebKit on the served site? Never merged.
import {legacyFixture, mockApexFeeds} from './apex-live-fixture.mjs';
import fs from 'node:fs';
const runtime=await import('playwright');
const engine=process.env.PF_BROWSER||'chromium';
const sample=JSON.parse(fs.readFileSync('tmp/experience-preview/sample.json','utf8'));
sample.generatedAtLabel='Sample, 4:41';
const stub=fs.readFileSync('producer/privacy-audit.mjs','utf8').match(/const CHART_STUB = `([\s\S]*?)`;/)[1];
if(engine!=='webkit')process.exit(0);
const browser=await runtime.webkit.launch({});
for(const base of ['https://mcdermottj639.github.io/portfolio-dashboard/','http://127.0.0.1:8767/']) for(const fixed of [true,false]){
  const day='2026-12-24', latest='2026-12-24T18:41:00Z';
  const data=structuredClone(sample);data.generatedAt=latest;for(const q of Object.values(data.quotes))q._fetchedAt=latest;
  data.fetchDays={av:'2026-12-02',extfund:'2026-12-02'};data.social={asOf:latest,tickers:{},trending:[]};data.picks.ts=data.flow.asOf=day;data.agentic.target.asOf='2026-12-10';
  const held=[{sym:'AAA',stop:90,tp1:120,asOf:day},{sym:'BBB',stop:90,tp1:120}];
  const page=await browser.newPage({viewport:{width:500,height:720},timezoneId:'America/New_York',serviceWorkers:'block'}),log=[];
  page.on('pageerror',e=>log.push('pageerror '+String(e.stack||e).slice(0,500)));page.on('console',m=>{if(['error','warning'].includes(m.type()))log.push('console '+m.text().slice(0,300));});
  if(fixed)await page.clock.setFixedTime(new Date('2026-12-24T19:00:00Z'));
  await page.addInitScript(stub);
  await page.addInitScript(()=>{const r=window.requestAnimationFrame.bind(window);window.__r={asked:0,ran:0,errors:[]};
    window.requestAnimationFrame=cb=>{window.__r.asked++;return r(t=>{window.__r.ran++;try{return cb(t);}catch(e){window.__r.errors.push(String(e&&e.message)+' @ '+String(e&&e.stack).slice(0,300));throw e;}});};});
  await page.route('https://**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  await page.route(/\/data\.json(?:\?.*)?$/,r=>r.fulfill({json:data}));
  await mockApexFeeds(page);
  await page.route(/\/data\/apex-targets\.json(?:\?.*)?$/,r=>r.fulfill({json:{...legacyFixture(held),asOf:'2026-12-07T07:13:00-05:00'}}));
  await page.goto(base);
  await page.waitForFunction(()=>window.__SNAP&&window.PFExperience&&window.__APEX_TGT);
  const go=(route,account='main')=>page.evaluate(([r,a])=>PFExperience.navigate(r,{account:a}),[route,account]);
  const look=async(name,sel)=>{const s=await page.evaluate(sel=>({hidden:document.hidden,...window.__r,errors:window.__r.errors.slice(-2),agx:window.__AGX===undefined?'undefined':window.__AGX&&window.__AGX.state,
    nodes:[...document.querySelectorAll(sel)].map(e=>({date:e.dataset.cardUpdated||'',shown:!!e.offsetParent,len:e.innerHTML.length}))}),sel);console.log('DIAG',base.slice(0,22),fixed?'fixed':'real',name,JSON.stringify(s));};
  for(const [name,route,account,sel] of [['markets','markets','main','#markets-app .card'],['screens','screens','main','#screens-app .picks-hero'],['plan','plan','agentic','#plan-agentic-app .picks-hero'],['decisions','decisions','agentic','#page-ex-decisions .ex-card']]){
    await go(route,account);
    for(const wait of [300,1500,4000]){await page.waitForTimeout(wait);await look(name+' +'+wait,sel);}
  }
  console.log('DIAG log',base.slice(0,22),fixed?'fixed':'real',JSON.stringify(log.slice(0,8)));
  await page.close();
}
await browser.close();
console.log('DIAG end');
process.exit(1);
