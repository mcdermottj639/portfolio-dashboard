// Every card shows the day of its own numbers, and every day count is a calendar count in New York.
// The clock stands on Dec 24 2026, the half day before a holiday. today-viewport-browser.mjs runs this.
import assert from 'node:assert/strict';
import {legacyFixture, mockApexFeeds} from './apex-live-fixture.mjs';

export async function checkTrueDates(browser, {base, sample, stub}) {
  const day = '2026-12-24', latest = '2026-12-24T18:41:00Z', earlier = '2026-12-24T14:41:00Z';
  const data = structuredClone(sample);
  data.generatedAt = latest;
  for (const quote of Object.values(data.quotes)) quote._fetchedAt = latest;
  data.quotes.XLRE._fetchedAt = earlier;                     // one sector price is still from the 9:41 run
  data.fetchDays = {av:'2026-12-02', extfund:'2026-12-02'};  // the macro source stopped on Dec 2
  data.social = {asOf:latest, tickers:{}, trending:[]};      // a popularity list, and nothing for the buzz card
  data.picks.ts = data.flow.asOf = day;
  data.agentic.target.asOf = '2026-12-10';
  data.earnings = {MSFT:{date:'2026-12-23'}, AAPL:{date:day}, IREN:{date:'2026-12-25'}, NVDA:{date:'2026-12-31'}};
  const held = [{sym:'AAA', stop:90, tp1:120, asOf:day}, {sym:'BBB', stop:90, tp1:120}]; // made-up names

  for (const [width, height] of [[500, 720], [960, 676]]) {
    const page = await browser.newPage({viewport:{width, height}, timezoneId:'America/New_York', serviceWorkers:'block'}), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const heard = []; page.on('console', m => { if (m.type() === 'error') heard.push(m.text().slice(0, 240)); });
    await page.clock.setFixedTime(new Date('2026-12-24T19:00:00Z'));
    await page.addInitScript(stub);
    await page.route('https://**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    await page.route(/\/data\.json(?:\?.*)?$/, r => r.fulfill({json:data}));
    await mockApexFeeds(page);
    await page.route(/\/data\/apex-targets\.json(?:\?.*)?$/, r => r.fulfill({json:{...legacyFixture(held), asOf:'2026-12-07T07:13:00-05:00'}}));
    await page.goto(base);
    await page.waitForFunction(() => window.__SNAP && window.PFExperience && window.__APEX_TGT);
    const go = (route, account = 'main') => page.evaluate(([r, a]) => PFExperience.navigate(r, {account:a}), [route, account]);
    // The label a card shows, once it settles on the expected one.
    const shows = async (selector, text, stale, why) => {
      const read = () => page.locator(selector).first().evaluate(e => ({text:(e.dataset.cardUpdated || '').replaceAll('\u00a0', ' '), stale:e.hasAttribute('data-card-stale')}));
      await page.locator(selector).first().waitFor({state:'visible'});
      // Safari's engine can leave a frozen clock's timers waiting while it is asked over and over, so move them along.
      for (let i = 0; i < 160 && (await read()).text !== text; i++) { await page.waitForTimeout(50); await page.clock.runFor(50); }
      if ((await read()).text !== text) {
        const look = () => page.evaluate(sel => { const all = [...document.querySelectorAll(sel)], e = all[0]; return {n: all.length, text: e?.dataset.cardUpdated || '', connected: !!e?.isConnected, hidden: document.hidden, now: performance.now(), timers: globalThis.__pwClock?.controller?.countTimers?.(), labels: document.querySelectorAll('[data-card-updated]').length}; }, selector);
        console.log('DIAG still', width, why, JSON.stringify(await look()));
        await page.waitForTimeout(1500); console.log('DIAG after 1.5 s of real time', JSON.stringify(await look()));
        await page.evaluate(() => { const i = document.createElement('i'); document.body.append(i); i.remove(); });
        await page.waitForTimeout(500); console.log('DIAG after a change to the page', JSON.stringify(await look()));
        await page.clock.runFor(500); console.log('DIAG after moving the clock', JSON.stringify(await look()));
        await page.clock.runFor(61000); console.log('DIAG after a minute on the clock', JSON.stringify(await look()));
        console.log('DIAG console', JSON.stringify(heard.slice(-12)));
      }
      assert.deepEqual(await read(), {text, stale}, width + ': ' + why);
    };
    const next = ' · Next 8:35 AM ET Dec 28';

    await go('markets');
    const market = id => '#markets-app .card:has(#mkt-' + id + ')';
    for (const id of ['index', 'risk']) await shows(market(id), 'Refreshed 1:41 PM ET Dec 24' + next, false, id + ' prices came with the last run');
    for (const id of ['sectors', 'breadth']) await shows(market(id), 'Stale · Refreshed 9:41 AM ET Dec 24' + next, true, id + ' is as old as its oldest price');
    await shows(market('macro'), 'Updated Dec 2 · stale', true, 'macro numbers do not borrow the date of the account snapshot');
    await shows(market('social'), 'Updated: unknown', false, 'an empty card claims no date');

    await go('screens');
    await shows('#screens-app .picks-hero', 'Updated Dec 24', false, 'a scan that records only its day shows that day');
    assert.match(await page.locator('#screens-app .ph-stale').innerText(), /Scan fresh today/, width + ': the page says so too');
    await go('plan', 'agentic');
    await shows('#plan-agentic-app .picks-hero', 'Updated Dec 10', false, 'day 14 is inside the 14-day cycle');
    await go('decisions', 'agentic');
    await shows('#page-ex-decisions .ex-card', 'Updated Dec 10', false, 'the agentic decisions carry the date of the target');
    await go('decisions');
    await page.waitForFunction(() => /Self-directed decisions/.test(document.querySelector('#page-ex-decisions .ex-card')?.innerText || ''));
    await page.waitForTimeout(150);
    assert.equal(await page.locator('#page-ex-decisions .ex-card').first().getAttribute('data-card-updated'), null, width + ': a card of links takes no date from the other account');
    await shows('[data-evidence-symbol="AAA"]', 'Updated Dec 24', false, 'a held name shows its own review, not the date of the file');
    await shows('[data-evidence-symbol="BBB"]', 'Updated 7:13 AM ET Dec 7 · stale', true, 'a held name without a review falls back to the file');

    // Analyze: the answers and the popularity list both came with the last run.
    await go('analyze'); await page.evaluate(() => runAnalysis('NVDA'));
    await shows('#az-result .azl-board', 'Refreshed 1:41 PM ET Dec 24' + next, false, 'the answers are as fresh as the numbers they read');
    await shows('#az-result [data-refresh-feed="social"]', 'Updated 1:41 PM ET Dec 24', false, 'the popularity list came with the last run');

    assert.match(await page.evaluate(() => { const was = ANALYSIS_DAY; ANALYSIS_DAY = 'soon'; const html = screensHeroHtml(); ANALYSIS_DAY = was; return html; }),
      />date unknown</, width + ': a scan date nobody can read is not called fresh');

    // The same answers from breakfast to bedtime.
    for (const [clock, at] of [['8 AM', '2026-12-24T13:00:00Z'], ['2 PM', '2026-12-24T19:00:00Z'], ['11 PM', '2026-12-25T04:00:00Z']]) {
      await page.clock.setFixedTime(new Date(at));
      assert.deepEqual(await page.evaluate(() => ['MSFT', 'AAPL', 'IREN', 'NVDA'].map(s => azEarn(s).days)), [-1, 0, 1, 7], width + ': days to earnings at ' + clock);
      assert.match(await page.evaluate(() => screensHeroHtml()), />fresh today</, width + ': the scan was today at ' + clock);
      await go('analyze');
      // Each name: the line a reader sees first, then the two places behind a tap.
      for (const [sym, flag, row, card] of [
        ['AAPL', 'Flags: earnings today', 'today (2026-12-24)', 'Reports today (2026-12-24)'],
        ['IREN', 'Flags: earnings in 1 day', 'in 1 day (2026-12-25)', 'Next earnings in 1 day — 2026-12-25'],
        ['NVDA', 'Flags: earnings in 7 days', 'in 7 days (2026-12-31)', 'Next earnings in 7 days — 2026-12-31'],
        ['MSFT', '', 'reported 1 day ago', 'Last reported 1d ago (2026-12-23)']]) {
        await page.evaluate(s => runAnalysis(s), sym);
        for (const text of ['Earnings' + row, card])
          await page.waitForFunction(t => document.querySelector('#az-result')?.textContent.includes(t), text, {timeout:8000})
            .catch(() => assert.fail(width + ': Analyze ' + sym + ' at ' + clock + ' should say "' + text + '"'));
        const first = await page.locator('#az-result').innerText();
        assert.ok(flag ? first.includes(flag) : !first.includes('Flags: earnings'), width + ': ' + sym + ' at ' + clock + ' shows "' + (flag || 'no earnings flag') + '" before any tap');
      }
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width + ': nothing runs off the side');
    assert.deepEqual(errors, [], String(width)); await page.close();
  }
  console.log('Card date and day count checks passed.');
}
