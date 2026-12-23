// Offline checks for the made-up sample snapshot and the display code that reads it. No network; data.json is never touched.
// Run: node producer/sample-data.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { closeInstant, lastFinishedSession, sessionsThrough } from './sample-parts.mjs';
import { legacyFixture, liveFixture } from '../tests/apex-live-fixture.mjs';

const require = createRequire(import.meta.url);
const { scoreboard } = require('../ui/today-model.js');
const root = new URL('../', import.meta.url);
const text = (path) => readFileSync(new URL(path, root), 'utf8');
const day = (bar) => bar.begins_at.slice(0, 10);

// The newest finished session, on days a plain weekday count gets wrong.
for (const [at, session, why] of [
  ['2026-12-23T20:30:00Z', '2026-12-22', 'a weekday before the close'],
  ['2026-12-23T21:00:00Z', '2026-12-23', 'the same weekday at the close'],
  ['2026-12-24T17:59:00Z', '2026-12-23', 'a half day before 1 PM Eastern'],
  ['2026-12-24T18:00:00Z', '2026-12-24', 'a half day at 1 PM Eastern'],
  ['2026-12-25T21:30:00Z', '2026-12-24', 'Christmas Day'],
  ['2026-12-26T15:00:00Z', '2026-12-24', 'a Saturday after a Friday holiday'],
  ['2026-12-28T15:00:00Z', '2026-12-24', 'a Monday before the close'],
  ['2027-01-01T21:30:00Z', '2026-12-31', 'New Year’s Day'],
  ['2026-07-04T02:00:00Z', '2026-07-02', 'late evening Eastern on an observed holiday'],
]) assert.equal(lastFinishedSession(new Date(at)), session, why);
assert.equal(new Date(closeInstant('2026-12-22')).toISOString(), '2026-12-22T21:00:00.000Z', 'winter close');
assert.equal(new Date(closeInstant('2026-07-02')).toISOString(), '2026-07-02T20:00:00.000Z', 'summer close');
assert.equal(new Date(closeInstant('2026-12-24')).toISOString(), '2026-12-24T18:00:00.000Z', 'half-day close');

const dir = mkdtempSync(join(tmpdir(), 'pf-sample-'));
// Same swap as tests/preview.mjs: absolute imports, and a scratch file in place of the encrypted data.json.
let script = text('producer/make-sample-data.mjs').replace(/from '(\.\/[^']+)'/g, (_, p) => 'from ' + JSON.stringify(new URL('producer/' + p.slice(2), root).href));
assert.equal(script.split('await emit(data);').length, 2, 'the preview swaps this exact line');
script = script.replace('await emit(data);', 'writeFileSync(process.env.PF_SAMPLE_OUT, JSON.stringify(data));');
writeFileSync(join(dir, 'generate.mjs'), script);
let count = 0;
const build = (at) => {
  const out = join(dir, count++ + '.json');
  execFileSync(process.execPath, [join(dir, 'generate.mjs')], { env: { ...process.env, PF_SAMPLE_AT: at, PF_SAMPLE_OUT: out }, stdio: ['ignore', 'ignore', 'inherit'] });
  return readFileSync(out, 'utf8');
};

