// When the data file cannot load, nothing is known about the accounts. A balance of
// $0.00 would read as an empty account. today-viewport-browser.mjs runs this check.
import assert from 'node:assert/strict';
import {encryptEnvelope} from '../producer/emit.mjs';

export async function checkFailedLoad(browser, {base, stub}) {
  const page = await browser.newPage({viewport:{width:500,height:720}, timezoneId:'America/New_York', serviceWorkers:'block'});
  await page.addInitScript(stub);
  await page.route('https://**/*', r=>r.request().url().startsWith(base) ? r.continue() : r.abort());
  await page.route(/\/data\.json(?:\?.*)?$/, r=>r.fulfill({status:404,body:''}));
  await page.goto(base);
  await page.waitForFunction(()=>window.__DATA?.error && window.__SNAP && window.PFJourney);
  const shown = selector=>page.locator(selector).innerText();
  await page.evaluate(()=>PFExperience.navigate('today'));
  assert.match(await shown('#page-ex-today'),/Account numbers could not load/);
  await page.evaluate(()=>PFExperience.navigate('accounts',{account:'main'}));
  assert.equal(await shown('#app .h-value'),'—');
  assert.equal(await shown('#snap-content'),'Account numbers could not load.');
  await page.close();
  await checkUnopenable(browser, {base, stub});
}

// A file that can't be opened is not a wrong passphrase. The page says what is wrong in full, asks for nothing
// and keeps the saved passphrase. Only a passphrase that doesn't fit brings up the question.
async function checkUnopenable(browser, {base, stub}) {
  const pass = 'synthetic-dashboard', numbers = JSON.stringify({generatedAtLabel:'Synthetic', recorded:{}, quotes:{}, hist:{}});
  const text = await encryptEnvelope(numbers, pass, {zip:false}), small = await encryptEnvelope(numbers, pass, {zip:true});
  for (const [file, says, {init, saved = pass, width = 500, height = 720} = {}] of [
    [small, 'browser too old — please update it', {init:'delete window.DecompressionStream'}],
    [small, 'browser too old — please update it', {init:'delete window.DecompressionStream', width:960, height:676}],
    [{...small, v:3, zip:'new'}, 'app out of date — close all tabs and reopen it', {width:960, height:676}],
    [{...small, zip:undefined}, 'app out of date — close all tabs and reopen it'],
    [{...text, v:2, zip:'gzip'}, 'snapshot looks corrupt'], // opens with the passphrase, then can't be unpacked
    [text, null, {saved:'something else'}], [small, null, {saved:'something else'}]
  ]) {
    const page = await browser.newPage({viewport:{width,height}, timezoneId:'America/New_York', serviceWorkers:'block'});
    await page.addInitScript(stub);
    if (init) await page.addInitScript(init);
    await page.addInitScript(pass=>localStorage.setItem('pf_pass', pass), saved);
    await page.route('https://**/*', r=>r.request().url().startsWith(base) ? r.continue() : r.abort());
    await page.route(/\/data\.json(?:\?.*)?$/, r=>r.fulfill({json:file}));
    await page.goto(base);
    if (says === null) await page.waitForSelector('#pf-pass-input');
    else {
      await page.waitForFunction(says=>document.querySelector('#pf-fresh-left')?.textContent.includes(says), says, {timeout:15000});
      assert.ok(await page.locator('#pf-fresh-left').evaluate(el=>el.scrollWidth <= el.clientWidth + 1), says + ': readable in full at ' + width);
      assert.equal(await page.locator('#pf-unlock').count(), 0, says + ': does not ask for the passphrase');
      assert.equal(await page.evaluate(()=>localStorage.getItem('pf_pass')), pass, says + ': keeps the saved passphrase');
      assert.match(await page.locator('#page-ex-today').innerText(), /Account numbers could not load/);
    }
    await page.close();
  }
}
