// Synthetic only. The morning ticket must lead to the same self-directed
// stock P&L, account return and positions even when the previous session was Agentic.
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
    data.generatedAt=data.main.asOf='2026-12-07T16:00:00Z';
    // A losing pre-launch interval must never leak into the launch-period return.
    data.main.equityHistory=[
      {t:'2026-11-03',equity:2000,cumFlow:0},
      {t:'2026-11-04',equity:1000,cumFlow:0},
      {t:'2026-11-05',equity:1625,cumFlow:500},
      {t:'2026-12-07',equity:1625,cumFlow:500}
    ];
    const fill=(date,side,priceAt)=>({id:date+'-sd',date,source:'orders',kind:side==='BUY'?'deploy':'raise',
      trades:[{sym:'TEST',side,shares:2,dollars:2*priceAt,priceAt}]});
    data.main.decisions={decisions:[fill('2026-11-06','BUY',100),fill('2026-11-09','SELL',187.5)]};
    data.main.positions=[];
    data.main.orderHistoryRefresh={status:'fetched',historicalCoverage:'fetched',coveredFrom:'2026-11-06',attemptedAt:data.generatedAt};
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
    // Test the loaded browser dependencies on an open holding too.
    assert.equal(await p.evaluate(()=>{
      const t='2026-12-07T16:00:00Z';
      const m={...window.__DATA.main,positions:[{symbol:'TEST',qty:2}],
        decisions:{decisions:[window.__DATA.main.decisions.decisions[0]]}};
      return window.ApexStockResults.calculate(m,{TEST:{_fetchedAt:t,last_trade_at:t,last_trade_price:110}},t).open;
    }),20);
    assert.deepEqual(await state(),['plan','main']);
    const headline=/Stock P&L.*\+\$175\.00/s;
    const caption=/Nov(?:ember)? 6.*Excludes IREN/is;
    assert.match(await line.innerText(),headline);
    assert.match(await line.innerText(),caption);
    assert.match(await line.innerText(),/Dec(?:ember)? 7, 2026/);
    // The holdings benchmark can be missing independently of recorded trades.
    assert.deepEqual(await p.evaluate(()=>{
      const host=document.createElement('div');
      host.innerHTML=apexRecordedMetric();
      return [host.querySelector('[data-apex-recorded-return]').textContent.includes('+$175.00'),
        host.querySelector('[data-apex-account-period]').textContent.includes('12.50%')];
    }),[true,true]);
    assert.doesNotMatch(await line.innerText(),/12\.50?%/);
    assert.equal(await nav.count(),1);
    assert.ok(await nav.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await p.evaluate(()=>setPrivacy(true));
    assert.doesNotMatch(await nav.innerHTML(),/\$\d|0741|3900|1625/);
    await button('performance').click();
    assert.deepEqual(await state(),['performance','main']);
    const recorded=p.locator('#app #perf-content [data-apex-recorded-return]');
    await recorded.waitFor();
    assert.doesNotMatch(await recorded.innerText(),/\$\d/);
    await p.evaluate(()=>setPrivacy(false));
    assert.match(await recorded.innerText(),headline);
    const period=p.locator('#app #perf-content [data-apex-account-period]');
    await period.waitFor();
    assert.match(await period.innerText(),/12\.50?%/);
    assert.match(await period.innerText(),/estimat/i);
    assert.match(await period.innerText(),/Nov(?:ember)? 4.*Dec(?:ember)? 7.*2026/s);
    assert.doesNotMatch(await period.innerText(),/Nov(?:ember)? 3\b/);
    const history=p.locator('#app #perf-content details[data-apex-all-history]');
    assert.equal(await history.count(),1);
    assert.equal(await history.evaluate(el=>el.open),false,'pre-launch history starts folded');
    assert.match(await history.textContent(),/Nov(?:ember)? 3/);
    assert.match(await history.textContent(),/[−-]43\.75%/,'full history retains the pre-launch loss');
    assert.equal(await period.locator('.apex-return-line').isVisible(),true);
    await p.evaluate(()=>setPrivacy(true));
    assert.ok(await recorded.evaluate(el=>el===el.parentElement.firstElementChild));
    assert.doesNotMatch(await p.locator('#ex-context').innerText(),/0741|3900/);
    assert.equal(await period.locator('.apex-return-line').isVisible(),false);
    assert.equal(await history.isVisible(),false);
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
    await p.evaluate(()=>{
      const m=__DATA.main;
      window.__savedApexDecisions=m.decisions;
      delete m.decisions;
      PFExperience.refreshBlocks();
    });
    assert.match(await line.innerText(),/unavailable/i);
    await p.evaluate(()=>{
      const m=__DATA.main;
      m.decisions=structuredClone(window.__savedApexDecisions);
      Object.assign(m.decisions.decisions[1].trades[0],{priceAt:100,dollars:200});
      PFExperience.refreshBlocks();
    });
    assert.match(await line.innerText(),/Stock P&L.*\$0\.00/);
    await p.evaluate(()=>{__DATA.main.decisions=window.__savedApexDecisions;PFExperience.refreshBlocks();});
    assert.match(await line.innerText(),headline);
    await p.setViewportSize({width:951,height:669});
    await p.evaluate(()=>PFDuo.setMode('book'));
    const book=p.locator('#pf-book .bk-apex-perf');
    await book.waitFor();
    assert.match(await book.innerText(),headline);
    assert.match(await book.innerText(),caption);
    assert.equal(await book.locator('.bk-spark').count(),0,'no all-history chart next to stock P&L');
    assert.equal(await line.isVisible(),false,'Book already shows performance');
    assert.equal(await button('performance').isVisible(),true);
    await button('performance').click();
    await recorded.waitFor();
    await visibleReturn();
    assert.deepEqual(await state(),['performance','main']);
    await p.goBack();
    await book.waitFor();
    assert.deepEqual(await state(),['plan','main']);
    await p.evaluate(()=>setPrivacy(true));
    await book.filter({hasText:/hidden/i}).waitFor();
    assert.doesNotMatch(await book.innerHTML(),/\$\d/);
    await book.click();
    await visibleReturn();
    assert.deepEqual(await state(),['performance','main']);
    assert.doesNotMatch(await recorded.innerText(),/\$\d/);
    await p.goBack();
    await book.waitFor();
    assert.deepEqual(await state(),['plan','main']);
    await p.evaluate(()=>setPrivacy(false));
    await book.filter({hasText:headline}).waitFor();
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
