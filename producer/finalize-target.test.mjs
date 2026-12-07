// Offline unit checks for finalize-target.mjs — no network. Run: node producer/finalize-target.test.mjs
import { finalizeTarget, DRIVER_THRESHOLD, entryDiscountFor, cohortEntryBar, tightenEntryByQuality, AG_ENTRY_Q_OK, AG_ENTRY_Q_MAX } from './finalize-target.mjs';

let pass = 0, fail = 0;
const eq = (label, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; } else { fail++; console.error(`✗ ${label}\n    got  ${g}\n    want ${w}`); } };
const ok = (label, cond) => { if (cond) { pass++; } else { fail++; console.error(`✗ ${label}`); } };

const ALLOC = { summary: 'test', picks: [
  { ticker: 'NVDA', sector: 'Electronic Technology', weightPct: 30, entryZone: '190-200', stop: 175, target: 230, thesis: 'AI demand' },
  { ticker: 'JPM', sector: 'Finance', weightPct: 25, entryZone: '330-340', stop: 305, target: 380, thesis: 'rates' },
  { ticker: 'SPY', sector: 'Index', weightPct: 45, entryZone: '740-750', stop: 690, target: 800, thesis: 'core hold' },
] };
const UNIVERSE = [{ t: 'NVDA', px: 192, hi: 236, lo: 151 }, { t: 'JPM', px: 336, hi: 343, lo: 279 }, { t: 'SPY', px: 747, hi: 760, lo: 600 }];
const RANKED = [
  { t: 'NVDA', m: 8.1, q: 7.5, g: 9.0, c: 5.0, v: 4.0, f: 7.2 },
  { t: 'JPM', m: 6.0, q: 8.4, g: 5.5, c: 6.0, v: 7.9, f: 4.5 },
  { t: 'SPY', m: 6.0, q: 6.0, g: 5.0, c: 5.0, v: 5.0, f: null },
];
const base = { book: 5000, asOf: '2026-08-04', universe: UNIVERSE };
const nameOf = (res, t) => res.target.names.find((n) => n.ticker === t);

// ---- shape -----------------------------------------------------------------
const r = finalizeTarget(ALLOC, { ...base, ranked: RANKED });
eq('asOf carried through', r.target.asOf, '2026-08-04');
eq('book rounded', r.target.book, 5000);
eq('default drift trigger', r.target.driftTriggerPp, 5);
ok('method records that risk caps were re-enforced', /finalize-target\.mjs/.test(r.target.method));
ok('weights normalize to ~100', Math.abs(r.target.names.reduce((a, n) => a + n.weightPct, 0) - 100) < 1);
ok('vol-proxy helper fields are stripped from the committed target',
  r.target.names.every((n) => !('px' in n) && !('hi' in n) && !('lo' in n)));
eq('entryZone is normalized to entry', nameOf(r, 'NVDA').entry, '190-200');

// ---- drivers attribution (v95) --------------------------------------------
// Derived deterministically from sleeve scores, NOT trusted from the model's prose — this is what makes
// a new sleeve measurable, and therefore reversible.
eq('driver threshold', DRIVER_THRESHOLD, 7);
eq('drivers are the >=7 sleeves, strongest first', nameOf(r, 'NVDA').drivers, ['growth', 'momentum', 'quality', 'flow']);
eq('a name driven by different sleeves tags differently', nameOf(r, 'JPM').drivers, ['quality', 'valuation']);
ok('a name with no strong sleeve carries no drivers', !('drivers' in nameOf(r, 'SPY')));
// The flow sleeve must be attributable the moment it earns weight, and absent when it abstains.
ok('flow appears as a driver when it scores high', nameOf(r, 'NVDA').drivers.includes('flow'));
ok('flow is not a driver when it merely exists', !nameOf(r, 'JPM').drivers.includes('flow'));
// LOAD-BEARING (v121): this attribution path is NOT gated by FLOW_WEIGHT, and must never become gated.
// The workflow keeps flow dark to the MODEL during the burn-in (composite, verify prompt, synthesis
// input) but returns the raw score in `ranking` regardless — so the Rebalance Log can measure whether
// high-flow names actually outperformed WITHOUT flow having influenced which names were bought. Gate
// this too and the burn-in ends with nothing to evaluate, which is the only thing that could ever
// justify turning the weight on.
ok('flow is attributed for MEASUREMENT even while its allocation weight is 0',
  nameOf(r, 'NVDA').drivers.includes('flow'));

// Attribution is optional: without `ranked` the target is byte-identical to the pre-v95 shape.
const noRank = finalizeTarget(ALLOC, base);
ok('no ranked → no drivers key at all', noRank.target.names.every((n) => !('drivers' in n)));
eq('omitting ranked changes nothing else', JSON.stringify(noRank.target.names.map((n) => n.weightPct)),
  JSON.stringify(r.target.names.map((n) => n.weightPct)));
// A ranked entry for a name that didn't make the allocation is simply unused. (diversifierMin:0 keeps
// this about ranked rows — the gold sleeve is injected by default and would otherwise change the count.)
const extra = finalizeTarget(ALLOC, { ...base, diversifierMin: 0, ranked: [...RANKED, { t: 'ZZZZ', m: 10, q: 10, g: 10, c: 10, v: 10 }] });
eq('unused ranked rows are ignored', extra.target.names.length, 3);

