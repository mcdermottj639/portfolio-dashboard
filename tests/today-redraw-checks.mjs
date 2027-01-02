// Today redraws once a minute. These checks hold what is on screen steady through
// that, and after a tap. Synthetic data only; today-viewport-browser.mjs runs them.
import assert from 'node:assert/strict';
import {mockApexFeeds} from './apex-live-fixture.mjs';

async function open(browser, {base, sample, stub}, width, height, mode='standard') {
  const page = await browser.newPage({viewport:{width,height}, timezoneId:'America/New_York', serviceWorkers:'block'});
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  await page.addInitScript(stub);
  // Keep the once-a-minute timers, so a check can fire them instead of waiting.
  await page.addInitScript(()=>{
    const native = window.setInterval;
    window.__minute = [];
    window.setInterval = (fn,ms,...rest)=>{ if (ms===60000) window.__minute.push(fn); return native(fn,ms,...rest); };
  });
  await page.route('https://**/*', r=>r.request().url().startsWith(base) ? r.continue() : r.abort());
  await page.route(/\/data\.json(?:\?.*)?$/, r=>r.fulfill({json:sample}));
  await mockApexFeeds(page);
  await page.goto(base);
  // Every feed redraws Today when it arrives, so wait for the last one too.
  await page.waitForFunction(()=>window.__SNAP && window.PFJourney && window.__APEX_TGT!=null &&
    window.__APEX_PAPER!==undefined && Array.isArray(window.publishedApexHeldLevels?.()));
  await page.evaluate(m=>{PFDuo.setMode(m);PFExperience.navigate('today');}, mode);
  await page.waitForSelector('html[data-duo-layout="'+mode+'"]');
  await settle(page);
  return {page, done:async()=>{assert.deepEqual(errors,[]);await page.close();}};
}
// Longer than the app's own 60 ms redraw delay and its two-frame scroll.
const settle = page=>page.waitForTimeout(300);
async function minute(page) {
  await page.evaluate(()=>{
    document.querySelector('#page-ex-today .td-shell').dataset.before='';
    for (const tick of window.__minute) tick();
  });
}
async function redraw(page) {
  await minute(page);
  await page.waitForFunction(()=>!document.querySelector('#page-ex-today .td-shell[data-before]'));
  await settle(page);
}

async function pageKeepsPlace(browser, setup) {
  const {page,done} = await open(browser,setup,500,720);
  const place = ()=>page.evaluate(()=>[scrollY,document.querySelector('.td-movers').getBoundingClientRect().top].map(Math.round));
  for (const y of [1500,99999]) {
    await page.evaluate(top=>scrollTo({top,behavior:'instant'}),y);
    await settle(page);
    const before = await place();
    assert.ok(before[0]>=1500,'the sample page is long enough to scroll');
    for (let i=0; i<2; i++) await redraw(page);
    assert.deepEqual(await place(),before,'the minute redraw keeps the place on the page');
  }
  await done();
}

async function readerStaysOpen(browser, setup) {
  const {page,done} = await open(browser,setup,500,720);
  const reader = page.locator('.pv-chart .eqv-reader');
  const previous = reader.locator('.eqv-prev');
  await page.locator('.pv-chart .eqv-plot').click();
  await reader.waitFor();
  await previous.click();
  await previous.focus();
  await settle(page);
  const read = ()=>page.evaluate(()=>({
    text:document.querySelector('.pv-chart .eqv-reader:not([hidden])')?.innerText,
    movers:Math.round(document.querySelector('.td-movers').getBoundingClientRect().top)
  }));
  const before = await read();
  await redraw(page);
  assert.deepEqual(await read(),before,'the minute redraw keeps the date being read and the page position');
  assert.ok(await previous.evaluate(button=>button===document.activeElement),
    'the minute redraw keeps keyboard focus on the chart date control');
  await reader.locator('.eqv-dismiss').click();
  await redraw(page);
  assert.equal(await reader.isVisible(),false,'a closed reader stays closed');
  await page.locator('.pv-chart .eqv-plot').click();
  await reader.waitFor();
  await page.evaluate(()=>{PFExperience.navigate('markets');PFExperience.navigate('today');});
  await settle(page);
  assert.equal(await reader.isVisible(),false,'leaving the page closes the reader');
  await done();
}

