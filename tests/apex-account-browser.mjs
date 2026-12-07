// Synthetic only. The morning ticket must lead to the same self-directed
// account return and positions even when the previous session was Agentic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export async function runApexAccountChecks({browser,base,sample,stub}) {
  const context=await browser.newContext({viewport:{width:390,height:844},timezoneId:'America/New_York',serviceWorkers:'block'});
  try {
    const p=await context.newPage(), errors=[];
    p.setDefaultTimeout(6000);
    p.on('pageerror',e=>errors.push(e.message));
    const data=structuredClone(sample);
    data.main.equityHistory=[{t:'2026-03-02',equity:1000,cumFlow:0},{t:'2026-03-03',equity:1625,cumFlow:500}];
    data.agentic.equityHistory=[{t:'2026-03-02',equity:1000,cumFlow:0},{t:'2026-03-03',equity:900,cumFlow:0}];
    await p.addInitScript(stub);
    await p.addInitScript(()=>{
      if(!sessionStorage.getItem('ticket-test')){
        localStorage.setItem('pf_acct','agentic');
        sessionStorage.setItem('ticket-test','1');
      }
    });
    await p.route('**/*',r=>{
      const url=r.request().url();
      if(r.request().method()!=='GET'){errors.push('Unexpected write');return r.abort();}
      if(!url.startsWith(base))return r.abort();
      if(/\/data\.json(?:\?|$)/.test(url))return r.fulfill({json:data});
      if(/\/data\/apex-targets\.json(?:\?|$)/.test(url))return r.fulfill({json:{asOf:'2026-01-05T07:13:00-05:00',targets:{},top5:[]}});
      return r.continue();
    });
    await p.goto(base+'#apex-ticket');
    const nav=p.locator('#apex-ticket .ws-ticket-account'), line=nav.locator('.ws-ticket-return');
    const button=key=>nav.locator('[data-ex-route="'+key+'"][data-ex-account="main"]');
    const state=()=>p.evaluate(()=>[PFExperience.route,PFExperience.account]);
    await line.waitFor();
    assert.deepEqual(await state(),['plan','main']);
    assert.match(await line.innerText(),/12\.50?%.*Mar.*2.*3.*2026.*Deposit-adjusted/s);
    assert.equal(await nav.count(),1);
    assert.ok(await nav.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await p.evaluate(()=>setPrivacy(true));
    assert.doesNotMatch(await nav.innerHTML(),/\$\d|0741|3900|1625/);
    await button('performance').click();
    assert.deepEqual(await state(),['performance','main']);
    const recorded=p.locator('#app #perf-content [data-apex-recorded-return]');
    await recorded.waitFor();
    assert.match(await recorded.innerText(),/12\.50?%/);
    assert.ok(await recorded.evaluate(el=>el===el.parentElement.firstElementChild));
    assert.doesNotMatch(await p.locator('#ex-context').innerText(),/0741|3900/);
    assert.equal(await recorded.locator('.apex-return-line').isVisible(),false);
    const visibleReturn=()=>p.waitForFunction(()=>{const r=document.querySelector('#app [data-apex-recorded-return]')?.getBoundingClientRect();return r&&r.top>=0&&r.bottom<=innerHeight;});
    await visibleReturn();
    await p.goBack();
    await nav.waitFor();
    await p.waitForFunction(()=>{const r=document.querySelector('.ws-ticket-account')?.getBoundingClientRect();return r&&r.bottom>0&&r.top<innerHeight;});
    assert.deepEqual(await state(),['plan','main']);
    await button('holdings').click();
    assert.deepEqual(await state(),['holdings','main']);
    await p.locator('#app .ws-pos').first().waitFor();
    assert.doesNotMatch(await p.locator('#app .ws-pos').first().innerText(),/\$\d/);
    await p.reload();
    await p.waitForFunction(()=>window.__SNAP&&window.PFJourney);
    assert.deepEqual(await state(),['holdings','main']);
    await p.evaluate(()=>PFExperience.navigate('plan',{account:'agentic'}));
    assert.equal(await nav.count(),0);
    assert.doesNotMatch(await p.locator('#ex-context').innerText(),/0741|3900/);
    await p.evaluate(()=>setPrivacy(false));
    assert.match(await p.locator('#ex-context').innerText(),/3900/);
    await p.evaluate(()=>PFExperience.navigate('plan',{account:'main'}));
    await nav.waitFor();
    await p.evaluate(()=>{__DATA.main.equityHistory.length=1;PFExperience.refreshBlocks();});
    assert.match(await line.innerText(),/unavailable/);
    await p.evaluate(()=>{__DATA.main.equityHistory.push({t:'2026-03-04',equity:1000,cumFlow:0});PFExperience.refreshBlocks();});
    assert.match(await line.innerText(),/0\.00%/);
    await p.setViewportSize({width:951,height:669});
    await p.evaluate(()=>PFDuo.setMode('book'));
    await p.locator('#pf-book .bk-perf').waitFor();
    assert.equal(await line.isVisible(),false,'Book already shows performance');
    assert.equal(await button('performance').isVisible(),true);
    await button('performance').click();
    await recorded.waitFor();
    await visibleReturn();
    assert.deepEqual(await state(),['performance','main']);
    assert.deepEqual(errors,[]);
  } finally { await context.close(); }
}

if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const {chromium}=await import(process.env.PF_PLAYWRIGHT||'playwright');
  const base=(process.env.PF_PREVIEW_URL||'http://127.0.0.1:8767/').replace(/\/?$/,'/');
  const sample=JSON.parse(readFileSync('tmp/experience-preview/sample.json','utf8'));
  const stub=readFileSync('producer/privacy-audit.mjs','utf8').match(/const CHART_STUB = `([\s\S]*?)`;/)[1];
  const browser=await chromium.launch({executablePath:process.env.PF_CHROME||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{await runApexAccountChecks({browser,base,sample,stub});console.log('Apex account navigation PASS');}
  finally{await browser.close();}
}