// ---- risk caps still dispose over the model ---------------------------------
// The workflow proposes; this re-enforces. A blatantly over-concentrated megacap-tech allocation must be
// pulled back under the cluster cap regardless of what the model returned.
const hot = finalizeTarget({ picks: [
  { ticker: 'NVDA', sector: 'Electronic Technology', weightPct: 40, thesis: 'x' },
  { ticker: 'MSFT', sector: 'Technology Services', weightPct: 40, thesis: 'x' },
  { ticker: 'SPY', sector: 'Index', weightPct: 20, thesis: 'core' },
] }, { book: 5000, asOf: '2026-08-04', universe: [...UNIVERSE, { t: 'MSFT', px: 372, hi: 555, lo: 349 }] });
const mega = hot.target.names.filter((n) => ['NVDA', 'MSFT'].includes(n.ticker)).reduce((a, n) => a + n.weightPct, 0);
ok('megacap-tech cluster pulled back under its cap', mega <= 49);
ok('the pullback is recorded in the notes', hot.notes.length > 0);

// ---- churn governor: two-strike phase-out (2026-08-12) ----------------------
// The 08-10/08-12 whipsaw: a held name dropped by ONE refresh must be retained (flagged phaseOut),
// not exited; only a second consecutive absence — or an explicit business-broken verdict — drops it.
const PRIOR = { asOf: '2026-08-05', names: [
  { ticker: 'GE',   sector: 'Electronic Technology', weightPct: 9,  entry: '355-372', stop: 336, target: 419, thesis: 'aero aftermarket' },
  { ticker: 'AAPL', sector: 'Electronic Technology', weightPct: 15, entry: '300-312', stop: 284, target: 340, thesis: 'services' },
  { ticker: 'UNH',  sector: 'Health Services',       weightPct: 11, entry: '398-412', stop: 366, target: 465, thesis: 'managed care', phaseOut: true },
  { ticker: 'V',    sector: 'Finance',               weightPct: 15, entry: '348-358', stop: 320, target: 385, thesis: 'take rate' },
  { ticker: 'XOM',  sector: 'Energy Minerals',       weightPct: 8,  entry: '130-140', stop: 120, target: 160, thesis: 'never bought' },
] };
const churn = finalizeTarget(ALLOC, { ...base, prior: PRIOR,
  held: ['GE', 'AAPL', 'UNH', 'V', 'SPY', 'NVDA', 'JPM'],           // XOM was never actually bought
  verdicts: [{ t: 'AAPL', rec: 'avoid', businessOk: false, risk: 'thesis broken in test' }] });
const dropReason = (t) => (churn.target.dropped.find((d) => d.ticker === t) || {}).reason;

ok('a held name dropped ONCE is retained, flagged phaseOut', nameOf(churn, 'GE') && nameOf(churn, 'GE').phaseOut === true);
ok('a second held no-verdict name is retained too', nameOf(churn, 'V') && nameOf(churn, 'V').phaseOut === true);
ok('the phase-out thesis says what it is', /PHASE-OUT/.test(nameOf(churn, 'GE').thesis));
ok('strike 2: a name already phaseOut in the prior target is genuinely dropped',
  !nameOf(churn, 'UNH') && dropReason('UNH') === 'phase-out-complete');
ok('business-broken verdict drops immediately (no retention)',
  !nameOf(churn, 'AAPL') && dropReason('AAPL') === 'business-broken');
ok('a prior name the account never held has nothing to protect',
  !nameOf(churn, 'XOM') && dropReason('XOM') === 'not-held');
ok('weights still normalize to ~100 with the retained names in',
  Math.abs(churn.target.names.reduce((a, n) => a + n.weightPct, 0) - 100) < 1);
ok('the method line records the retention', /phase-out retained/.test(churn.target.method));
ok('phaseOuts/dropped are surfaced to the caller',
  churn.phaseOuts.includes('GE') && churn.dropped.some((d) => d.ticker === 'AAPL'));
ok('without a prior target the shape is unchanged (no dropped key)',
  !('dropped' in finalizeTarget(ALLOC, base).target));

