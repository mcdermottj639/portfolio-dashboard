// Run against tests/preview.mjs only. Synthetic account data, no broker calls.
import {mockApexFeeds} from './apex-live-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const {chromium}=await import(process.env.PF_PLAYWRIGHT||'playwright');
const base='http://127.0.0.1:8767/';
const sample=JSON.parse(fs.readFileSync('tmp/experience-preview/sample.json','utf8'));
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
 await page.evaluate(()=>PFExperience.navigate('accounts',{account:'main'}));
 await page.locator('#tech-content .mm-facts').waitFor({timeout:4000});
 const view=page.locator('#tech-content');
 for(const [width,height,mode] of [[951,669,'auto'],[390,844,'standard'],[320,568,'standard'],[466,677,'folded'],[678,453,'folded'],[951,669,'book'],[960,676,'standard']]){
  await page.setViewportSize({width,height});
  await page.evaluate(mode=>PFDuo.setMode(mode),mode); await page.waitForTimeout(260);
  const dims=await page.evaluate(()=>[document.documentElement.scrollWidth,document.querySelector('#tech-content').clientWidth,document.querySelector('#tech-content .mm-facts').scrollWidth]);
  assert.ok(await view.locator('[data-mark]').count()>1);
  assert.ok(dims[0]<=width+1);
  if(width===951&&mode==='auto')assert.ok(dims[1]>760);
  await page.locator('#app [data-sec="technicals"]').screenshot({path:out+'/'+mode+width+'.png'});
 }
 await page.locator('#tech-content [data-legend]').nth(1).click();
 assert.equal(await view.locator('strong').first().textContent(),await view.locator('[data-legend]').nth(1).textContent());
 await view.locator('[data-mark]').first().press('Enter');
 assert.equal(await view.locator('strong').first().textContent(),await page.locator('#fund-content [data-row] [aria-pressed=true]').textContent());
 await page.evaluate(()=>PFTheme.set('dark'));
 await page.locator('#app [data-sec="technicals"]').screenshot({path:out+'/momentum-dark.png'});
 await page.locator('#fund-content [data-view="signals"]').click();
 await page.locator('#fund-content [data-order="delta"]').click();
 const symbols=()=>page.locator('#fund-content [data-row] button').allTextContents();
 const sorted=await symbols();
 const second=page.locator('#fund-content [data-row] button').nth(1);
 await second.click();
 assert.equal(await view.locator('strong').first().textContent(),await second.textContent());
 await page.locator('#fund-content [data-view="facts"]').click();
 assert.deepEqual(await symbols(),sorted);
 assert.match(await page.locator('#fund-content .mm-sort').textContent(),/50-DMA ↓/);
 await page.locator('#fund-content [data-view="signals"]').click();
 assert.deepEqual(await symbols(),sorted);
 await page.locator('#fund-content [data-view="facts"]').click();
 await page.evaluate(()=>setPrivacy(true));await page.waitForTimeout(150);
 assert.doesNotMatch(await page.locator('#fund-content').innerText(),/\$\d/);
 await page.evaluate(()=>setPrivacy(false));
 await page.locator('#app [data-sec="fundamentals"]').screenshot({path:out+'/table.png'});
 await page.evaluate(()=>PFExperience.navigate('accounts',{account:'agentic'}));
 await page.locator('#tech-content-ag .mm').waitFor({timeout:4000});
 assert.deepEqual(errors,[]); assert.deepEqual(writes,[]);console.log('Momentum and valuation PASS');
} finally {await browser.close();}