try {
  const first = build('2026-12-23T14:00:00Z');
  assert.equal(build('2026-12-23T20:30:00Z'), first, 'two builds on one day give the same bytes');
  assert.notEqual(build('2026-12-28T22:00:00Z'), first, 'a later session gives new prices');

  for (const [at, session] of [['2026-12-23T20:30:00Z', '2026-12-22'], ['2026-12-25T21:30:00Z', '2026-12-24'],
    ['2026-12-26T15:00:00Z', '2026-12-24'], ['2027-05-03T15:00:00Z', '2027-04-30']]) {
    const d = JSON.parse(at === '2026-12-23T20:30:00Z' ? first : build(at));
    assert.equal(d.sampleDay, session);
    assert.equal(d.generatedAt, new Date(closeInstant(session)).toISOString());

    // Every daily series ends on that session, on its own quote. STALE and GHOST are old on purpose.
    for (const [sym, bars] of Object.entries(d.hist.day)) {
      const dates = bars.map(day);
      assert.deepEqual(dates, [...new Set(dates)].sort(), sym + ' bars are in order without repeats');
      if (sym === 'GHOST') { assert.ok(dates.at(-1) < session); continue; }
      assert.deepEqual(dates, sessionsThrough(dates.at(-1), dates.length), sym + ' has a bar for every session');
      assert.ok(bars.length >= 260, sym + ' has at least 260 daily bars');
      if (sym === 'STALE') { assert.ok(Date.parse(session) - Date.parse(dates.at(-1)) > 30 * 864e5, 'STALE stays old'); continue; }
      assert.equal(dates.at(-1), session, sym + ' ends on the last finished session');
      assert.equal(+bars.at(-1).close_price, +(+d.quotes[sym].last_trade_price).toFixed(2), sym + ' closes on its quote');
      assert.equal(+bars.at(-2).close_price, +(+d.quotes[sym].adjusted_previous_close).toFixed(2), sym + ' day change matches its bars');
    }
    for (const sym of ['NVDA', 'MSFT', 'AAPL', 'GLD', 'DEMO', 'SPY']) {
      const month = d.hist.month[sym].at(-1);
      assert.equal(day(month).slice(0, 7), session.slice(0, 7), sym + ' month bars reach this month');
      assert.equal(+month.close_price, +d.hist.day[sym].at(-1).close_price, sym + ' month and day bars agree');
    }

    // Recorded balances end on the live balance and cover the last month and every score window.
    for (const book of [d.main, d.agentic]) {
      assert.deepEqual(book.equityHistory.map((p) => p.t), sessionsThrough(session, book.equityHistory.length));
      assert.ok(book.equityHistory.length >= 97, 'a 90-session window fits');
      assert.equal(book.equityHistory.at(-1).equity, book.equity);
    }

    // Levels sit on the right side of the sample price.
    const price = (sym) => +d.quotes[sym].last_trade_price;
    for (const n of d.agentic.target.names) if (n.stop) assert.ok(n.stop < price(n.ticker) && price(n.ticker) < n.target, n.ticker + ' agentic levels');
    for (const n of legacyFixture().heldLevels) assert.ok(n.stop < price(n.sym) && price(n.sym) < n.tp1, n.sym + ' held levels');
    for (const n of liveFixture().top5) assert.ok(n.stop < n.limit && n.limit <= price(n.sym) && price(n.sym) < n.tp1 && n.limit / price(n.sym) > 0.95, n.sym + ' entry levels');
    for (const o of [...d.options.positions, ...d.options.pending]) assert.ok(o.expiration > session, 'no sample contract is past its date');

    // The pick scoreboard has a result for every arm in every window.
    const equity = (rows, from, to) => {
      const a = rows.find((r) => r.t === from), b = rows.find((r) => r.t === to);
      return a && b ? { status: 'estimated', returnPct: (b.equity - b.cumFlow + a.cumFlow) / a.equity * 100 - 100 } : null;
    };
    const board = scoreboard({ today: session, paper: d.sampleFeeds.paper, spyBars: d.hist.day.SPY, agentic: d.agentic.equityHistory, accountReturn: equity });
    for (const [window, rows] of Object.entries(board.byHorizon)) assert.deepEqual(rows.map((r) => r.state), ['ok', 'ok', 'ok'], 'scoreboard window ' + window);

    // Every chart state the app can name has a made-up record, marked as one.
    const record = d.sampleFeeds.research;
    assert.equal(record.sample, true);
    for (const s of Object.keys(JSON.parse(text('data/analyze-evidence.json')).states)) {
      assert.ok(record.states[s]?.n > 0, s);
      assert.ok(record.states[s].range[0] <= 0 && record.states[s].range[1] >= 0, s + ' claims no edge');
    }
  }

  // Display code. Only an untouched sample takes the sample path; anything else is returned or read as it was.
  const html = text('index.html'), pick = (re) => { const m = html.match(re); assert.ok(m, String(re)); return m[0]; };
  const page = vm.createContext({ window: {} });
  vm.runInContext(pick(/window\.__pfSample=function[^\n]+/) + '\n' + pick(/function openSample\(raw\)\{[\s\S]*?\n  \}/) + '\n' + pick(/function _snapETDate\(\)\{[\s\S]*?\n\}/), page);
  const isSample = page.window.__pfSample;
  const sample = JSON.parse(first), { sampleStamp, sampleDay, sampleFeeds, ...plain } = sample;
  const real = { generatedAt: '2026-12-01T15:35:00.000Z', hist: { day: {} } };
  for (const other of [null, undefined, {}, real, { ...real, sample: 'synthetic offline fixture' }, { ...real, sample: true }, plain, { ...sample, sample: false },
    { ...sample, generatedAt: '2026-12-01T15:35:00.000Z' }, { ct: 'x', enc: true }]) {
    assert.equal(isSample(other), false);
    assert.equal(page.openSample(other), other, 'returned untouched');
  }
  page.window.__DATA = real;
  assert.equal(page._snapETDate(), '2026-12-01', 'an ordinary snapshot is dated by its own time');
  page.window.__DATA = { ...sample, generatedAt: '2026-12-10T03:00:00.000Z' };
  assert.equal(page._snapETDate(), '2026-12-09', 'an edited sample is dated by its own time');
  const opened = page.openSample(sample);
  assert.ok(isSample(sample) && isSample(opened) && Math.abs(Date.now() - Date.parse(opened.generatedAt)) < 60000, 'an untouched sample opens as just refreshed');
  assert.equal(opened.quotes.NVDA._fetchedAt, opened.generatedAt);
  const today = new Date(opened.generatedAt).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  assert.deepEqual([opened.picks.ts, opened.flow.asOf, opened.agentic.target.asOf], [today, today, today], 'its date-only stamps follow');
  assert.equal(page.openSample({ ...sample, picks: { ts: '2026-11-02' }, flow: null, agentic: null }).picks.ts, '2026-11-02', 'a stamp a test sets itself is kept');
  assert.equal(JSON.stringify(opened.hist), JSON.stringify(sample.hist), 'its prices keep their own dates');
  page.window.__DATA = opened;
  assert.equal(page._snapETDate(), '2026-12-22', 'its bars age from their own last session');

  // The real producer never writes the fields that switch the sample path on, and the app opens a plaintext file only.
  for (const f of ['run.mjs', 'build-data.mjs', 'emit.mjs', 'validate.mjs']) assert.ok(!/sampleStamp|sampleDay|sampleFeeds|sample-parts|sample-research/.test(text('producer/' + f)), f);
  assert.match(html, /if\(!raw\|\|!raw\.enc\) return openSample\(raw\);/);
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log('sample-data: all checks passed');