// ---- dropped records survive a same-day re-run (2026-08-25) -----------------
// The bug: drops are detected ONLY by diffing against `prior.names`, and the CLI reads the COMMITTED
// target as prior — so re-running finalize against its own output finds nothing missing and writes
// `dropped: []`. Three runs landed on 2026-08-25 (research refresh → entry bands → gold sleeve) and the
// JPM/GE records from the first were erased by the second. Benign for a phase-out, NOT benign for
// 'business-broken', which is the single reason that unlocks the deploy planner's 14-day min-hold.
{
  const rerunPrior = { ...churn.target };                       // exactly what run #1 committed
  const stillHeld = ['GE', 'UNH', 'AAPL', 'V', 'SPY', 'NVDA', 'JPM'];
  const rerun = finalizeTarget(ALLOC, { ...base, prior: rerunPrior, held: stillHeld });
  ok('same-date rebuild retains a first-strike holding', nameOf(rerun, 'GE')?.phaseOut === true);
  ok('same-date rebuild does not manufacture a second-strike exit', !rerun.target.dropped.some(d => d.ticker === 'GE'));
  eq('same-date rebuild does not nest phase-out explanation', nameOf(rerun, 'GE')?.thesis, nameOf(churn, 'GE').thesis);
  const again = finalizeTarget(ALLOC, { ...base, prior: rerun.target, held: stillHeld });
  ok('repeated same-date retries remain first strike', nameOf(again, 'GE')?.phaseOut === true);
  const later = finalizeTarget(ALLOC, { ...base, asOf: '2026-08-18', prior: rerun.target, held: stillHeld });
  ok('later research date can complete the second strike', later.target.dropped.some(d => d.ticker === 'GE' && d.reason === 'phase-out-complete'));
  const broken = finalizeTarget(ALLOC, { ...base, prior: rerun.target, held: stillHeld,
    verdicts: [{ t: 'GE', businessOk: false, rec: 'avoid', risk: 'new verified thesis failure' }] });
  ok('same-date thesis failure still exits immediately', broken.target.dropped.some(d => d.ticker === 'GE' && d.reason === 'business-broken'));
  const r = (t) => (rerun.target.dropped.find((d) => d.ticker === t) || {});
  ok('re-run carries the business-broken record forward', r('AAPL').reason === 'business-broken');
  ok('re-run carries the phase-out-complete record forward', r('UNH').reason === 'phase-out-complete');
  ok('carried records are marked as such', r('AAPL').carried === true && !!r('AAPL').since);
  ok('the carried record keeps its ORIGINAL date, not the re-run date', r('AAPL').since === '2026-08-04');
  ok('a carried record is not duplicated', rerun.target.dropped.filter((d) => d.ticker === 'AAPL').length === 1);
  // The record's job ends when the position does — otherwise a spent 'business-broken' entry would keep
  // the min-hold unlocked for a name the account no longer owns.
  const exited = finalizeTarget(ALLOC, { ...base, prior: rerunPrior, held: stillHeld.filter((s) => s !== 'AAPL') });
  ok('a record for an already-exited name is dropped', !exited.target.dropped.some((d) => d.ticker === 'AAPL'));
  // A name the research re-includes is no longer dropped, carried record or not.
  const readmit = finalizeTarget({ picks: [...ALLOC.picks, { ticker: 'AAPL', sector: 'Electronic Technology', weightPct: 8, entryZone: '300-312', stop: 284, target: 340, thesis: 're-included' }] },
    { ...base, prior: rerunPrior, held: stillHeld });
  ok('a re-included name loses its carried drop record', !readmit.target.dropped.some((d) => d.ticker === 'AAPL'));
  // Freshly-detected beats carried: run #1's own detection must still win on a conflict.
  ok('a freshly-detected drop is not shadowed by a carried one',
    churn.target.dropped.filter((d) => d.ticker === 'AAPL').length === 1 && !churn.target.dropped.find((d) => d.ticker === 'AAPL').carried);
  // Retention backstop: without `held` there is no natural terminator, so an aged record must expire.
  const aged = finalizeTarget(ALLOC, { ...base, asOf: '2027-01-01', prior: rerunPrior });
  ok('a record past the retention window expires', !aged.target.dropped.some((d) => d.ticker === 'AAPL'));
}

