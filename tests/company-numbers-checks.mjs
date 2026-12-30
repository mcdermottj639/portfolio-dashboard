// Analyze reads company numbers from filings, dates them, and never shows figures from the services dropped on Dec 2 2026.
// Called from journey-browser.mjs; also runnable alone: node tests/company-numbers-checks.mjs (preview server on 8767).
// The account and prices are the made-up sample with its "sample" mark removed, so the page takes the live path. Only the
// company numbers are real: the published SEC file.
import {mockApexFeeds} from './apex-live-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const OLD={ForwardPE:'22.4',PEGRatio:'0.78',ProfitMargin:'0.99',QuarterlyRevenueGrowthYOY:'0.99',AnalystTargetPrice:'9999',EPS:'1',PERatio:'77.7'};
const real=JSON.parse(fs.readFileSync(new URL('../data/company-numbers.json',import.meta.url),'utf8'));

export async function runCompanyNumberChecks({browser,base,sample,stub,writes=[],shots=null}){
  const clock = new Date(Date.parse(sample.generatedAt) + 60_000);
  // Derive calendar dates from the same New York day the browser will see.
  const day = offset => {
    const date = new Date(clock.toLocaleDateString('en-CA',{timeZone:'America/New_York'})+'T12:00:00Z');
    date.setUTCDate(date.getUTCDate()+offset);
    return date.toISOString().slice(0,10);
  };
  const errors=[], live=structuredClone(sample); delete live.sample; live.earnings={...(live.earnings||{}),MSFT:{date:day(21)}};
  const ov=sym=>{const k=Object.keys(live.recorded).find(k=>/COMPANY_OVERVIEW/.test(k)&&k.includes('"'+sym)||k.includes('\\"'+sym+'\\"'));assert.ok(k,sym+' overview');const r=live.recorded[k];return r.structuredContent||r;};
  Object.assign(ov('NVDA'),OLD);                                             // as today: an old service's record, no Robinhood date
  Object.assign(ov('MSFT'),OLD,{PERatio:'31.5',_rhAsOf:'2026-12-28'});        // after the next refresh
  const open=async({file=real,status=200,w=390,h=844,data=live}={})=>{
    const ctx=await browser.newContext({viewport:{width:w,height:h},timezoneId:'America/New_York',serviceWorkers:'block'}),p=await ctx.newPage();
    p.on('pageerror',e=>errors.push(e.message)); p.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))writes.push(r.url());});
    await p.clock.setFixedTime(clock); if(stub)await p.addInitScript(stub);
    await p.route('https://**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
    await p.route(/\/data\.json(?:\?.*)?$/,r=>r.fulfill({json:data}));
    await p.route(/\/data\/company-numbers\.json/,r=>r.fulfill(status===200?{json:file}:{status,body:''}));
    await p.route(/\/data\/analyze-evidence\.json/,r=>r.fulfill({path:new URL('../data/analyze-evidence.json',import.meta.url).pathname}));
    await mockApexFeeds(p,[]);
    await p.goto(base); await p.waitForFunction(()=>window.__SNAP&&window.PFJourney&&window.__PORT&&window.__PORT.enriched);
    await p.evaluate(()=>PFExperience.navigate('analyze')); return p;
  };
  const rows=async(p,sym)=>{await p.evaluate(s=>window.runAnalysis(s),sym);await p.waitForFunction(()=>document.querySelector('.azl-row')&&!/Loading/.test(document.querySelector('.azl-row[data-k=business] .azl-chip').textContent));await p.waitForTimeout(250);
    return p.evaluate(()=>Object.fromEntries([...document.querySelectorAll('.azl-row')].map(b=>[b.dataset.k,{chip:b.querySelector('.azl-chip').textContent.replace(/^[▲■▼?●]/,''),line:b.querySelector('.azl-linetxt').textContent,panel:document.getElementById('azl-p-'+b.dataset.k).textContent}])));};
  const pct=v=>(v*100).toFixed(0)+'%';

  let p=await open(), r=await rows(p,'NVDA'), t=real.tickers.NVDA;
  assert.equal(r.business.chip,'Strong'); assert.equal(r.business.line,`Profit margin ${pct(t.pm)}, operating ${pct(t.om)}, return on equity ${pct(t.roe)}.`);
  assert.match(r.business.panel,/SEC filings.*10-Q filed/); assert.match(r.growth.line,new RegExp('Sales \\+'+(t.rg*100).toFixed(0)+'%'));
  assert.equal(r.valuation.chip,'No P/E yet'); assert.match(r.valuation.line,/service you dropped/);
  const all=await p.evaluate(()=>document.getElementById('az-result').textContent);
  assert.doesNotMatch(all,/22\.4|0\.78|9999|77\.7|Cheap for its growth/,'nothing from a dropped service is on the page');
  assert.equal(r.data.chip,'Usable, with gaps','a missing answer is never called Complete'); assert.match(r.data.line,/No answer for Valuation/);
  r=await rows(p,'MSFT'); assert.equal(r.valuation.chip,'P/E 31.5'); assert.match(r.valuation.panel,/Robinhood, Dec 28/); assert.match(r.valuation.panel,/Why no Cheap or Rich/);
  assert.match(r.risk.line,/Earnings in 21 days, inside the 2–6 week window/);
  if(shots)for(const [w,h] of [[390,844],[466,677],[960,676]]){await p.setViewportSize({width:w,height:h});await rows(p,'MSFT');if(await p.locator('.azl-row[data-k=business]').getAttribute('aria-expanded')!=='true')await p.locator('.azl-row[data-k=business]').click();await p.locator('.azl-board').screenshot({path:`${shots}/msft-open-${w}.png`});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,w+': no sideways scroll');}
  await p.evaluate(()=>window.azBrowseOpen()); assert.ok(await p.evaluate(()=>/Biz/.test([...document.querySelectorAll('.az-br-row')].find(x=>/^NVDA/.test(x.textContent.trim())).textContent)),'Browse marks a ratable company'); await p.context().close();

  // an old quarter is shown as old and never rated; a missing ticker and a file that will not load say so
  const aged=structuredClone(real); aged.tickers.NVDA.end='2026-01-31'; delete aged.tickers.MSFT;
  p=await open({file:aged}); r=await rows(p,'NVDA'); assert.equal(r.business.chip,'Unknown'); assert.match(r.business.panel,/\(old\)/); assert.match(r.growth.line,/it is old/);
  r=await rows(p,'MSFT'); assert.equal(r.business.chip,'Unknown'); assert.match(r.business.line,/Not collected for this ticker yet/); await p.context().close();
  p=await open({status:404}); r=await rows(p,'NVDA'); assert.equal(r.business.chip,'Unknown'); assert.match(r.business.line,/did not load/i); assert.ok(r.swing.line.length>10,'the price answers still work'); await p.context().close();

  // v345: earnings dates come from the calendar the day's first refresh saves. A name the calendar asked about and
  // found nothing for is a checked answer; a name it never asked about, or a calendar about to run out, is still a gap.
  const cal=structuredClone(live); for(const k of Object.keys(cal.recorded))if(/EARNINGS_CALENDAR/.test(k))delete cal.recorded[k];
  cal.earnings={MSFT:{date:day(21),when:'pm',eps_est:4.85,verified:false}}; cal.earningsWindow={asOf:sample.generatedAt,from:day(0),through:day(44),symbols:['MSFT','NVDA']};
  p=await open({data:cal}); r=await rows(p,'MSFT');
  assert.match(r.risk.line,/Earnings in 21 days \(date not confirmed\), inside the 2–6 week window/); assert.match(r.risk.panel,/has not confirmed this date/);
  r=await rows(p,'NVDA'); assert.doesNotMatch(r.risk.line,/next earnings date/,'a quiet calendar is a checked answer'); assert.match(r.risk.panel,/None through [A-Z][a-z]{2} \d+/); assert.match(r.risk.panel,/calendar checked [A-Z][a-z]{2} \d+/);
  assert.equal(await p.evaluate(()=>window._earnMap().MSFT.date),day(21),'Today and the strip read the same dates'); await p.context().close();
  const late=structuredClone(cal); late.earningsWindow.through=day(10); late.earningsWindow.symbols=['NVDA'];
  p=await open({data:late}); r=await rows(p,'NVDA'); assert.match(r.risk.line,/Not checked:[^.]*next earnings date/,'a calendar about to run out does not cover a swing hold'); assert.match(r.risk.panel,/too near its end/);
  const gone=structuredClone(cal); gone.earningsWindow.symbols=['MSFT'];
  await p.context().close(); p=await open({data:gone}); r=await rows(p,'NVDA'); assert.match(r.risk.line,/Not checked:[^.]*next earnings date/,'a name the calendar never asked about stays a gap'); assert.match(r.risk.panel,/No date in this snapshot/); await p.context().close();
  assert.deepEqual(errors,[],'no page errors');
  console.log('company numbers: filings rated and dated, dropped services never shown, gaps named, earnings dates from the saved calendar');
}
if(process.argv[1]&&process.argv[1].endsWith('company-numbers-checks.mjs')){
  const {chromium}=await import(process.env.PF_PLAYWRIGHT||'playwright'), base=process.env.PF_PREVIEW_URL||'http://127.0.0.1:8767/';
  const browser=await chromium.launch(process.env.PF_CHROME?{executablePath:process.env.PF_CHROME}:{});
  try{await runCompanyNumberChecks({browser,base,sample:await(await fetch(base+'data.json')).json(),shots:process.env.PF_SHOTS||null});}finally{await browser.close();}
}
