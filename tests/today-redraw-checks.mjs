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
  await page.waitForFunction(()=>window.__SNAP && window.PFJourney && window.__APEX_TGT!=null &&
    Array.isArray(window.publishedApexHeldLevels?.()));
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

async function readerStaysOpen(browser, setup) {
  const {page,done} = await open(browser,setup,500,720);
  const reader = page.locator('.pv-chart .eqv-reader');
  await page.locator('.pv-chart .eqv-plot').click();
  await reader.waitFor();
  await reader.locator('.eqv-prev').click();
  await settle(page);
  const read = ()=>page.evaluate(()=>({
    text:document.querySelector('.pv-chart .eqv-reader:not([hidden])')?.innerText,
    movers:Math.round(document.querySelector('.td-movers').getBoundingClientRect().top)
  }));
  const before = await read();
  await redraw(page);
  assert.deepEqual(await read(),before,'the minute redraw keeps the date being read and the page position');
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

export const todayRedrawChecks = {readerStaysOpen, listKeepsPlace, pickerStaysOpen};
export async function checkTodayRedraw(browser, setup) {
  for (const check of Object.values(todayRedrawChecks)) await check(browser,setup);
}