// --- v124: the defensive floor reaches the committed target -----------------------------------------
{
  // A megacap-only allocation, i.e. the shape every recent live target has had.
  const noDef = finalizeTarget({ picks: [
    { ticker: 'SPY', sector: 'Miscellaneous', weightPct: 20, entryZone: '740-760', stop: 690, target: 830, thesis: 'ballast' },
    { ticker: 'NVDA', sector: 'Electronic Technology', weightPct: 25, entryZone: '208-216', stop: 190, target: 258, thesis: 'ai' },
    { ticker: 'MSFT', sector: 'Technology Services', weightPct: 25, entryZone: '450-465', stop: 410, target: 560, thesis: 'azure' },
    { ticker: 'JPM', sector: 'Finance', weightPct: 30, entryZone: '350-366', stop: 331, target: 400, thesis: 'bank' },
  ] }, { book: 10000, defensiveMin: 15, universe: [
    { t: 'SPY', px: 747, hi: 760, lo: 600 }, { t: 'NVDA', px: 209, hi: 236, lo: 164 },
    { t: 'MSFT', px: 388, hi: 555, lo: 349 }, { t: 'JPM', px: 348, hi: 351, lo: 279 },
  ] });
  // MANDATE A (2026-09-08): the floor is no longer the default, so this asks for it explicitly. The
  // mechanism must keep working — restoring the floor is a one-constant change and this proves it would.
  ok('the committed target carries a defensive block', noDef.target.defensive
    && typeof noDef.target.defensive.total === 'number' && noDef.target.defensive.floor === 15);
  ok('a megacap-only book is reported SHORT of the floor, not quietly passed',
    noDef.target.defensive.shortfall > 5);
  ok('…and the shortfall reaches the method line the runbook prints',
    /DEFENSIVE SHORTFALL/.test(noDef.target.method));

  // …and under the Mandate A DEFAULT the same allocation passes through untouched.
  const mandateA = finalizeTarget({ picks: [
    { ticker: 'SPY', sector: 'Miscellaneous', weightPct: 20, entryZone: '740-760', stop: 690, target: 830, thesis: 'ballast' },
    { ticker: 'NVDA', sector: 'Electronic Technology', weightPct: 25, entryZone: '208-216', stop: 190, target: 258, thesis: 'ai' },
    { ticker: 'MSFT', sector: 'Technology Services', weightPct: 25, entryZone: '450-465', stop: 410, target: 560, thesis: 'azure' },
    { ticker: 'JPM', sector: 'Finance', weightPct: 30, entryZone: '350-366', stop: 331, target: 400, thesis: 'bank' },
  ] }, { book: 10000, universe: [
    { t: 'SPY', px: 747, hi: 760, lo: 600 }, { t: 'NVDA', px: 209, hi: 236, lo: 164 },
    { t: 'MSFT', px: 388, hi: 555, lo: 349 }, { t: 'JPM', px: 348, hi: 351, lo: 279 },
  ] });
  ok('under Mandate A the default floor is 0 — no shortfall on a megacap-only book',
    mandateA.target.defensive.floor === 0 && mandateA.target.defensive.shortfall === 0);
  ok('…and no DEFENSIVE SHORTFALL reaches the method line',
    !/DEFENSIVE SHORTFALL/.test(mandateA.target.method));
  ok('…while defensive exposure is still MEASURED and emitted (only the obligation went away)',
    typeof mandateA.target.defensive.direct === 'number' && typeof mandateA.target.defensive.total === 'number');
  ok('…and no gold sleeve is injected either', !mandateA.target.names.some((n) => n.ticker === 'GLDM'));
}
{
  // Same book, but the research actually included ballast — the floor is satisfied and says nothing.
  const withDef = finalizeTarget({ picks: [
    { ticker: 'SPY', sector: 'Miscellaneous', weightPct: 20, entryZone: '740-760', stop: 690, target: 830, thesis: 'ballast' },
    { ticker: 'NVDA', sector: 'Electronic Technology', weightPct: 22, entryZone: '208-216', stop: 190, target: 258, thesis: 'ai' },
    { ticker: 'MSFT', sector: 'Technology Services', weightPct: 20, entryZone: '450-465', stop: 410, target: 560, thesis: 'azure' },
    { ticker: 'JPM', sector: 'Finance', weightPct: 18, entryZone: '350-366', stop: 331, target: 400, thesis: 'bank' },
    { ticker: 'KO', sector: 'Consumer Non-Durables', weightPct: 10, entryZone: '68-72', stop: 62, target: 82, thesis: 'staple' },
    { ticker: 'NEE', sector: 'Utilities', weightPct: 10, entryZone: '74-78', stop: 66, target: 90, thesis: 'utility' },
  ] }, { book: 10000, universe: [
    { t: 'SPY', px: 747, hi: 760, lo: 600 }, { t: 'NVDA', px: 209, hi: 236, lo: 164 },
    { t: 'MSFT', px: 388, hi: 555, lo: 349 }, { t: 'JPM', px: 348, hi: 351, lo: 279 },
    { t: 'KO', px: 70, hi: 74, lo: 60 }, { t: 'NEE', px: 75, hi: 86, lo: 61 },
  ] });
  ok('a book that carries real ballast clears the floor', withDef.target.defensive.shortfall === 0);
  ok('…and no shortfall is reported on the method line', !/DEFENSIVE SHORTFALL/.test(withDef.target.method));
  ok('…with the defensive names still in the committed target',
    withDef.target.names.some((n) => n.ticker === 'KO') && withDef.target.names.some((n) => n.ticker === 'NEE'));
  ok('weights still normalize to ~100', Math.abs(withDef.target.names.reduce((a, n) => a + n.weightPct, 0) - 100) < 1);
}
{
  // The dial is overridable, and 0 restores exactly the pre-v124 behaviour.
  const off = finalizeTarget({ picks: [
    { ticker: 'NVDA', sector: 'Electronic Technology', weightPct: 60, entryZone: '208-216', stop: 190, target: 258, thesis: 'ai' },
    { ticker: 'SPY', sector: 'Miscellaneous', weightPct: 40, entryZone: '740-760', stop: 690, target: 830, thesis: 'ballast' },
  ] }, { book: 10000, defensiveMin: 0 });
  ok('defensiveMin:0 disables the floor', off.target.defensive.shortfall === 0
    && !/DEFENSIVE SHORTFALL/.test(off.target.method));
}

// --- REGRESSION (2026-08-25): the vol gate must actually BIND on the whole-workflow-return path -------
// finalize-target's CLI feeds `raw.ranking` in as its universe. That array carries px/hi/lo ONLY because
// the workflow's return projection was widened to include them; when it did not, `volProxy` fell back to
// the neutral REF_RANGE, every defensive-cluster name passed the width test regardless of how it traded,
// and LLY (52wk range/price 0.48) counted as ballast — satisfying the 15% floor with precisely the kind
// of high-vol position the floor exists to offset. Live run of 2026-08-25 reported 21.0% direct
// defensive when the honest figure was 14.5%.
{
  const picks = [
    { ticker: 'SPY', weightPct: 50, thesis: 'residual' },
    { ticker: 'LLY', sector: 'Health Technology', weightPct: 20, thesis: 'x', entryZone: '', stop: 1, target: 2 },
    { ticker: 'MSFT', sector: 'Technology Services', weightPct: 30, thesis: 'x', entryZone: '', stop: 1, target: 2 },
  ];
  // LLY: (1292.65 - 694.23) / 1246.93 = 0.48 — wider than the ~0.42 gate.
  const universe = [
    { t: 'LLY', px: 1246.93, hi: 1292.65, lo: 694.23 },
    { t: 'MSFT', px: 487.31, hi: 553.72, lo: 349.20 },
  ];
  const withVol = finalizeTarget({ picks }, { universe, book: 10000, defensiveMin: 15 });
  ok('a wide-range pharma name does NOT count as defensive when px/hi/lo are supplied',
    withVol.defensive.direct < 1);
  ok('…so the floor reports a real shortfall rather than a satisfied one',
    withVol.defensive.shortfall > 5);

  // The bug: same allocation, no universe ⇒ neutral vol fallback ⇒ LLY sails through the gate.
  const noVol = finalizeTarget({ picks }, { book: 10000, defensiveMin: 15 });
  ok('…and without px/hi/lo the gate cannot bind (documents the failure mode)',
    noVol.defensive.direct > withVol.defensive.direct);
}

