// Labels nobody could read: cut off, run together, or sticking out of their card. today-viewport-browser.mjs runs this.
import assert from 'node:assert/strict';
import {mockApexFeeds} from './apex-live-fixture.mjs';

export async function checkLabels(browser, {base, sample, stub}) {
  const pinned = 'Sector Heatmap Dayvs S&P YTD'; // a pin is saved under the card's whole title, switch and all
  for (const [width, height] of [[320, 700], [390, 844], [466, 677], [500, 720], [960, 676]]) {
    const page = await browser.newPage({viewport:{width, height}, timezoneId:'America/New_York', serviceWorkers:'block'}), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(stub);
    await page.addInitScript(t => { if (!sessionStorage.labels) { sessionStorage.labels = 1; localStorage.setItem('pf_pins', JSON.stringify([t])); } }, pinned);
    await page.route('https://**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    await page.route(/\/data\.json(?:\?.*)?$/, r => r.fulfill({json:sample}));
    await mockApexFeeds(page);
    await page.goto(base);
    await page.waitForFunction(() => window.__SNAP && window.PFExperience);
    const go = route => page.evaluate(r => PFExperience.navigate(r, {account:'main'}), route);
    const pins = () => page.evaluate(() => JSON.parse(localStorage.getItem('pf_pins')));

    // Markets: a shortcut carries the name of its card, not the words of the switch beside that name.
    await go('markets');
    await page.locator('#mkt-breadth .risk-line').first().waitFor();
    await page.locator('#mkt-macro .macro-tile').first().waitFor();
    await page.locator('#page-markets .card-nav-chip', {hasText:'Heatmap'}).waitFor({state:'attached'}); // built a moment after the cards
    const chips = await page.locator('#page-markets .card-nav-chip').allTextContents();
    assert.ok(chips.includes('Sector Heatmap'), width + ': the shortcuts read ' + chips.join(' | '));
    const card = page.locator('#markets-app .card:has(#mkt-sectors)').first(), star = card.locator('.pin-btn');
    assert.equal(await star.getAttribute('aria-label'), 'Unpin Sector Heatmap from My view', width + ': a card pinned before is still pinned');
    assert.match(await page.locator('#page-markets > .myview .myview-chip').first().textContent(), /^Sector Heatmap /, width + ': My view');
    await star.evaluate(b => b.click()); assert.deepEqual(await pins(), []);
    await star.evaluate(b => b.click()); assert.deepEqual(await pins(), [pinned], width + ': the saved name has not changed');
    await page.locator('#pf-fresh .pf-find').first().evaluate(b => b.click());
    await page.locator('#pf-find-i').fill('heatmap');
    const found = await page.locator('#pf-find-l .fr-t').allTextContents();
    assert.ok(found.includes('Sector Heatmap') && !found.some(t => /Day(vs|Total)/.test(t)), width + ': Find reads ' + found.join(' | '));
    await page.keyboard.press('Escape');

    // The Macro boxes stay inside their card, and a percentage stays in one piece.
    const past = await page.evaluate(() => {
      const box = document.querySelector('#mkt-macro').getBoundingClientRect();
      return Math.max(...[...document.querySelectorAll('#mkt-macro .macro-tile')].map(t => t.getBoundingClientRect().right - box.right));
    });
    assert.ok(past <= 1, width + ': a Macro box sticks out ' + Math.round(past) + 'px');
    const broken = await page.evaluate(() => [...document.querySelectorAll('#mkt-breadth .risk-line .risk-val')].filter(v => /^[+\-−]?[\d.]+%$/.test(v.textContent.trim())).filter(v => {
      const r = document.createRange(); r.selectNodeContents(v); return new Set([...r.getClientRects()].map(x => Math.round(x.top))).size > 1;
    }).map(v => v.textContent));
    assert.deepEqual(broken, [], width + ': percentages broken over two lines');

    // Decision evidence: two links on one line have room between them.
    await go('decisions');
    await page.getByRole('button', {name:'Analyze a holding →'}).waitFor();
    const gaps = await page.evaluate(() => {
      const links = [...document.querySelector('#page-ex-decisions .ex-card').querySelectorAll('.ex-link')].map(l => l.getBoundingClientRect());
      return links.slice(1).map((r, i) => r.top === links[i].top ? r.left - links[i].right : 99);
    });
    assert.ok(gaps.every(g => g >= 12), width + ': links run together ' + gaps.map(Math.round));

    // Income & Tax: whole account names.
    await go('income');
    const names = page.locator('#app .acct-tbl tbody td:first-child');
    await names.first().waitFor();
    if (width <= 520) await page.waitForFunction(() => document.querySelector('#app .acct-tbl.pf-stack .pj-row-toggle'));
    const cut = await names.evaluateAll(a => a.filter(t => t.scrollWidth > t.clientWidth + 1).map(t => t.textContent.trim().slice(0, 24)));
    assert.deepEqual(cut, [], width + ': account names cut off');
    if (width <= 520) {
      const row = page.locator('#app .acct-tbl tbody tr').first(), open = row.locator('.pj-row-toggle');
      assert.equal(await row.locator('td[data-l="Harvestable"]').isVisible(), false);
      await open.evaluate(b => b.click());
      assert.equal(await row.locator('td[data-l="Harvestable"]').isVisible(), true, width + ': Details still opens the rest');
      const tap = await open.boundingBox(); assert.ok(tap.height >= 44 && tap.x + tap.width <= width, width + ': Details is easy to tap');
    }
    for (const route of ['markets', 'decisions', 'income']) {
      await go(route); await page.waitForTimeout(60);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width + ': ' + route + ' runs off the side');
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('Labels passed: shortcuts, pins, Find, Macro boxes, percentages, links and account names at five widths.');
}
