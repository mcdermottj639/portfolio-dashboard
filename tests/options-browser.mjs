// Synthetic only. Run against tests/preview.mjs. No real credentials or remote requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {mockApexFeeds} from './apex-live-fixture.mjs';
const runtime=await import(process.env.PF_PLAYWRIGHT||'playwright');
const engine=process.env.PF_BROWSER||'chromium';
const browser=await runtime[engine].launch(engine==='chromium'?{...(process.env.PF_CHROME?{executablePath:process.env.PF_CHROME}:{}),args:['--no-sandbox','--disable-dev-shm-usage']}:{});
const sample=JSON.parse(fs.readFileSync('tmp/experience-preview/sample.json','utf8'));
const clock='2026-12-17T14:41:00.000Z';
const common={underlying:'DEMO',underlyingPx:13.58,strike:15,costBasis:14.37,iv:118,delta:.45,
  covered:true,dte:28,expiration:'2027-01-15',live:true,ivRank:1,bid:1.21,ask:1.31};
sample.options.asOf=clock;
sample.options.ideas.ideas.unshift({...common,confidence:60,pop:24,annYield:136,strategy:'Covered call',
  optSide:'short',optType:'call',direction:'Income',premium:1.26,income:142,thesis:['Defined-risk income']});
sample.options.positions.push({...common,contracts:1,type:'call',side:'short',premium:126,perShare:1.26,
  breakeven:16.26,assignProb:45,mark:1.24});
sample.agentic.positions.push({symbol:'DEMO',qty:200,avgCost:88.88,px:13.58});
const stub=fs.readFileSync('producer/privacy-audit.mjs','utf8').match(/const CHART_STUB = `([\s\S]*?)`;/)[1];
try{
 const page=await browser.newPage({viewport:{width:466,height:677},timezoneId:'America/New_York',serviceWorkers:'block'});
 const errors=[], writes=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))writes.push(r.method());});
 await page.addInitScript(stub);
 await page.route('https://**/*',r=>r.abort());
 await page.route(/\/data\.json(?:\?.*)?$/,r=>r.fulfill({json:sample}));
 await mockApexFeeds(page);
 await page.goto('http://127.0.0.1:8767/');
 await page.waitForFunction(()=>window.__SNAP&&window.PFJourney);
 await page.evaluate(()=>{setAccount('agentic');switchTab('options');});
 const card=page.locator('[data-oc-idea]').filter({hasText:'DEMO'});
 const compare=card.locator('.oc-compare');
 await card.waitFor({state:'visible',timeout:6000});
 const position=page.locator('#options-app .picks-grid2 > .card:not([data-oc-idea])').filter({hasText:'DEMO'}).first();
 assert.match(await position.textContent(),/Cost break-even\$13.11/);
 assert.doesNotMatch(await position.textContent(),/Assign odds|ITM odds|88\.88/);
 assert.doesNotMatch(await card.textContent(),/POP|60%|136%|Defined-risk|88\.88|IV rank 1/);
 for(const word of ['29d','117%','$16.26','$12.32','$13.11','32.1%','55.0%','9.3%'])assert.ok((await card.textContent()).includes(word),word);
 assert.ok(await card.evaluate(el=>[...el.querySelectorAll('a')].every(a=>!/(14\.37|13\.11|88\.88)/.test(decodeURIComponent(a.href)))));
 await page.locator('#opt-idea-dir').selectOption('Income');
 await page.locator('#opt-idea-sort').selectOption('yield');
 await compare.locator('summary').click();
 await card.locator('.oc-model summary').click();
 const field=name=>compare.locator('[name="'+name+'"]');
 await field('end').fill('20');
 await field('strike').fill('18');
 await field('premium').fill('0.50');
 assert.match(await compare.locator('output').textContent(),/Hold\$642.00.*\$268.00−\$374.00.*\$492.00−\$150.00/);
 const views=[[320,690,'standard'],[390,844,'standard'],[466,677,'folded'],[678,453,'folded'],
   [951,669,'standard'],[951,669,'book'],[960,676,'standard'],[960,676,'book'],[1280,800,'standard']];
 for(const [width,height,mode] of views){
   await page.setViewportSize({width,height});
   await page.evaluate(m=>PFDuo.setMode(m),mode);
   await page.waitForTimeout(300);
   await field('end').fill('0');
   assert.match(await compare.locator('output').innerText(),/−\$1232.00/);
   await field('end').fill('20');
   assert.match(await compare.locator('output').innerText(),/−\$374.00/);
   const layout=await card.evaluate(el=>[document.documentElement.scrollWidth-innerWidth,
     ...[...el.querySelectorAll('.oc-panel,.oc-panel output,.oc-panel dd,.oc-panel output span,.oc-panel output b,.pk-m-v')].filter(n=>n.clientWidth).map(n=>n.scrollWidth-n.clientWidth)]);
   assert.ok(Math.max(...layout)<=1,JSON.stringify({engine,width,mode,layout}));
   assert.ok(await card.locator('input').evaluateAll(a=>a.every(i=>i.getBoundingClientRect().height>=44)));
   if(process.env.PF_SCREENSHOT_DIR && [466,960].includes(width))await card.screenshot({path:process.env.PF_SCREENSHOT_DIR+'/oc-'+engine+width+mode+'.png'});
 }
 await field('expiry').fill('2027-02-19');
 assert.match(await compare.locator('output').innerText(),/64 days/);
 await field('premium').fill('');
 assert.doesNotMatch(await compare.locator('output').innerText(),/492\.00/);
 await page.evaluate(()=>setPrivacy(true));
 await page.waitForTimeout(200);
 assert.doesNotMatch(await card.innerText(),/14\.37|13\.11|88\.88/);
 assert.equal(await card.locator('.oc-private:visible').count(),0);
 assert.equal(await position.locator('canvas:visible').count(),0);
 await page.evaluate(()=>setPrivacy(false));
 assert.match(await card.innerText(),/14\.37/);
 await page.reload();
 await page.waitForFunction(()=>window.__SNAP&&window.PFJourney);
 await page.evaluate(()=>switchTab('options'));
 await card.waitFor({state:'visible'});
 assert.equal(await field('strike').inputValue(),'');
 assert.deepEqual(errors,[]); assert.deepEqual(writes,[]);
 console.log(engine,views.length,'views passed, two strikes, switching, masking and reset');
}finally{await browser.close();}
