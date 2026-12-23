// The made-up preview snapshot, opened untouched: every Analyze answer fills, STALE warns, and nothing calls the copy old.
import assert from 'node:assert/strict';

export async function runSampleChecks(browser, {base, stub}) {
  const open = async ({size, dataFolder = true, edit}) => {
    const p = await browser.newPage({viewport:size, timezoneId:'America/New_York', serviceWorkers:'block'}), errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.addInitScript(stub);
    await p.addInitScript(() => { localStorage.setItem('pf_acct','main'); localStorage.setItem('pf_experience_route','today'); });
    await p.route('https://**/*', r => r.abort());
    // A test copy can ship without the data folder. The snapshot then supplies its own record and pick results.
    if (!dataFolder) await p.route(/\/data\/(analyze-evidence|apex-paper-v29)\.json(?:\?.*)?$/, r => r.fulfill({status:404, body:''}));
    if (edit) await p.route(/\/data\.json(?:\?.*)?$/, async r => { const d = await (await r.fetch()).json(); edit(d); await r.fulfill({json:d}); });
    await p.goto(base);
    await p.waitForFunction(() => window.__SNAP && window.PFExperience && window.__APEX_PAPER !== undefined);
    await p.waitForTimeout(900);
    return {p, errors};
  };
  const agePills = p => p.evaluate(() => [...document.querySelectorAll('[data-card-stale]')].filter(e => e.getBoundingClientRect().height > 0).map(e => e.dataset.cardUpdated));
  const analyze = async (p, sym) => {
    await p.evaluate(s => runAnalysis(s), sym);
    await p.waitForFunction(() => document.querySelector('#az-result .azl-eyebrow'));
    await p.waitForTimeout(300);
    return p.evaluate(() => ({count:document.querySelector('.azl-eyebrow').textContent, head:document.querySelector('.lab-az-head').innerText,
      line:document.querySelector('.azl-wrap').innerText, wide:document.documentElement.scrollWidth - innerWidth,
      red:[...document.querySelectorAll('.azl-row.azl-weak')].map(e => e.innerText), record:document.querySelector('#azl-p-edge .azl-proof').textContent}));
  };

  for (const {size, dataFolder} of [{size:{width:500,height:720}, dataFolder:true}, {size:{width:960,height:676}, dataFolder:false}]) {
    const name = size.width + (dataFolder ? '' : ' without the data folder');
    const {p, errors} = await open({size, dataFolder});
    const board = await p.locator('[data-td-scoreboard]').innerText();
    assert.match(board, /Scored/i, name); assert.doesNotMatch(board, /missing|no history|too early/i, name);
    const chart = await p.locator('.eqv-dates').innerText(), dates = chart.match(/[A-Z][a-z]{2} \d{1,2}, \d{4}/g).map(d => Date.parse(d + ' UTC') / 864e5);
    const session = await p.evaluate(() => Date.parse(__DATA.sampleDay) / 864e5);
    assert.equal(dates.at(-1), session, name + ' chart ends on the last finished session');
    assert.ok(dates[0] >= session - 31, name + ' 1M chart starts within the last month');
    assert.deepEqual(await agePills(p), [], name + ' has no age pills on Today');
    await p.evaluate(() => PFExperience.navigate('analyze', {account:'main'}));
    for (const sym of ['NVDA','MSFT','AAPL','GLD','DEMO']) {
      const a = await analyze(p, sym);
      assert.match(a.count, /8 of 8 have data/i, name + ' ' + sym); assert.doesNotMatch(a.head, /withheld|d old/, name + ' ' + sym);
      assert.equal(a.record, 'Made-up sample', name + ' ' + sym + ' never claims a measured record');
      if (sym === 'NVDA') assert.deepEqual(a.red, [], name + ' NVDA has no red answer');
      assert.ok(a.wide <= 0, name + ' ' + sym + ' fits');
    }
    const old = await analyze(p, 'STALE');
    assert.match(old.head, /bars \d+d old — technicals withheld/, name); assert.match(old.line, /price history is stale/, name);
    assert.deepEqual(await agePills(p), [], name + ' has no age pills on Analyze');
    assert.deepEqual(errors, [], name); await p.close();
  }

  // The same file with an older time on it is an ordinary old snapshot, and the usual warnings return.
  const {p} = await open({size:{width:500,height:720}, edit:d => { d.generatedAt = new Date(Date.now() - 30 * 864e5).toISOString(); }});
  assert.ok((await agePills(p)).length > 0, 'an old snapshot still shows its age'); await p.close();
  console.log('Sample snapshot checks passed.');
}
