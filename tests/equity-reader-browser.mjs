// With node tests/preview.mjs running. Use PF_BROWSER=webkit for the second engine.
// All data are synthetic. No external feeds, account storage or live URLs.
import {mockApexFeeds} from './apex-live-fixture.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const engine=process.env.PF_BROWSER||'chromium';
const runtime=await import(process.env.PF_PLAYWRIGHT||'playwright');
const data=JSON.parse(fs.readFileSync('tmp/experience-preview/sample.json','utf8'));
const history=values=>values.map((equity,i)=>({t:'2026-12-0'+(1+i),equity}));
data.main.equityHistory=history([1200,0,3050,null,1500]);
data.agentic.equityHistory=history([800,712,922,430,900]);
const stub=fs.readFileSync('producer/privacy-audit.mjs','utf8').match(/const CHART_STUB = \x60([\s\S]*?)\x60;/)[1];
const browser=await runtime[engine].launch();
const cases=[[466,677,'folded'],[960,676,'book'],[320,690,'standard'],
  [1280,800,'standard'],[390,844,'standard'],[960,676,'standard']];

async function check(width,height,mode) {
  const page=await browser.newPage({viewport:{width,height},hasTouch:true,serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))errors.push('write');});
  await page.addInitScript(stub);
  await page.route('https://**/*',r=>r.abort());
  await page.route(/\/data\.json(?:\?.*)?$/,r=>r.fulfill({json:data}));
  await mockApexFeeds(page);
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>
    requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))));
  const ready=()=>page.waitForFunction(()=>window.__SNAP && window.PFJourney &&
    window.__APEX_TGT!=null && Array.isArray(window.publishedApexHeldLevels?.()));
  await page.goto('http://127.0.0.1:8767/');
  await ready();
  await page.evaluate(m=>{PFTheme.set('light');PFDuo.setMode(m);PFExperience.navigate('today');},mode);
  await page.waitForFunction(m=>document.documentElement.dataset.duoLayout===m,mode);
  const panel=page.locator('.pv-chart .eqv-panel'), plot=panel.locator('.eqv-plot');
  await plot.waitFor();
  await settle();
  assert.equal(await plot.getAttribute('aria-valuemax'),'4');
  await plot.tap();
  const box=panel.locator('.eqv-reader');
  await box.waitFor();
  await settle();
  assert.equal(await box.locator('time').textContent(),'Dec 3, 2026');
  assert.deepEqual(await box.locator('strong').allTextContents(),['$3,972.00','$3,050.00','$922.00']);
  assert.ok(await panel.locator('.eqv-tip').isHidden());
  assert.ok(await box.evaluate(b=>[...b.querySelectorAll('button,strong')].every(e=>{
    const r=e.getBoundingClientRect();
    return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) &&
      e.scrollWidth<=e.clientWidth+1 && (e.tagName!=='BUTTON'||(r.width>=44&&r.height>=44));
  })),'reader visible and targets clear of pinned chrome');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));

  // Tap actual screen coordinates. Locator auto-scroll could hide a Folded regression.
  const tap=async selector=>{
    const r=await box.locator(selector).boundingBox();
    await page.touchscreen.tap(r.x+r.width/2,r.y+r.height/2);
    await settle();
  };
  await tap('.eqv-next');
  assert.equal(await box.locator('time').textContent(),'Dec 5, 2026','skip unmatched Dec 4');
  assert.ok(await box.locator('.eqv-next').isDisabled());
  await tap('.eqv-prev');
  await tap('.eqv-prev');
  assert.equal(await box.locator('[data-eqv-part=main]').textContent(),'$0.00','real zero retained');
  await page.evaluate(()=>setPrivacy(true));
  await settle();
  await tap('.eqv-prev');
  assert.ok(await box.locator('.eqv-prev').isDisabled());
  assert.doesNotMatch(await box.innerText(),/\d,\d\d\d|\d+\.\d\d/);
  await page.evaluate(()=>setPrivacy(false));
  await settle();
  await tap('.eqv-dismiss');
  assert.ok(await box.isHidden());
  await plot.press('Home');
  await plot.press('ArrowRight');
  await box.locator('.eqv-prev').press('Enter');
  assert.ok(await plot.evaluate(el=>el===document.activeElement),'earliest date keeps keyboard navigation on the chart');
  await page.keyboard.press('ArrowRight');
  assert.equal(await box.locator('time').textContent(),'Dec 2, 2026');
  await plot.press('Home');
  await plot.press('ArrowRight');
  assert.equal(await box.locator('time').textContent(),'Dec 2, 2026');
  await plot.press('Escape');
  assert.ok(await box.isHidden());
  await plot.press('End');
  await plot.press('ArrowLeft');
  await box.locator('.eqv-next').press('Enter');
  assert.ok(await plot.evaluate(el=>el===document.activeElement),'latest date keeps keyboard navigation on the chart');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await box.locator('time').textContent(),'Dec 3, 2026');
  await panel.locator('[data-eqv-period="All"]').press('Enter');
  assert.ok(await box.isHidden(),'range changes clear the old observation');

  if(width===390) {
    for(const [area,account,value] of [['apex','main','$3,050.00'],['agentic','agentic','$922.00']]) {
      await page.locator('.ex-main [data-ex-area="'+area+'"]').click();
      await page.waitForFunction(a=>PFExperience.route==='accounts' && PFExperience.account===a,account);
      const solo=page.locator('.pv-account .eqv-plot');
      await solo.press('Home');
      await solo.press('ArrowRight');
      await solo.press('ArrowRight');
      assert.deepEqual(await page.locator('.pv-account .eqv-reader strong').allTextContents(),[value]);
      await page.locator('[data-ws-tab="actions"]:visible').click();
      await page.waitForFunction(()=>PFExperience.route==='plan');
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
      await settle();
      assert.equal(await page.evaluate(()=>PFExperience.route),'plan');
      await page.goBack();
      await page.waitForFunction(a=>PFExperience.route==='accounts'&&PFExperience.account===a,account);
      await page.reload();
      // Overview does not load every Today feed. Wait for the scoped chart.
      await page.waitForFunction(a=>window.__SNAP && window.PFJourney &&
        PFExperience.route==='accounts' && PFExperience.account===a,account);
      await solo.waitFor();
      assert.ok(await page.locator('.pv-account .eqv-reader').isHidden());
    }
  }
  assert.deepEqual(errors,[]);
  console.log('PASS',engine,width,height,mode);
  await page.close();
}
try {
  for (const args of cases) await check(...args);
} finally {
  await browser.close();
}
