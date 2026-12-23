// Synthetic only. A local reference must never feed official research, actions,
// another account, or a network request. Exercise the real file picker and IDB.
import {archive,liveFixture} from './apex-live-fixture.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export async function runReferenceChecks({browser,base,sample,stub}) {
  const context=await browser.newContext({viewport:{width:320,height:700},timezoneId:'America/New_York',serviceWorkers:'block'});
  try {
    const p=await context.newPage(), errors=[];
    p.setDefaultTimeout(8000);
    p.on('pageerror',e=>errors.push(e.message));
    const stale={asOf:'2020-01-06T07:13:00-05:00',targets:{},top5:[],heldLevels:[{sym:'NVDA',stop:101.12,tp1:245.34,stopBasis:'held support'}]};
    const listDay='2026-12-30';
    const afterOpen=listDay+'T10:00:00-05:00';
    let scan=stale;
    const privateValue=/123\.47|269\.83/;
    await p.addInitScript(stub);
    await p.route('**/*',r=>{
      const req=r.request(), url=req.url();
      if(req.method()!=='GET'||privateValue.test(url)){errors.push('Unexpected write or reference in a request');return r.abort();}
      if(!url.startsWith(base))return r.abort();
      const path=new URL(url).pathname;
      if(path.endsWith('/data.json'))return r.fulfill({json:sample});
      if(path.endsWith('/data/apex-paper-v29.json'))return r.fulfill({json:archive});
      if(path.endsWith('/data/apex-live-v29.json'))return scan?r.fulfill({json:liveFixture({asOf:scan.asOf})}):r.fulfill({status:404,body:''});
      if(path.endsWith('/data/apex-targets.json'))return scan?r.fulfill({json:scan}):r.fulfill({status:404,body:''});
      if(path.includes('/apex-receipts/'))return r.fulfill({status:404,body:''});
      return r.continue();
    });
    const ticket=p.locator('#apex-ticket'), ref=ticket.locator('[data-apex-reference]');
    const row=ref.locator('[data-ref-symbol="NVDA"]'), official=ticket.locator('[data-apex-ticket-row="NVDA"]');
    const add=ref.locator('summary').filter({hasText:/^Add reported levels$/});
    const manage=ref.locator('summary').filter({hasText:/^Manage reported levels$/});
    const opened=async summary=>{
      await summary.waitFor();
      if(!await summary.evaluate(s=>s.closest('details').open))await summary.click();
    };
    const paused=async()=>{
      await ticket.locator('[data-apex-pause]').waitFor();
      assert.equal(await ticket.getAttribute('data-apex-ticket'),'stale');
      assert.equal(await ticket.locator('[data-side="buy"]').count(),0);
      assert.equal(await ref.evaluate(e=>!!(e.closest('#apex-ticket').querySelector('[data-apex-pause]').compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING)),true);
    };
    const plan=()=>p.evaluate(()=>{
      const {st,out,cfg,research}=window.__PF_APEX_REVIEW;
      return {
        ready:cfg.researchReady, levels:cfg.exitLevels, scan:window.__APEX_TGT,
        actions:Apex.bookLines(st,out,cfg), prompt:Apex.portfolioPrompt(st,out,cfg,research)
      };
    });
    const fit=async label=>{
      await row.waitFor();
      assert.ok(await ref.evaluate(e=>document.documentElement.scrollWidth<=innerWidth+1 &&
        [e,e.closest('#apex-ticket')].every(el=>el.clientWidth>0&&el.scrollWidth<=el.clientWidth+1)),label);
    };
    // Return booleans only. No keys or account records cross the browser boundary.
    const inspectRecord=async()=>{
      if(!(await indexedDB.databases()).some(d=>d.name==='pf_apex_reference'))return null;
      const result=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
      const db=await result(indexedDB.open('pf_apex_reference'));
      try {
        const entry=await result(db.transaction('cache').objectStore('cache').get('current'));
        if(!entry)return null;
        const size=x=>x?.byteLength||x?.length||0;
        return {
          encrypted:entry.key instanceof CryptoKey && !entry.key.extractable && entry.key.algorithm.name==='AES-GCM' &&
            size(entry.iv)>0 && size(entry.ciphertext)>16,
          plain:/123\.47|269\.83/.test(JSON.stringify([entry,localStorage,sessionStorage]))
        };
      } finally { db.close(); }
    };
    const saved=()=>p.evaluate(inspectRecord);

    // The v2.9 ticket uses this Wednesday on both sides of the legacy 09:30 cutoff.
    for(const instant of [listDay+'T08:00:00-05:00',afterOpen]){
      await p.goto('about:blank');
      await p.clock.setFixedTime(new Date(instant));
      await p.goto(base+'#apex-ticket');
      await p.waitForFunction(()=>window.__PF_APEX_REVIEW?.cfg?.researchStatus?.state==='stale');
      assert.equal(await p.evaluate(()=>window.__PF_APEX_REVIEW.cfg.researchStatus.dueDate),listDay);
      await add.waitFor();
    }
    await paused();
    assert.equal(await add.evaluate(s=>s.closest('details').open),false);
    const original=await plan();
    assert.equal(original.ready,false);
    assert.match(await official.textContent(),/101\.12[\s\S]*245\.34/);
    const day=await p.evaluate(()=>Apex.researchStatus(window.__APEX_TGT).dueDate);
    const pretty=new Date(day+'T12:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'});
    const upload=async extra=>{
      await opened(add);
      const csv=['date,symbol,stop,take_profit',day+',NVDA,123.47,269.83',day+','+extra,''].join('\r\n');
      await ref.locator('input[type=file]').setInputFiles({name:'synthetic.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
    };
    const loaded=async()=>{
      await manage.waitFor();
      await row.waitFor();
      assert.equal(await manage.evaluate(s=>s.closest('details').open),false);
      assert.match(await row.innerText(),/\$123\.47/);
      assert.match(await row.innerText(),/\$269\.83/);
      const text=await ref.innerText();
      assert.match(text,/unverified/i);
      assert.ok(text.includes(day)||text.includes(pretty),'reported date visible');
      assert.doesNotMatch(text,/IREN|ZZZZ/);
      assert.equal(await ref.locator('[data-ref-symbol]').count(),1);
      await paused();
    };

    await upload('IREN,10.00,85.00');
    await ref.locator('[role=status]').filter({hasText:/Check the file/i}).waitFor();
    assert.equal(await ref.locator('[data-ref-symbol]').count(),0,'core rejects the entire upload');
    assert.equal(await saved(),null);
    await upload('ZZZZ,17.00,29.00');
    await loaded();
    assert.deepEqual(await plan(),original,'import cannot change official research, actions or confirmation');
    assert.doesNotMatch(await official.textContent(),privateValue);
    assert.deepEqual(await saved(),{encrypted:true,plain:false});
    await fit('320px');
    await p.reload();
    await loaded();
    assert.deepEqual(await plan(),original);

    await p.evaluate(()=>setPrivacy(true));
    await ref.waitFor({state:'hidden'});
    assert.doesNotMatch(await ticket.innerText(),privateValue);
    await p.evaluate(()=>setPrivacy(false));
    await row.waitFor();
    await p.evaluate(()=>PFExperience.navigate('plan',{account:'agentic'}));
    await p.waitForFunction(()=>PFExperience.account==='agentic');
    assert.equal(await ref.isVisible(),false,'reference is private to Apex even for a shared ticker');
    assert.doesNotMatch(await p.locator('body').innerText(),privateValue);
    await p.evaluate(()=>PFExperience.navigate('plan',{account:'main'}));
    await loaded();
    await p.setViewportSize({width:951,height:669});
    await p.evaluate(()=>PFDuo.setMode('book'));
    await p.locator('#pf-book .bk-perf').waitFor();
    await opened(manage);
    await fit('Book with management controls open');
    await ref.getByRole('button',{name:'Remove levels',exact:true}).click();
    await add.waitFor();
    assert.equal(await row.count(),0);
    assert.equal(await saved(),null);
    await p.evaluate(()=>PFDuo.setMode('standard'));
    await p.setViewportSize({width:390,height:844});
    // A missing feed also accepts local context. A new official scan supersedes
    // that context permanently, even if the next launch cannot fetch the feed.
    scan=null;
    await p.goto(base+'#apex-ticket');
    await p.reload();
    await p.waitForFunction(()=>window.__PF_APEX_REVIEW?.cfg?.researchStatus?.state==='missing');
    await add.waitFor();
    assert.equal(await row.count(),0,'removal survived reload');
    await upload('ZZZZ,17.00,29.00');
    await loaded();
    scan={...stale,asOf:afterOpen,heldLevels:[{sym:'NVDA',stop:145.67,tp1:260.45,stopBasis:'new support'}]};
    await p.evaluate(()=>loadApexTargets());
    await p.waitForFunction(()=>window.__PF_APEX_REVIEW?.cfg?.researchReady===true);
    await ref.waitFor({state:'detached'});
    assert.equal(await ticket.locator('[data-apex-pause]').count(),0);
    assert.match(await official.textContent(),/145\.67[\s\S]*260\.45/);
    assert.doesNotMatch(await ticket.textContent(),privateValue);
    // Retirement uses a second transaction after decryption. Wait for the
    // actual deletion before simulating another launch.
    await p.waitForFunction(async day=>await ApexReference.read(day)===null,day);
    scan=stale;
    await p.reload();
    await p.waitForFunction(()=>window.__PF_APEX_REVIEW?.cfg?.researchStatus?.state==='stale');
    await add.waitFor();
    assert.equal(await saved(),null,'official scan cleared the local record');
    assert.equal(await row.count(),0);
    assert.deepEqual(errors,[]);
  } finally { await context.close(); }
}

if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const {chromium}=await import(process.env.PF_PLAYWRIGHT||'playwright');
  const base=(process.env.PF_PREVIEW_URL||'http://127.0.0.1:8767/').replace(/\/?$/,'/');
  const sample=JSON.parse(readFileSync('tmp/experience-preview/sample.json','utf8'));
  const stub=readFileSync('producer/privacy-audit.mjs','utf8').match(/const CHART_STUB = `([\s\S]*?)`;/)[1];
  const browser=await chromium.launch({executablePath:process.env.PF_CHROME||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{await runReferenceChecks({browser,base,sample,stub});console.log('Apex reference checks PASS');}
  finally{await browser.close();}
}
