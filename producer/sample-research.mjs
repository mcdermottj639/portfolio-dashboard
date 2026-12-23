// Invented research feeds for the sample snapshot (make-sample-data.mjs). Every figure here is made up: nothing was
// measured, traded or copied, and no real run imports this file. The shapes match data/analyze-evidence.json and
// data/apex-paper-v29.json, for test copies that ship without the data folder.
import { dailyBars } from './sample-parts.mjs';

const state = (n, vsSame, range, hit20, fwd20, vsSpy) => ({ n, vsSame, range, hit20, fwd20, vsSpy });

// No state is given a proven edge, up or down, so the sample never reads as a finding.
export function sampleResearch(day) {
  return {
    sample: true, updated: day,
    universe: 'SAMPLE: 10 invented tickers, 10,000 made-up daily reads',
    states: {
      'Buy Opportunity': state(3000, 0.1, [-0.2, 0.4], 56, 1.3, 0.3),
      'Accumulate / Hold': state(1000, 0.1, [-0.2, 0.4], 55, 1.2, 0.2),
      'Oversold Bounce': state(500, 0.2, [-0.6, 1], 54, 1.4, 0.6),
      'Extended — Wait for Pullback': state(1500, -0.1, [-0.5, 0.3], 53, 0.9, 0.1),
      'Hold / Watch': state(2500, 0, [-0.2, 0.2], 55, 1.1, 0.2),
      'Caution — Downtrend': state(1500, -0.3, [-0.8, 0.2], 50, 0.5, -0.4),
      ALL: state(10000, 0, [0, 0], 55, 1.2, 0.3),
    },
    trades: { n: 500, winRatePct: 55, avgR: 0.1, avgWinPct: 5, avgLossPct: -5 },
    stops: { worst5WithPct: -10, worst5WithoutPct: -15, period: 'sample years', returnDiffPP: [-0.1, 0.2, -0.1], testRange: [-0.5, 0.4], gapFillPct: [10, 15] },
    entry: { limitFillPct: [40, 50] },
    leadership: { rule: 'sample rule', pp: [1, 0.5, 1], testRange: [-1, 3], worstDropPct: -30, sameStocksDropPct: -20 },
    limits: ['sample data only', 'every figure is invented'],
  };
}

const HORIZONS = [5, 30, 60, 90];
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;

// One finished paper batch, entered long enough ago that all four score windows have closed.
export function samplePaper({ days, spy, asOf }) {
  const entry = days.length - 1 - HORIZONS[3] - 5;
  const scanned = days[entry - 1] + 'T12:00:00.000Z';
  const move = (h) => (spy[entry + h] / spy[entry - 1] - 1) * 100;
  const names = [
    { sym: 'DEMO', name: 'Demo Industries', sector: 'Industrials', px: 110, ahead: 2.4 },
    { sym: 'SMPA', name: 'Sample A', sector: 'Healthcare', px: 50, ahead: 1.1 },
    { sym: 'SMPB', name: 'Sample B', sector: 'Energy', px: 80, ahead: -0.8 },
    { sym: 'SMPC', name: 'Sample C', sector: 'Technology', px: 200, ahead: 3.1 },
  ];
  const marks = names.flatMap((p) => HORIZONS.map((h) => {
    const spyRet = +move(h).toFixed(2), ret = +(move(h) + p.ahead * (0.4 + h / 90)).toFixed(2);
    return { asOf: scanned, sym: p.sym, horizon: h, ret, spyRet, alpha: +(ret - spyRet).toFixed(2) };
  }));
  const row = (p, rank) => ({ sym: p.sym, name: p.name, sector: p.sector, theme: p.sector, setup: 'B', setupLabel: 'pullback',
    composite: 8 - rank / 10, momentum: 7, fundamental: 7, rrScore: 8, rr: 2, last: p.px, entry: p.px, entryType: 'limit',
    stop: +(p.px * 0.93).toFixed(2), stopBasis: '50-day average', tp1: +(p.px * 1.14).toFixed(2), tp1Basis: '3-month high',
    atr: +(p.px * 0.02).toFixed(2), rsi: 50, rs3: 3, rs6: 6, relVol: 1, revGrowthPct: 10, pe: 20, peType: 'trailing', marketCapB: 10,
    earningsDate: null, halfSize: false, fails: [], unlock: 'sample row', why: 'Invented row for the sample', rank, status: 'watch',
    statusReason: 'sample row' });
  const sectors = Object.fromEntries(names.map((p) => [p.sector, 1]));
  return {
    schema: 1, paper: true, rulesVersion: 'v2.9-paper-1', asOf, status: 'ok', statusNote: 'Sample data. Every name and result is invented.',
    lastSuccessAsOf: asOf, nextRun: null, quoteBasis: 'invented sample prices',
    universe: { eligible: 10, scanned: 10, unique: 10, duplicatesRemoved: 0, complete: true, batches: [{ label: 'sample', total: 10, rows: 10 }],
      bySector: sectors, filters: { minMarketCap: 2e9, minAvgVolume: 5e5, minPrice: 10 }, coverageNote: 'Sample universe of 10 invented tickers.' },
    funnel: { setupMatches: { A: 0, B: 4, C: 0, none: 6 }, qualified: 4, near: 0, emerging: 0, rejected: 6 },
    rejections: [{ key: 'no-setup', label: 'No setup', count: 6 }],
    ranked: { qualified: names.map((p, i) => row(p, i + 1)), near: [], emerging: [] },
    batch: { asOf, indicative: true, picks: names.map((p) => ({ sym: p.sym, weightPct: 15 })), blocked: [], techBatchPct: 15, cashPct: 40,
      sizedBy: 'sample', note: 'Sample batch.' },
    sectors: { universe: sectors, qualified: sectors, near: {} },
    cohorts: [{ asOf: scanned, rulesVersion: 'v2.9-paper-1', spyAt: spy[entry - 1], universeCount: 10, qualifiedCount: 4, techBatchPct: 15,
      sizedBy: 'sample', picks: names.map((p) => ({ sym: p.sym, w: 15, setup: 'B', theme: p.sector, entryRule: 'next session open',
        stop: +(p.px * 0.93).toFixed(2), tp1: +(p.px * 1.14).toFixed(2), entryPx: p.px, entryDate: days[entry], status: 'entered' })) }],
    marks,
    metrics: Object.fromEntries(HORIZONS.map((h) => {
      const at = marks.filter((m) => m.horizon === h).map((m) => m.alpha);
      return [h, { n: at.length, hit: at.filter((a) => a > 0).length / at.length, avgAlpha: +mean(at).toFixed(2) }];
    })),
    skipped: [], cohortNote: '1 sample cohort, every result invented.', notes: ['Sample data. Nothing here was measured.'], sources: ['Invented'],
  };
}

// A recorded account balance per session: a seeded path that ends on `end`, with one deposit on the way.
export function sampleEquity(name, days, { end, prev, drift, deposit, depositAt }) {
  const path = dailyBars(name, { days, end: end - deposit, prev: prev - deposit, drift, vol: 0.004 });
  return path.map((b, i) => {
    const cumFlow = i >= depositAt ? deposit : 0;
    return { t: days[i], equity: +(+b.close_price + cumFlow).toFixed(2), cumFlow };
  });
}
