// Every card shows the day of its own numbers, and every day count is a calendar count in New York.
// The clock stands on Dec 24 2026, the half day before a holiday. today-viewport-browser.mjs runs this.
import assert from 'node:assert/strict';
import {legacyFixture, mockApexFeeds} from './apex-live-fixture.mjs';

// Only the date stands still. Playwright's own frozen clock also takes over the page's timers. In Safari's engine
// 3 of 30 runs then waited over 20 seconds for a card's date, and one release check failed. With the browser's own
// timers none of 30 did (Dec 24, 2026).
function standStill(ms) {
  const Real = Date;
  window.__standsAt = ms;
  window.Date = new Proxy(Real, {
    construct: (target, args) => args.length ? new target(...args) : new target(window.__standsAt),
    apply: () => new Real(window.__standsAt).toString(),
    get: (target, key) => key === 'now' ? () => window.__standsAt : Reflect.get(target, key)
  });
}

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
    await page.addInitScript(standStill, Date.parse('2026-12-24T19:00:00Z'));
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
      for (let i = 0; i < 160 && (await read()).text !== text; i++) await page.waitForTimeout(50);
      const seen = await read();
      // On GitHub this found an Agentic card with no label 7 times on Dec 24 and 25, 2026 (6 in Safari's engine, 1 in
      // Chrome's), and never on the build machine. Each time: no label for 8 to 25 seconds when the card was looked up
      // afresh, no page error, frames 9 to 140 ms apart, and a label on the copy of the card taken a few frames earlier.
      // Waiting longer, or asking the page for a frame first, changed nothing. The cause is not known. One idea: the
      // card is replaced again and again, so each new copy is read before it gets its label. The lines below say
      // what the page was doing and what writes to it. What was seen first still decides.
      if (seen.text !== text) {
        const look = () => page.evaluate(async sel => {
          const cards = [...document.querySelectorAll(sel)];
          const frame = await Promise.race([new Promise(r => requestAnimationFrame(() => r('drawn'))), new Promise(r => setTimeout(() => r('no frame in 1 s'), 1000))]);
          // How far apart the next three frames are, in milliseconds. About 16 is a page that draws normally.
          const gaps = await new Promise(done => { const at = [], next = () => { at.push(performance.now()); at.length < 4 ? requestAnimationFrame(next) : done(at.slice(1).map((x, k) => Math.round(x - at[k]))); };
            requestAnimationFrame(next); setTimeout(() => done(at.slice(1).map((x, k) => Math.round(x - at[k])).concat('stopped at 20 s')), 20000); });
          return {cards: cards.length, label: cards[0]?.dataset.cardUpdated || '', hidden: document.hidden, focus: document.hasFocus(), frame, gaps,
            account: PFExperience.account, route: PFExperience.route, labelled: document.querySelectorAll('[data-card-updated]').length};
        }, selector).catch(e => 'could not look: ' + e.message);
        console.log('LABEL MISSING', width, why, JSON.stringify(await look()), 'page errors', JSON.stringify(errors));
        // Is the card being drawn again and again? Count how often it is replaced over 12 frames, and what writes to the page.
        const who = await page.evaluate(async sel => {
          const stacks = new Map(), note = () => { const s = String(new Error().stack).split('\n').slice(1, 7).map(x => x.trim().replace(location.origin, '')).join(' < '); stacks.set(s, (stacks.get(s) || 0) + 1); };
          const E = Element.prototype, N = Node.prototype, html = Object.getOwnPropertyDescriptor(E, 'innerHTML'), kept = [];
          Object.defineProperty(E, 'innerHTML', {configurable: true, get: html.get, set(v) { note(); return html.set.call(this, v); }});
          for (const [proto, names] of [[E, ['replaceChildren', 'insertAdjacentHTML', 'insertAdjacentElement', 'append', 'prepend', 'replaceWith', 'remove', 'before', 'after']], [N, ['appendChild', 'insertBefore', 'replaceChild', 'removeChild']]])
            for (const name of names) { const real = proto[name]; kept.push([proto, name, real]); proto[name] = function (...a) { note(); return real.apply(this, a); }; }
          let swaps = 0, last = document.querySelector(sel);
          for (let i = 0; i < 12; i++) { await new Promise(r => requestAnimationFrame(r)); const now = document.querySelector(sel); if (now !== last) swaps++; last = now; }
          Object.defineProperty(E, 'innerHTML', html); for (const [proto, name, real] of kept) proto[name] = real;
          return {swaps, writes: [...stacks].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([s, c]) => c + 'x ' + s.slice(0, 460))};
        }, selector).catch(e => 'could not look: ' + e.message);
        console.log('who draws', JSON.stringify(who));
        await page.evaluate(() => { const nudge = document.createElement('i'); document.body.append(nudge); nudge.remove(); });
        await page.waitForTimeout(400);
        console.log('after a change to the page', JSON.stringify(await look()));
        await page.bringToFront(); await page.waitForTimeout(400);
        console.log('after bringing the page to the front', JSON.stringify(await look()));
      }
      assert.deepEqual(seen, {text, stale}, width + ': ' + why);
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
      await page.evaluate(ms => { window.__standsAt = ms; }, Date.parse(at));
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
