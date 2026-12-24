// When the data file cannot load, nothing is known about the accounts. A balance of
// $0.00 would read as an empty account. today-viewport-browser.mjs runs this check.
import assert from 'node:assert/strict';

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
}