// --- ENTRY-QUALITY → ENTRY BAND (2026-08-25) ---------------------------------------------------------
// entryQuality shrank the WEIGHT but never moved the entry ZONE, and the v102 prompt tells the model to
// set reachable zones — so it brackets spot and a 3/10 entry executed at market exactly like a 9/10 one.
{
  // --- RELATIVE SCALE (Mandate A, 2026-09-08) ---------------------------------------------------
  // The absolute bar made a uniformly-extended cohort haircut EVERY name, and since weights normalize
  // to ~100% that freed weight could only go to the index core and the ballast — a market-timing call
  // made by a scorer only ever asked to rank entries. The bar is now the cohort median.
  {
    // The live 2026-08-25 distribution: sixteen verdicts, ten of them exactly 3.
    const cohort = [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 2, 4, 5, 5, 4, 2];
    const bar = cohortEntryBar(cohort);
    ok('the cohort bar is the median, not a fixed 6', bar === 3);
    ok('a uniformly extended cohort haircuts NOBODY — "all sixteen are a 3" says nothing about which to buy',
      entryDiscountFor(3, bar) === 0 && entryDiscountFor(4, bar) === 0 && entryDiscountFor(5, bar) === 0);
    ok('…and the old absolute bar WOULD have haircut every one of them (the bug this fixes)',
      entryDiscountFor(3) > 0 && entryDiscountFor(4) > 0 && entryDiscountFor(5) > 0);
    ok('a name genuinely worse than its peers is still tightened',
      entryDiscountFor(1, bar) > 0 && entryDiscountFor(1, bar) > entryDiscountFor(2, bar));
    ok('the ABSOLUTE backstop still binds on a badly-chased entry even when its peers are equally bad',
      entryDiscountFor(0, 0) > 0);
    ok('…and an absent cohort falls back to the legacy absolute bar, never to zero (absent ≠ zero)',
      entryDiscountFor(3, null) === entryDiscountFor(3) && entryDiscountFor(3, null) > 0.04);
    ok('an empty or unscored cohort yields no bar', cohortEntryBar([]) === null && cohortEntryBar([null, '']) === null);
    ok('cohortEntryBar reads verdict objects as well as bare numbers',
      cohortEntryBar([{ entryQuality: 2 }, { entryQuality: 4 }]) === 3);
    // End-to-end: a whole finalize run over a uniform cohort must leave every zone alone.
    const uni = [{ t: 'NVDA', px: 209, hi: 236, lo: 164 }, { t: 'MSFT', px: 388, hi: 555, lo: 349 }, { t: 'JPM', px: 348, hi: 351, lo: 279 }];
    const r = finalizeTarget({ picks: [
      { ticker: 'SPY', weightPct: 40 },
      { ticker: 'NVDA', sector: 'Electronic Technology', weightPct: 40, entryZone: '200-215', stop: 190, target: 258, thesis: 'ai' },
      { ticker: 'MSFT', sector: 'Technology Services', weightPct: 35, entryZone: '370-395', stop: 340, target: 460, thesis: 'azure' },
      { ticker: 'JPM', sector: 'Finance', weightPct: 25, entryZone: '335-355', stop: 320, target: 400, thesis: 'bank' },
    ] }, { book: 10000, universe: uni,
      verdicts: [{ ticker: 'NVDA', entryQuality: 3 }, { ticker: 'MSFT', entryQuality: 3 }, { ticker: 'JPM', entryQuality: 3 }] });
    ok('end-to-end: a uniform-3 cohort rewrites no entry zone at all',
      !r.target.names.some((n) => n.entryTightened));
  }

  ok('a fair-or-better entry demands no discount', entryDiscountFor(6) === 0 && entryDiscountFor(9) === 0);
  ok('a poor entry demands a real one', entryDiscountFor(3) > 0.04 && entryDiscountFor(3) < 0.05);
  ok('the demand is CAPPED so the zone stays reachable (v102: a deep zone reads as never-buy)',
    entryDiscountFor(0) === AG_ENTRY_Q_MAX);
  ok('a missing/garbage verdict changes nothing', entryDiscountFor(null) === 0 && entryDiscountFor(undefined) === 0);

  const t = tightenEntryByQuality({ ticker: 'MA', px: 600, entry: '$565-$604' }, 3);
  ok('the ceiling lands below spot', t.entryTightened.to < 600);
  ok('…by exactly the demanded discount', Math.abs(t.entryTightened.to - 600 * (1 - entryDiscountFor(3))) < 0.02);
  ok('…and the rewritten zone still parses first-two-numbers as lo,hi (agentic-deploy contract)', (() => {
    const m = String(t.entry).replace(/,/g, '').match(/\d+(\.\d+)?/g);
    return +m[0] < +m[1] && Math.abs(+m[1] - t.entryTightened.to) < 0.02;
  })());
  ok('…keeping the model\'s band width', Math.abs((t.entryTightened.to - +String(t.entry).match(/\d+(\.\d+)?/g)[0]) - 39) < 0.5);

  const already = tightenEntryByQuality({ ticker: 'X', px: 600, entry: '$500-$520' }, 3);
  ok('a zone the model already set tighter is left alone (never loosens)', already.entryTightened === undefined);

  const def = tightenEntryByQuality({ ticker: 'KO', px: 92, entry: '$85-$93' }, 2, { exempt: true });
  ok('a defensive-floor name is exempt even on a terrible entry', def.entryTightened === undefined);

  const noPx = tightenEntryByQuality({ ticker: 'Y', entry: '$10-$12' }, 2);
  ok('no spot price ⇒ no change (never guess a band)', noPx.entryTightened === undefined);
}
{
  const picks = [
    { ticker: 'SPY', weightPct: 50 },
    { ticker: 'MA', sector: 'Finance', weightPct: 25, thesis: 'x', entryZone: '$565-$604', stop: 1, target: 2 },
    { ticker: 'KO', sector: 'Consumer Non-Durables', weightPct: 25, thesis: 'x', entryZone: '$85-$93', stop: 1, target: 2 },
  ];
  const universe = [{ t: 'MA', px: 600, hi: 601, lo: 464 }, { t: 'KO', px: 92, hi: 92.5, lo: 65 }];
  // MA is a genuinely WORSE entry than its cohort (2 vs KO's 5, median 3.5) — under the relative scale
  // that spread is what earns a haircut, where the old absolute bar would have tightened both.
  const verdicts = [
    { t: 'MA', businessOk: true, entryQuality: 2, rec: 'hold' },
    { t: 'KO', businessOk: true, entryQuality: 5, rec: 'hold' },
  ];
  const r = finalizeTarget({ picks }, { universe, verdicts, book: 10000, defensiveMin: 15 });
  const ma = r.target.names.find((n) => n.ticker === 'MA');
  const ko = r.target.names.find((n) => n.ticker === 'KO');
  ok('the non-defensive poor entry is tightened end-to-end', /entry-quality 2\/10/.test(ma.entry));
  ok('…and the defensive one carrying the floor is NOT', !/entry-quality/.test(ko.entry));
  ok('…with the tightening reported, not silent', r.entryBands.some((x) => x.startsWith('MA ')));
  ok('…and never reported for the exempt name', !r.entryBands.some((x) => x.startsWith('KO ')));

  // MANDATE A: with the floor at 0 there is no mandated ballast to protect, so a defensive name is a
  // pick like any other and faces the same entry discipline. The exemption returns with the floor.
  const noFloor = finalizeTarget({ picks }, { universe,
    verdicts: [{ t: 'MA', businessOk: true, entryQuality: 5, rec: 'hold' }, { t: 'KO', businessOk: true, entryQuality: 2, rec: 'hold' }],
    book: 10000 });
  const ko2 = noFloor.target.names.find((n) => n.ticker === 'KO');
  ok('with no floor active, a defensive name is no longer exempt from entry tightening',
    /entry-quality 2\/10/.test(ko2.entry));
}