async function listKeepsPlace(browser, setup) {
  const {page,done} = await open(browser,setup,500,720);
  const list = page.locator('.td-atlas .pa-list'), place = ()=>list.evaluate(e=>[e.scrollTop,Math.round(scrollY)]);
  await page.locator('.td-atlas [data-atlas-view="list"]').click();
  await list.evaluate(e=>{
    scrollBy({top:e.getBoundingClientRect().top-150,behavior:'instant'});
    e.scrollTop = e.scrollHeight;
  });
  await settle(page);
  const before = await place();
  assert.ok(before[0]>40,'the sample list scrolls');
  for (let i=0; i<2; i++) await redraw(page);
  assert.deepEqual(await place(),before,'the minute redraw keeps the place in the list and on the page');
  await page.locator('.td-atlas [data-atlas-metric]:not([aria-pressed="true"])').first().click();
  await settle(page);
  assert.equal((await place())[0],0,'a new sort order starts at the top');
  await done();
}

async function pickerStaysOpen(browser, setup) {
  const {page,done} = await open(browser,setup,500,720);
  const picked = await page.locator('.td-atlas [data-atlas-pick]').evaluate(el=>{
    window.__picker = el;
    el.focus();
    el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
    return el.value = [...el.options].find(o=>o.value).value;
  });
  const now = ()=>page.evaluate(()=>[window.__picker.isConnected,document.activeElement===window.__picker,window.__picker.value]);
  await minute(page);
  await settle(page);
  assert.deepEqual(await now(),[true,true,picked],'the redraw waits for an open picker, which keeps its focus and choice');
  await page.evaluate(()=>{const real=Date.now;Date.now=()=>real()+61000;});
  await redraw(page); // The wait ends after a minute, so ages on Today stay current.
  await done();
}

async function holdingOpensInView(browser, setup) {
  // gap = where the map starts below the header, or below the pinned upper half of Folded.
  for (const [width,height,mode,gap,account] of [[466,677,'folded',60],[960,676,'folded',-120],
    [320,568,'standard',10],[960,676,'standard',40,'agentic']]) {
    const {page,done} = await open(browser,setup,width,height,mode);
    const label = `${width}x${height} ${mode}${account ? ' '+account : ''}`;
    const covered = ()=>page.evaluate(()=>window.__pfTopOffset?.()||90);
    if (account) await page.evaluate(account=>PFExperience.navigate('accounts',{account}),account);
    await settle(page);
    const at = await page.evaluate(async gap=>{
      window.__map = [...document.querySelectorAll('.pf-atlas')].find(e=>e.getClientRects().length);
      const top = window.__map.querySelector('.pa-grid').getBoundingClientRect().top;
      scrollBy({top:top-(window.__pfTopOffset?.()||90)-gap,behavior:'instant'});
      await new Promise(done=>setTimeout(done,200));
      for (const cell of window.__map.querySelectorAll('.pa-cell')) {
        const r = cell.getBoundingClientRect(), x = r.x+r.width/2, y = r.y+r.height/2;
        if (cell.contains(document.elementFromPoint(x,y))) return {x,y};
      }
    },gap);
    assert.ok(at,label+': a holding can be tapped');
    await page.mouse.click(at.x,at.y);
    await settle(page);
    const card = await page.evaluate(()=>{
      const close = window.__map.querySelector('[data-atlas-close]'), r = close.getBoundingClientRect();
      return {top:Math.round(window.__map.querySelector('.pa-selected').getBoundingClientRect().top),
        reachable:close.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
    });
    const edge = Math.round(await covered());
    assert.ok(card.top>=edge-1 && card.reachable,`${label}: the opened card starts in view (${card.top}, covered to ${edge})`);
    if (mode==='folded') {
      await page.evaluate(()=>{PFExperience.navigate('markets');PFExperience.navigate('today');scrollTo(0,0);});
      await settle(page);
      await page.locator('.pv-jump button',{hasText:'Chart'}).evaluate(b=>b.click());
      await settle(page);
      const top = Math.round(await page.locator('.pv-chart').evaluate(e=>e.getBoundingClientRect().top));
      assert.ok(top>=await covered()-2,`${label}: Chart lands below the pinned half (${top})`);
    }
    await done();
  }
}

export const todayRedrawChecks = {pageKeepsPlace, readerStaysOpen, listKeepsPlace, pickerStaysOpen, holdingOpensInView};
export async function checkTodayRedraw(browser, setup) {
  for (const check of Object.values(todayRedrawChecks)) await check(browser,setup);
}
