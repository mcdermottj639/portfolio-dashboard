// On a weak signal the app opens with the saved numbers while the new ones are still on their way.
// offline-browser.mjs tests the offline worker's half. Here its answers are played and the real page
// reacts: it says so beside the date, then brings the new numbers in. today-viewport-browser.mjs runs this.
import assert from 'node:assert/strict';
import {encryptEnvelope} from '../producer/emit.mjs';

export async function checkWeakSignal(browser, {base, sample, stub}) {
  const pass = 'synthetic-dashboard';
  const numbers = async (label, minute, zip) => ({
    published: new Date(Date.UTC(2026, 0, 5, 15, minute)).toUTCString(),
    file: await encryptEnvelope(JSON.stringify({...sample, generatedAtLabel: label}), pass, {zip})
  });
  // Each file comes in either form: the encrypted text, or the smaller one that was gzipped first.
  for (const [width, height, reads, before, after] of [[500, 720, false, 'text', 'gzip'], [500, 720, true, 'gzip', 'gzip'], [960, 676, false, 'text', 'text'], [320, 568, true, 'gzip', 'text']]) {
    const saved = await numbers('Saved, 9:41 AM', 0, before === 'gzip'), fresh = await numbers('Fresh, 10:43 AM', 30, after === 'gzip');
    const page = await browser.newPage({viewport:{width,height}, timezoneId:'America/New_York', serviceWorkers:'block'});
    let arrive, openings = 0, waits = 0;
    const arrived = new Promise(resolve=>{arrive = resolve;});
    await page.addInitScript(stub);
    await page.addInitScript(pass=>localStorage.setItem('pf_pass', pass), pass);
    await page.route('https://**/*', r=>r.request().url().startsWith(base) ? r.continue() : r.abort());
    await page.route(/\/data\.json(?:\?.*)?$/, async r=>{
      const send = (n, headers = {})=>r.fulfill({json:n.file, headers:{'last-modified':n.published, ...headers}});
      if (r.request().method() === 'HEAD') return r.fulfill({status:200, headers:{'last-modified':fresh.published}});
      if (r.request().headers()['x-portfolio-wait']) {
        if (!waits++) return send(saved, {'x-portfolio-newer':'arriving'}); // held as long as Safari allows: ask again
        await arrived; return send(fresh);
      }
      return openings++ ? send(fresh) : send(saved, {'x-portfolio-newer':'arriving'});
    });
    await page.goto(base);
    const says = text=>page.waitForFunction(text=>document.querySelector('#pf-fresh-left')?.textContent.includes(text), text, {timeout:15000});
    await says('Saved, 9:41 AM · updating…');
    await page.waitForFunction(()=>/\$\d/.test(document.querySelector('#ex-combined-equity')?.textContent || ''));
    assert.ok(await page.locator('#pf-fresh-left').evaluate(el=>el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth), width + ': the date and the note both fit');
    if (reads) { await page.mouse.move(width / 2, height / 2); await page.mouse.wheel(0, 200); await page.waitForTimeout(100); }
    arrive();
    await says(reads ? 'Portfolio updated · tap ↻' : 'Fresh, 10:43 AM');
    assert.equal(openings, reads ? 1 : 2, reads ? 'the page stays put for someone who is reading' : 'an untouched page loads the new numbers by itself');
    await page.close();
  }
  // Nothing saved on this device: no error while the file is still on its way.
  const fresh = await numbers('Fresh, 10:43 AM', 30, true);
  const page = await browser.newPage({viewport:{width:500,height:720}, timezoneId:'America/New_York', serviceWorkers:'block'});
  let looks = 0;
  await page.addInitScript(stub);
  await page.addInitScript(pass=>localStorage.setItem('pf_pass', pass), pass);
  await page.route('https://**/*', r=>r.request().url().startsWith(base) ? r.continue() : r.abort());
  await page.route(/\/data\.json(?:\?.*)?$/, r=>looks++ ? r.fulfill({json:fresh.file, headers:{'last-modified':fresh.published}})
    : r.fulfill({status:503, json:{error:'weak signal — still downloading'}, headers:{'x-portfolio-newer':'arriving'}}));
  await page.goto(base);
  await page.waitForFunction(()=>document.querySelector('#pf-fresh-left')?.textContent.includes('Fresh, 10:43 AM') && /\$\d/.test(document.querySelector('#ex-combined-equity')?.textContent || ''), null, {timeout:15000});
  assert.equal(looks, 2);
  await page.close();
}