// --- GOLD SLEEVE INJECTED STRUCTURALLY (2026-08-25) --------------------------------------------------
// The research CANNOT select gold: quality/growth/catalyst are meaningless for a bullion trust, so it
// takes the "no data" 5.0 on three of five sleeves and tops out at a 5.72 composite against a ~6.8
// marginal finalist. A mandate dial places it, exactly as SPY is handed to the synthesis as ballast.
{
  // MANDATE A (2026-09-08): the sleeve is no longer mandated, so the injection is asserted with an
  // explicit diversifierMin. The mechanism is unchanged and restoring the sleeve is one constant.
  const withGold = finalizeTarget(ALLOC, { ...base, diversifierMin: 5 });
  const g = withGold.target.names.find((n) => n.ticker === 'GLDM');
  ok('a gold sleeve is injected when the allocation contains none', !!g);
  ok('…at a real weight, inside the mandate band', g.weightPct >= 4 && g.weightPct <= 10.5);
  ok('…tagged as a diversifier rather than an equity sector', g.sector === 'Diversifier');
  ok('…and labelled a mandate sleeve, not a research pick', /mandate sleeve/.test(g.thesis));
  ok('the read is emitted for the card and the run log',
    withGold.target.diversifier && withGold.target.diversifier.floor > 0);

  const off = finalizeTarget(ALLOC, { ...base, diversifierMin: 0 });
  ok('diversifierMin:0 disables the injection entirely',
    !off.target.names.some((n) => n.ticker === 'GLDM'));
  const dflt = finalizeTarget(ALLOC, { ...base });
  ok('…and that is the Mandate A DEFAULT — no gold is injected unless asked for',
    !dflt.target.names.some((n) => n.ticker === 'GLDM'));

  // Never overrides a gold vehicle the allocation already carries (a different one, or a chosen weight).
  const own = finalizeTarget({ picks: [...ALLOC.picks, { ticker: 'IAU', sector: 'Diversifier', weightPct: 8,
    thesis: 'owner-chosen', entryZone: '$80-$90', stop: 70, target: 110 }] }, { ...base, diversifierMin: 5 });
  ok('an allocation that already holds gold is not given a second vehicle',
    !own.target.names.some((n) => n.ticker === 'GLDM'));
  ok('…and the one it chose survives', own.target.names.some((n) => n.ticker === 'IAU'));
}

