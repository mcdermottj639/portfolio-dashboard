// Display-only cases. All symbols, dates, prices and evidence are synthetic.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const A = require('../ui/apex-paper.js');

const friday = '2026-11-13T07:52:00-05:00';
const monday = '2026-11-16T07:52:00-05:00';
const now = Date.parse(monday) + 36e5;
function daily() {
  const qualified = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'].map((sym, index) => ({
    sym, rank: index + 1, composite: 8.5 - index * 0.05,
    entry: 100, stop: 95, tp1: 115, rr: 3, entryType: 'limit', fails: []
  }));
  return {
    schema: 1, paper: true, rulesVersion: 'v2.9-paper-1', status: 'ok', asOf: monday, lastSuccessAsOf: monday,
    universe: { complete: true, scanned: 25, coverageNote: 'All rows present.' },
    ranked: { qualified }, funnel: { qualified: qualified.length },
    batch: { asOf: monday, picks: [{ sym: 'AAA', weightPct: 20 }] }
  };
}
const results = (paper, live) => ({ evaluation: { simulated: { holdDays: 30, arms: { paper, live } } } });
const stop = sym => ({ sym, state: 'complete', reason: 'stop_observed' });

test('skipped Mondays supply neither an estimated first mark nor a zero return', () => {
  const doc = {
    skipped: [{ asOf: monday, reason: 'Incomplete coverage' }],
    evaluation: { arms: { paper: { cohorts: 0, horizons: { 30: { n: 0, hit: 0, avgAlphaNet: 0 } } } } }
  };
  const r = A.research(doc, now);
  const raw = r.arms.find(a => a.key === 'paper').primary;
  assert.equal(raw.n, 0);
  assert.equal(raw.hit, null);
  assert.equal(raw.avgAlphaNet, null);
  assert.equal(r.firstMarks, null);
  assert.match(A.html(doc, now), /Waiting for a Monday simulation with picks/);
});

test('partial evidence is separate from completed portfolio performance and raw stock marks', () => {
  const doc = results({
    cohorts: 0, states: { complete: 0, incomplete: 2, excluded: 1, pending: 1 },
    stops: 0, names: 0, avgRetNetPct: 0, avgAlphaNetPct: 0, worstDrawdownPct: 0, avgExposurePct: 0,
    perCohort: [
      { state: 'incomplete', stops: 0, evidence: [stop('AAA'), { sym: 'BBB', reason: 'missing_required_session' }] },
      { state: 'incomplete', evidence: [{ sym: 'BBB', reason: 'missing_required_session' }] },
      { state: 'pending', evidence: [stop('CCC')] },
      { state: 'excluded', evidence: [stop('EXCLUDED')] }
    ]
  }, { cohorts: 1, stops: 0, avgRetNetPct: 0 });
  doc.evaluation.arms = { paper: { cohorts: 2, horizons: { 5: { n: 2, avgAlphaNet: 3.25 } } } };
  const paper = A.research(doc, now).sim.paper;
  assert.equal(paper.stops, null);
  assert.deepEqual(paper.observedStops, ['AAA', 'CCC']);
  assert.equal(paper.missingSession, 2);
  const html = A.html(doc, now);
  assert.match(html, /Neither measures broker fills/);
  assert.match(html, /data-apx-early[\s\S]*\+3\.3%/);
  assert.match(html, /Weeks done<\/th><td>0 \(\+1 open\)<\/td>/);
  assert.match(html, /Incomplete<\/th><td>2<\/td>/);
  assert.match(html, /Excluded<\/th><td>1<\/td>/);
  assert.match(html, /Net return<\/th><td>—<\/td><td>0\.0%/);
  assert.match(html, /Stops hit<\/th><td>—<\/td><td>0<\/td>/);
  assert.match(html, /2 positions lack required daily prices\. 2 simulated stops observed \(AAA, CCC\)/);
  assert.doesNotMatch(html, /EXCLUDED/);
});