// --- THE "ADDED STRUCTURALLY" NOTE KEYS ON AN INJECTION, NOT ON GOLD BEING PRESENT (2026-09-09) ------
// Caught on the first Mandate A target: the floor is 0 so nothing was injected, but GLDM reached the file
// anyway as a phase-out retention (held, dropped by one refresh), and the `method` prose claimed a gold
// sleeve had been "added structurally AFTER synthesis". Numbers were right; the sentence was false.
{
  const goldPrior = { asOf: '2026-08-04', names: [
    ...ALLOC.picks.map((p) => ({ ...p })),
    { ticker: 'GLDM', sector: 'Diversifier', weightPct: 5, entry: '$80-$90', stop: 75, target: 100, thesis: 'mandate sleeve (retired)' },
  ] };
  const heldWithGold = [...ALLOC.picks.map((p) => p.ticker), 'GLDM'];
  const retained = finalizeTarget(ALLOC, { ...base, diversifierMin: 0, prior: goldPrior, held: heldWithGold });
  const g = nameOf(retained, 'GLDM');
  ok('a held gold row dropped by the research is retained as a phase-out (floor 0, nothing injected)',
    !!g && g.phaseOut === true);
  ok('…and the method prose does NOT claim a sleeve was added structurally',
    !/added structurally/.test(retained.target.method));
  ok('…while the diversifier read still reports what is actually held',
    retained.target.diversifier && retained.target.diversifier.direct > 0 && retained.target.diversifier.floor === 0);
  const injected = finalizeTarget(ALLOC, { ...base, diversifierMin: 5 });
  ok('a genuine injection still writes the note', /added structurally/.test(injected.target.method));
}

// --- FIX A: stale-feed gate (2026-12-01) — hold gap-ridden research ---------------------------------
{
  const { staleFeedGate } = await import('./agentic-evidence.mjs');
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ ticker: 'T' + i })).concat([{ ticker: 'SPY' }, { ticker: 'GLDM' }]);
  const g1 = staleFeedGate({ rows: rows(20), staleFeed: ['T1', 'T2', 'T3'] });
  ok('3/20 non-fund names (15.0%) stale is NOT over the line', g1.blocked === false && g1.pct === 15);
  const g2 = staleFeedGate({ rows: rows(20), staleFeed: ['T1', 'T2', 'T3', 'T4'] });
  ok('4/20 (20%) blocks with the exact RESEARCH_INCOMPLETE line',
    g2.blocked && g2.message === 'RESEARCH_INCOMPLETE: stale feed for T1, T2, T3, T4 (20.0% of universe) — target not promoted');
  ok('funds (SPY/GLDM) count in neither numerator nor denominator',
    staleFeedGate({ rows: rows(20), staleFeed: ['SPY', 'GLDM'] }).blocked === false && staleFeedGate({ rows: rows(20), staleFeed: ['T1'] }).universe === 20);
  const g3 = staleFeedGate({ rows: rows(40), staleFeed: ['T5'] }, { held: ['t5'] });
  ok('a single stale name blocks when it is currently held', g3.blocked && g3.protectedHit.join() === 'T5');
  const g4 = staleFeedGate({ rows: rows(40), staleFeed: ['T6'] }, { prior: { names: [{ ticker: 'T6' }] } });
  ok('…or when it is in the prior committed target', g4.blocked);
  ok('a small stale list with nothing held/prior passes', staleFeedGate({ rows: rows(40), staleFeed: ['T7'] }, { held: ['T1'], prior: { names: [{ ticker: 'T2' }] } }).blocked === false);
  ok('no stale feed never blocks', staleFeedGate({ rows: rows(5), staleFeed: [] }).blocked === false);
  // 2026-12-07 owner waiver of NAMED prior-target names (never held names, only with the override).
  const pr = { names: [{ ticker: 'T6' }] };
  ok('named prior-target name passes only with override + waiver', staleFeedGate({ rows: rows(40), staleFeed: ['T6'] }, { prior: pr, waiveNames: ['T6'] }).blocked === true
    && staleFeedGate({ rows: rows(40), staleFeed: ['T6'] }, { prior: pr, ownerOverride: true, waiveNames: ['t6'] }).blocked === false);
  ok('waiver never lets a HELD stale name through', staleFeedGate({ rows: rows(40), staleFeed: ['T6'] }, { held: ['T6'], prior: pr, ownerOverride: true, waiveNames: ['T6'] }).blocked === true);
  ok('waiver reports the waived names and marks overridden', (() => { const g = staleFeedGate({ rows: rows(40), staleFeed: ['T6'] }, { prior: pr, ownerOverride: true, waiveNames: ['T6'] }); return g.waived.join() === 'T6' && g.overridden; })());

  // End-to-end through the CLI: exits non-zero, prints the line, leaves the committed target untouched.
  const { spawnSync } = await import('node:child_process');
  const { writeFileSync: wf, readFileSync: rf, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: pj, dirname: dn } = await import('node:path');
  const { fileURLToPath: fu } = await import('node:url');
  const here = dn(fu(import.meta.url)), tgt = pj(here, 'agentic-target.json'), before = rf(tgt, 'utf8');
  const ev = (t) => ({ quality: { status: 'missing', note: 'STALE FEED: financials older than 120 days' }, growth: { status: 'missing', note: 'STALE FEED: financials older than 120 days' } });
  const ranking = Array.from({ length: 5 }, (_, i) => ({ t: 'Z' + i, px: 10, hi: 12, lo: 8 }));
  const raw = { researchVersion: 'evidence-v1', ranking, research: { evidence: Object.fromEntries(ranking.map((r) => [r.t, ev(r.t)])) }, allocation: { picks: [] } };
  const f = pj(mkdtempSync(pj(tmpdir(), 'ft-')), 'raw.json'); wf(f, JSON.stringify(raw));
  const r = spawnSync('node', [pj(here, 'finalize-target.mjs'), f, '--write', '--asOf', '2026-12-01'], { encoding: 'utf8' });
  ok('CLI exits non-zero with RESEARCH_INCOMPLETE on a gap-ridden run', r.status !== 0 && /RESEARCH_INCOMPLETE: stale feed for Z0, Z1, Z2, Z3, Z4 \(100\.0% of universe\) — target not promoted/.test(r.stderr));
  ok('…and the committed target is byte-for-byte unchanged', rf(tgt, 'utf8') === before);
}