test('completed and partial stops stay separate, old or invalid evidence stays unknown and text is escaped', () => {
  const doc = results({
    cohorts: 1, stops: 1, perCohort: [
      null, { state: 'complete', evidence: [stop('DONE')] },
      { state: 'pending', evidence: [null, stop('<BAD>'), { state: 'incomplete', reason: 'stop_observed' }] }
    ]
  }, { stops: 0, perCohort: null });
  const h = A.html(doc, now);
  assert.match(h, /Stops hit<\/th><td>1<\/td><td>—<\/td>/);
  assert.match(h, /1 simulated stop observed \(&lt;BAD&gt;\)/);
  assert.doesNotMatch(h, /<BAD>|DONE/);
  assert.equal(A.research(doc, now).sim.live.incomplete, null);
});

test('limit scenario holds target, stop and peer scores fixed without changing selections', () => {
  const doc = daily(), before = JSON.stringify(doc);
  const m = A.model(doc, now), row = m.ranked.qualified[0];
  assert.equal(row.scenario.rr, (115 - 100.25) / (100.25 - 95));
  assert.equal(row.scenario.rank, 5);
  assert.equal(row.rank, 1);
  assert.equal(row.composite, 8.5);
  assert.deepEqual(A.decision(m).picks.map(p => p.sym), ['AAA']);
  const detail = A.detailHtml(m, 'row:qualified:AAA');
  assert.match(detail, /0\.25%[\s\S]*R\/R 2\.81× · estimated rank #1 → #5 \(outside the top four\)/);
  const html = A.html(doc, now);
  assert.match(html, /Daily simulation[\s\S]*published Monday list/);
  assert.match(html, /data-apx-row="AAA"[\s\S]*data-apx-sensitivity/);
  assert.equal(JSON.stringify(doc), before);
});

test('threshold checks use unrounded R/R and skip unsupported orders or incomplete rankings', () => {
  const low = daily();
  low.ranked.qualified[0].tp1 = 108.12; // R/R 1.499... at the hypothetical price.
  const detail = doc => A.detailHtml(A.model(doc, now), 'row:qualified:AAA');
  assert.match(detail(low), /R\/R below the 1\.50× minimum/);
  assert.doesNotMatch(detail(low), /estimated rank|1\.50× ·/);
  for (const change of [
    d => { d.ranked.qualified[0].entryType = 'buy-stop-limit'; },
    d => { d.ranked.qualified[0].stop = null; },
    d => { d.ranked.qualified[0].fails = ['trend']; },
    d => { d.ranked.qualified[1].composite = null; },
    d => { d.ranked.qualified[1].composite = 9.1; },
    d => { d.ranked.qualified.pop(); }, d => { d.status = 'partial'; },
    d => { d.rulesVersion = 'other'; }, d => { d.universe.complete = false; }
  ]) {
    const doc = daily();
    change(doc);
    assert.doesNotMatch(detail(doc), /data-apx-sensitivity/);
  }
});

test('a failed Monday keeps the Friday date attached to counts, rankings, details and coverage', () => {
  const doc = daily();
  doc.status = 'failed';
  doc.lastSuccessAsOf = doc.batch.asOf = friday;
  const html = A.html(doc, now);
  assert.match(html, /Last run FAILED · Mon, Nov 16/);
  assert.equal((html.match(/data-apx-retained>Last successful research · Fri, Nov 13, 7:52 AM ET/g) || []).length, 4);
  assert.doesNotMatch(html, /data-apx-sensitivity|research run above/);
  doc.universe.complete = false;
  assert.match(A.html(doc, now), /Retained research · Fri, Nov 13, 7:52 AM ET · success unverified/);
  doc.lastSuccessAsOf = doc.batch.asOf = monday;
  assert.match(A.html(doc, now), /Retained research · date unverified/);
  assert.doesNotMatch(A.html(doc, now), /Last successful (run|research)/);
});

test('rounded levels cannot silently change the original reward score bucket', () => {
  const doc = daily();
  // The stored score was computed at 2x before publication rounded the prices.
  Object.assign(doc.ranked.qualified[0], {rrScore:6, rr:2, tp1:109.99});
  assert.equal(A.model(doc, now).ranked.qualified[0].scenario.rank,5);
});