// --- ONE-TIME OWNER OVERRIDE of the stale-share hold (Jack, 2026-12-03) -----------------------------------
{
  const { staleFeedGate } = await import('./agentic-evidence.mjs');
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ ticker: 'T' + i }));
  const st = ['T1', 'T2', 'T3', 'T4', 'T5']; // 5/24? use 21 rows -> 23.8%; use 24 rows -> 20.8%
  const g = staleFeedGate({ rows: rows(24), staleFeed: st });
  ok('without the override, ~21% stale blocks', g.blocked && g.pct > 15);
  const o = staleFeedGate({ rows: rows(24), staleFeed: st }, { ownerOverride: true });
  ok('override passes ~21% stale when no held/prior name is stale', !o.blocked && o.overridden && o.pct > 15);
  ok('override still blocks when a held name is stale', staleFeedGate({ rows: rows(24), staleFeed: st }, { ownerOverride: true, held: ['t3'] }).blocked);
  ok('override still blocks when a prior-target name is stale', staleFeedGate({ rows: rows(24), staleFeed: st }, { ownerOverride: true, prior: { names: [{ ticker: 'T2' }] } }).blocked);
  ok('override is not "overridden" when the share is already under the line', staleFeedGate({ rows: rows(40), staleFeed: ['T7'] }, { ownerOverride: true }).overridden === false);

  const { spawnSync } = await import('node:child_process');
  const { writeFileSync: wf, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: pj, dirname: dn } = await import('node:path');
  const { fileURLToPath: fu } = await import('node:url');
  const here = dn(fu(import.meta.url));
  const ranking = Array.from({ length: 24 }, (_, i) => ({ t: 'Z' + i, px: 10, hi: 12, lo: 8 }));
  const good = { quality: { status: 'observed', score: 6, evidence: [{ source: 's', asOf: '2026-11-20', claim: 'c' }] } };
  const stale = { quality: { status: 'missing', note: 'STALE FEED: financials older than 120 days' }, growth: { status: 'missing', note: 'STALE FEED: financials older than 120 days' } };
  const raw = { researchVersion: 'evidence-v1', ranking, research: { evidence: Object.fromEntries(ranking.map((r, i) => [r.t, i < 5 ? stale : good])) }, allocation: { picks: [] } };
  const f = pj(mkdtempSync(pj(tmpdir(), 'ft-')), 'raw.json'); wf(f, JSON.stringify(raw));
  const base = spawnSync('node', [pj(here, 'finalize-target.mjs'), f, '--asOf', '2026-12-03'], { encoding: 'utf8' });
  ok('CLI without the flag blocks (exit 3)', base.status === 3 && /RESEARCH_INCOMPLETE/.test(base.stderr));
  const r = spawnSync('node', [pj(here, 'finalize-target.mjs'), f, '--asOf', '2026-12-03', '--owner-override-stale', 'Jack one-time run'], { encoding: 'utf8' });
  ok('CLI prints STALE_OVERRIDE and does not block', /STALE_OVERRIDE: 20\.8% stale \(Z0, Z1, Z2, Z3, Z4\) — owner-approved one-time run/.test(r.stdout) && r.status !== 3);
  const oo = { asOf: '2026-12-03', note: 'Jack one-time run', waived: 'stale-share', staleShare: 20.8, staleTickers: ['Z0'] };
  const carried = finalizeTarget(ALLOC, { ...base, ranked: RANKED, research: { coverage: 1, ownerOverride: oo } });
  ok('target carries research.ownerOverride', carried.target.research.ownerOverride.waived === 'stale-share' && carried.target.research.ownerOverride.note === 'Jack one-time run');
}

console.log(`\nfinalize-target.test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
