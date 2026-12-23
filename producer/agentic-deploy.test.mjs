// Offline unit checks for agentic-deploy.mjs — no network, no I/O. Run: node producer/agentic-deploy.test.mjs
import { planDeployment, PARK_DATED_REASONS, applyWashWaiver, WASH_WAIVED, marketRegime, EARNINGS_BLACKOUT_DAYS, AUTO_TURNOVER_CAP, MIN_HOLD_DAYS, REENTRY_COOLDOWN_DAYS, MIN_BUY,
  TLH_MIN_LOSS, TLH_MIN_LOSS_PCT, DEPOSIT_TRANCHE_DAYS, DEPOSIT_TRANCHE_PCT, DEPOSIT_TRANCHE_MIN } from './agentic-deploy.mjs';
import { activityFromDecisions } from './agentic-ledger.mjs';

let pass = 0, fail = 0;
const ok = (label, cond) => { if (cond) pass++; else { fail++; console.error(`✗ ${label}`); } };
const near = (label, got, want, tol = 1) => { if (Math.abs(got - want) <= tol) pass++; else { fail++; console.error(`✗ ${label}\n    got ${got} want ~${want}`); } };
const find = (arr, sym) => arr.find((x) => x.sym === sym);
const eqr = (label, got, want) => { if (got === want) pass++; else { fail++; console.error(`✗ ${label}\n    got ${got} want ${want}`); } };

const target = { driftTriggerPp: 5, names: [
  { ticker: 'SPY',   weightPct: 25, entry: '740-750',  stop: 690,  target: 815 },
  { ticker: 'NVDA',  weightPct: 20, entry: '205-215',  stop: 190,  target: 245 },
  { ticker: 'GOOGL', weightPct: 15, entry: '352-362',  stop: 320,  target: 415 },
  { ticker: 'JPM',   weightPct: 15, entry: '336-345',  stop: 310,  target: 375 },
  { ticker: 'V',     weightPct: 15, entry: '348-358',  stop: 320,  target: 385 },
  { ticker: 'LLY',   weightPct: 10, entry: '1130-1170',stop: 1085, target: 1300 },
]};
const quotes = { SPY: 747, NVDA: 209, GOOGL: 324.76, JPM: 348.8, V: 352.5, LLY: 1152 };

// All-cash book with $2000 fresh cash, and near-term earnings on V (7d) + LLY (13d), GOOGL gapped below entry.
const base = planDeployment({
  target, positions: [], cash: 2000, quotes,
  earnings: { V: { date: '2026-07-28', daysAway: 5 }, LLY: { date: '2026-08-05', daysAway: 13 } },
  opts: { asOf: '2026-07-23' },
});

ok('book = cash when all-cash', Math.abs(base.book - 2000) < 1);
ok('V deferred for earnings inside blackout', find(base.deferred, 'V') && find(base.deferred, 'V').reason === 'earnings');
ok('LLY NOT deferred (13d > 7d blackout)', !find(base.deferred, 'LLY'));
ok('GOOGL deferred: gapped below its planned entry zone', find(base.deferred, 'GOOGL') && find(base.deferred, 'GOOGL').reason === 'below-entry');
ok('SPY is an eligible buy', !!find(base.buys, 'SPY'));
ok('NVDA is an eligible buy (px inside entry, no near earnings)', !!find(base.buys, 'NVDA'));
ok('JPM is an eligible buy (earnings behind it)', !!find(base.buys, 'JPM'));
ok('deferred names are NOT bought', !find(base.buys, 'V') && !find(base.buys, 'GOOGL'));
ok('every buy carries a share count from the live price', base.buys.every((b) => b.shares > 0));
ok('total spent never exceeds cash', base.spent <= base.cash + 1e-6);
ok('deferred cash surfaced', base.deferredCash > 0);
ok('a warning names the deferred set', base.warnings.some((w) => w.includes('deferred')));

// below-STOP is treated as broken (harder than below-entry)
const broken = planDeployment({ target: { names: [{ ticker: 'NVDA', weightPct: 100, entry: '205-215', stop: 190 }] }, positions: [], cash: 1000, quotes: { NVDA: 185 }, opts: { asOf: '2026-07-23' } });
ok('below-stop → deferred as broken setup', find(broken.deferred, 'NVDA') && find(broken.deferred, 'NVDA').reason === 'below-stop');

// wash-sale blocks a rebuy even if otherwise eligible
const wash = planDeployment({ target: { names: [{ ticker: 'NVDA', weightPct: 100, entry: '205-215', stop: 190 }] }, positions: [], cash: 1000, quotes: { NVDA: 209 }, washMap: { NVDA: { until: '2026-08-01' } }, opts: { asOf: '2026-07-23' } });
ok('wash-sale name deferred, not bought', find(wash.deferred, 'NVDA') && find(wash.deferred, 'NVDA').reason === 'wash-sale' && !find(wash.buys, 'NVDA'));

// v105: a loss booked in the SELF-DIRECTED account blocks the agentic rebuy too (the IRS window is per
// taxpayer — the real Jul-29 NVDA loss / Aug-11 agentic rebuy case), and the deferral says which book.
const crossWash = planDeployment({ target: { names: [{ ticker: 'NVDA', weightPct: 100, entry: '205-215', stop: 190 }] }, positions: [], cash: 1000, quotes: { NVDA: 209 }, washMap: { NVDA: { until: '2026-08-28', date: '2026-07-29', account: 'main' } }, opts: { asOf: '2026-08-12' } });
const cw = find(crossWash.deferred, 'NVDA');
ok('a margin-book loss defers the agentic buy', cw && cw.reason === 'wash-sale' && !find(crossWash.buys, 'NVDA'));
ok('cross-account deferral names the other account', cw && /cross-account/.test(cw.detail));

// 2026-11-10 owner waiver: NVDA is dropped from the wash map BEFORE the planner sees it; other names keep their hold.
const waivedMap = applyWashWaiver({ NVDA: { until: '2026-12-01' }, V: { until: '2026-12-01' } });
ok('NVDA is on the owner waiver list', WASH_WAIVED.includes('NVDA'));
ok('waiver drops NVDA from the wash map and keeps V', !waivedMap.NVDA && !!waivedMap.V);
ok('waiver is case-insensitive and takes an override list', !applyWashWaiver({ v: { until: 'x' } }, ['V']).v && !!applyWashWaiver({ NVDA: { until: 'x' } }, []).NVDA);
const waivedPlan = planDeployment({ target: { names: [{ ticker: 'NVDA', weightPct: 100, entry: '205-215', stop: 190 }] }, positions: [], cash: 1000, quotes: { NVDA: 209 }, washMap: applyWashWaiver({ NVDA: { until: '2026-08-01' } }), opts: { asOf: '2026-07-23' } });
ok('a waived NVDA is bought, not deferred', !!find(waivedPlan.buys, 'NVDA') && !find(waivedPlan.deferred, 'NVDA'));

// over-target holding triggers a trim (taxable, sequenced before the buys it funds)
const over = planDeployment({
  target: { driftTriggerPp: 5, names: [{ ticker: 'NVDA', weightPct: 10, entry: '205-215', stop: 190 }, { ticker: 'SPY', weightPct: 90, entry: '740-750', stop: 690 }] },
  positions: [{ symbol: 'NVDA', qty: 5, avgCost: 150 }], cash: 0, quotes: { NVDA: 209, SPY: 747 }, opts: { asOf: '2026-07-23' },
});
ok('over-drift NVDA generates a trim', find(over.trims, 'NVDA'));
ok('trim note flags the sell-before-buy sequencing', /sequenced before the buys/.test(find(over.trims, 'NVDA').note));

// pro-rate when cash < total gap: two equal-gap eligible names split a small pot
const prorate = planDeployment({ target: { names: [{ ticker: 'SPY', weightPct: 50, entry: '740-750', stop: 690 }, { ticker: 'JPM', weightPct: 50, entry: '336-345', stop: 310 }] }, positions: [], cash: 100, quotes: { SPY: 747, JPM: 348.8 }, opts: { asOf: '2026-07-23' } });
near('pro-rated buys sum to the small cash pot', prorate.spent, 100, 1);

// ---- policy blackout (v95) — same reasoning as earnings: don't deploy into a dated binary event ----
const POL = { events: [
  { date: '2026-07-27', title: 'Section 232 tariff ruling', impact: 'high', tickers: ['NVDA'], source: 'https://example.gov/r' },
  { date: '2026-07-27', title: 'Comment period closes', impact: 'low', tickers: ['JPM'] },
  { date: '2026-11-01', title: 'Distant ruling', impact: 'high', tickers: ['SPY'], source: 'https://example.gov/d' },
] };
const polTarget = { names: [{ ticker: 'NVDA', weightPct: 100, entry: '205-215', stop: 190 }] };
const polArgs = { positions: [], cash: 1000, quotes: { NVDA: 209, JPM: 348.8, SPY: 747 }, opts: { asOf: '2026-07-23' } };

const polDefer = planDeployment({ ...polArgs, target: polTarget, policy: POL });
ok('high-impact policy event inside the window defers the buy', find(polDefer.deferred, 'NVDA') && find(polDefer.deferred, 'NVDA').reason === 'policy');
ok('policy-deferred name is not bought', !find(polDefer.buys, 'NVDA'));
ok('policy deferral names the event and date', /Section 232 tariff ruling on 2026-07-27/.test(find(polDefer.deferred, 'NVDA').detail));

// Absent or empty calendar must be a complete no-op — this is the shipped default.
ok('no policy calendar → normal buy', !!find(planDeployment({ ...polArgs, target: polTarget }).buys, 'NVDA'));
ok('empty policy calendar → normal buy', !!find(planDeployment({ ...polArgs, target: polTarget, policy: { events: [] } }).buys, 'NVDA'));

// Low-impact events are context, not blockers — over-blocking would quietly starve the deploy plan.
const lowImpact = planDeployment({ ...polArgs, target: { names: [{ ticker: 'JPM', weightPct: 100, entry: '330-345', stop: 310 }] }, policy: POL });
ok('low-impact policy event does not defer', !!find(lowImpact.buys, 'JPM') && !find(lowImpact.deferred, 'JPM'));

// A high-impact event months out is real but not imminent.
const distant = planDeployment({ ...polArgs, target: { names: [{ ticker: 'SPY', weightPct: 100, entry: '740-750', stop: 690 }] }, policy: POL });
ok('distant policy event does not defer today', !!find(distant.buys, 'SPY'));

// Wash-sale and earnings still outrank policy in the guardrail order.
const washFirst = planDeployment({ ...polArgs, target: polTarget, policy: POL, washMap: { NVDA: { until: '2026-08-01' } } });
ok('wash-sale still takes precedence over policy', find(washFirst.deferred, 'NVDA').reason === 'wash-sale');
const earnFirst = planDeployment({ ...polArgs, target: polTarget, policy: POL, earnings: { NVDA: { date: '2026-07-26' } } });
ok('earnings still takes precedence over policy', find(earnFirst.deferred, 'NVDA').reason === 'earnings');

// ═══ v96 — full-book planner: off-target exits, TLH, tax math, auto tier ═══

// The exact shape of the 2026-08 gap: 40% of the book in names the research dropped, target names
// starved. Off-target holds must become exits whose proceeds fund the underweights.
const fullBook = planDeployment({
  target: { driftTriggerPp: 5, names: [
    { ticker: 'SPY',  weightPct: 40, entry: '740-750', stop: 690, target: 815 },
    { ticker: 'AAPL', weightPct: 40, entry: '304-312', stop: 284, target: 340 },
    { ticker: 'UNH',  weightPct: 20, entry: '398-412', stop: 366, target: 465 },
  ]},
  positions: [
    { symbol: 'SPY',  qty: 1, avgCost: 700 },     // held target name, near weight
    { symbol: 'MSFT', qty: 2, avgCost: 400 },     // off-target, at a GAIN
    { symbol: 'GE',   qty: 1, avgCost: 380 },     // off-target, at a LOSS
  ],
  cash: 50, quotes: { SPY: 750, AAPL: 309, UNH: 403, MSFT: 450, GE: 340 },
  opts: { asOf: '2026-08-07' },
});
ok('off-target MSFT becomes an exit', find(fullBook.exits, 'MSFT') && find(fullBook.exits, 'MSFT').kind === 'exit');
ok('off-target GE becomes an exit', !!find(fullBook.exits, 'GE'));
ok('held target name is NOT exited', !find(fullBook.exits, 'SPY'));
near('exit sells the whole position', find(fullBook.exits, 'MSFT').dollars, 900, 1);
near('exit carries realized ST P&L vs avg cost', find(fullBook.exits, 'MSFT').pl, 100, 1);
near('loss exit carries a negative P&L', find(fullBook.exits, 'GE').pl, -40, 1);
ok('sells are ordered losses-first', fullBook.sells[0].sym === 'GE');
near('taxSummary nets gains against losses', fullBook.taxSummary.net, 60, 2);
// v98 (limited margin): proceeds are spendable the same session, so there is ONE buy leg funded by
// settled cash + this ticket's proceeds — the old `buysT1` split is gone.
ok('buys draw on settled cash AND the sale proceeds', fullBook.spent > 50);
ok('buys never exceed cash + proceeds', fullBook.spent <= 50 + fullBook.proceeds + 1e-6);
ok('deployable pool = settled cash + proceeds', Math.abs(fullBook.deployable - (50 + fullBook.proceeds)) < 0.02);
ok('cash reports SETTLED cash, not the pool', Math.abs(fullBook.cash - 50) < 1e-6);
ok('buys target the underweight names in one leg', !!find(fullBook.buys, 'AAPL') && !!find(fullBook.buys, 'UNH'));
ok('no T+1 leg is emitted any more', fullBook.buysT1.length === 0);
ok('buys are flagged as leaning on sale proceeds', fullBook.buysNeedProceeds === true);
ok('turnover sums sells + buys', fullBook.turnover > 1200);
// 2026-08-25 (owner): the auto tier is $10k, so a full-book rebalance on this ~$1.5k fixture is now
// INSIDE it — the confirm tier survives only for tickets larger than the cap. The over-cap mechanism
// itself is pinned separately below via the opts.autoCap override.
ok('a full-book rebalance sits inside the $10k auto tier', fullBook.autoEligible === true && fullBook.turnover <= AUTO_TURNOVER_CAP && fullBook.autoCap === AUTO_TURNOVER_CAP);
const overCap = planDeployment({
  target: { driftTriggerPp: 5, names: [
    { ticker: 'SPY',  weightPct: 40, entry: '740-750', stop: 690, target: 815 },
    { ticker: 'AAPL', weightPct: 40, entry: '304-312', stop: 284, target: 340 },
    { ticker: 'UNH',  weightPct: 20, entry: '398-412', stop: 366, target: 465 },
  ]},
  positions: [
    { symbol: 'SPY',  qty: 1, avgCost: 700 },
    { symbol: 'MSFT', qty: 2, avgCost: 400 },
    { symbol: 'GE',   qty: 1, avgCost: 380 },
  ],
  cash: 50, quotes: { SPY: 750, AAPL: 309, UNH: 403, MSFT: 450, GE: 340 },
  opts: { asOf: '2026-08-07', autoCap: 500 },
});
ok('a ticket over the cap is NOT auto-eligible (mechanism)', overCap.autoEligible === false && overCap.turnover > 500 && overCap.autoCap === 500);
ok('summary mentions the exits and the tax net', /exit/.test(fullBook.summary) && /ST tax/.test(fullBook.summary));

// Auto tier: small clean ticket within AUTO_TURNOVER_CAP is auto-eligible.
const small = planDeployment({ target: { names: [{ ticker: 'SPY', weightPct: 100, entry: '740-750', stop: 690 }] },
  positions: [], cash: 300, quotes: { SPY: 750 }, opts: { asOf: '2026-08-07' } });
ok('small clean ticket is auto-eligible', small.autoEligible === true && small.turnover <= AUTO_TURNOVER_CAP);

// TLH: a target name deep underwater is harvested — full position, wash-blocked from the buy legs.
const tlhTarget = { driftTriggerPp: 5, names: [
  { ticker: 'GOOGL', weightPct: 50, entry: '370-382', stop: 332, target: 440 },
  { ticker: 'SPY',   weightPct: 50, entry: '740-750', stop: 690, target: 815 },
]};
const tlh = planDeployment({
  target: tlhTarget,
  positions: [{ symbol: 'GOOGL', qty: 2, avgCost: 400 }], // px 250 → −$300 loss (>max($200,10% of $800))
  cash: 1000, quotes: { GOOGL: 250, SPY: 750 }, opts: { asOf: '2026-08-07' },
});
ok('deep-loss target name is harvested', find(tlh.harvests, 'GOOGL') && find(tlh.harvests, 'GOOGL').kind === 'harvest');
near('harvest realizes the ST loss', find(tlh.harvests, 'GOOGL').pl, -300, 1);
ok('harvested name is NOT bought back this ticket', !find(tlh.buys, 'GOOGL') && !find(tlh.buysT1, 'GOOGL'));
ok('harvest adds a wash-sale deferral for the rebuy', find(tlh.deferred, 'GOOGL') && find(tlh.deferred, 'GOOGL').reason === 'wash-sale');
ok('SPY still gets bought', !!find(tlh.buys, 'SPY'));

// TLH threshold: a small loss is left alone (harvesting dust isn't worth the underweight).
const smallLoss = planDeployment({ target: tlhTarget,
  positions: [{ symbol: 'GOOGL', qty: 2, avgCost: 350 }], cash: 100, quotes: { GOOGL: 340, SPY: 750 }, opts: { asOf: '2026-08-07' } });
ok('a −$20 loss is below the harvest floor', !find(smallLoss.harvests || [], 'GOOGL'));

// MANDATE A (2026-09-08): the floor moved 75/5% → 200/10%. A harvest sells the WHOLE position and the
// wash guard then blocks the rebuy for 30 days, so at the old floor this was a de-facto −5% hard stop
// with a forced month out — on a book whose names routinely swing ±5% in a fortnight. The tax saved
// (~$19 on a $75 loss at a 25% marginal rate) does not pay for 30 days out of a name the research still
// wants. This regression pins the SIZE of loss that no longer triggers it.
{
  const oldFloorOnly = planDeployment({ target: tlhTarget,
    // −$120 on $800 cost: clears max($75, 5%) comfortably, misses max($200, 10%).
    positions: [{ symbol: 'GOOGL', qty: 2, avgCost: 400 }],
    cash: 1000, quotes: { GOOGL: 340, SPY: 750 }, opts: { asOf: '2026-08-07' } });
  ok('a loss that cleared the OLD floor is no longer harvested', !find(oldFloorOnly.harvests || [], 'GOOGL'));
  ok('…so no wash-sale block is manufactured against a name the target still wants',
    (find(oldFloorOnly.deferred, 'GOOGL') || {}).reason !== 'wash-sale');
  ok('…and the position is simply held', TLH_MIN_LOSS === 200 && TLH_MIN_LOSS_PCT === 10);
  // The PERCENT arm must bind independently: a big position with a shallow % loss stays untouched.
  const shallowPct = planDeployment({ target: tlhTarget,
    // −$250 on $10,000 cost = 2.5%: clears the $200 arm, misses the 10% arm ⇒ max() keeps it held.
    positions: [{ symbol: 'GOOGL', qty: 25, avgCost: 400 }],
    cash: 100, quotes: { GOOGL: 390, SPY: 750 }, opts: { asOf: '2026-08-07' } });
  ok('the percent arm binds too — a shallow % loss on a large position is not harvested',
    !find(shallowPct.harvests || [], 'GOOGL'));
}

// Cross-account wash guard: the margin book bought the name within 30d → no harvest (loss disallowed),
// and a loss-EXIT is flagged washRisk but still exits (allocation dominates; only the tax benefit dies).
const cross = planDeployment({
  target: tlhTarget,
  positions: [{ symbol: 'GOOGL', qty: 2, avgCost: 600 }, { symbol: 'INTC', qty: 10, avgCost: 40 }],
  cash: 0, quotes: { GOOGL: 340, SPY: 750, INTC: 30 },
  crossActivity: { GOOGL: { lastBuyDate: '2026-07-20' }, INTC: { lastBuyDate: '2026-07-25' } },
  opts: { asOf: '2026-08-07' },
});
ok('cross-account recent buy blocks the harvest', !find(cross.harvests, 'GOOGL'));
ok('…with a warning naming the reason', cross.warnings.some((w) => /TLH skipped on GOOGL/.test(w)));
ok('off-target loss-exit still exits but is flagged washRisk', find(cross.exits, 'INTC') && find(cross.exits, 'INTC').washRisk === true);
const crossOld = planDeployment({ ...{ target: tlhTarget, positions: [{ symbol: 'GOOGL', qty: 2, avgCost: 600 }], cash: 0, quotes: { GOOGL: 340, SPY: 750 } },
  crossActivity: { GOOGL: { lastBuyDate: '2026-06-01' } }, opts: { asOf: '2026-08-07' } });
ok('a cross-account buy OUTSIDE 30d does not block the harvest', !!find(crossOld.harvests, 'GOOGL'));

// Trims now carry the tax estimate too.
const trimTax = planDeployment({
  target: { driftTriggerPp: 5, names: [{ ticker: 'NVDA', weightPct: 10, entry: '205-215', stop: 190 }, { ticker: 'SPY', weightPct: 90, entry: '740-750', stop: 690 }] },
  positions: [{ symbol: 'NVDA', qty: 5, avgCost: 150 }], cash: 0, quotes: { NVDA: 209, SPY: 747 }, opts: { asOf: '2026-07-23' },
});
ok('trim carries realized P&L', typeof find(trimTax.trims, 'NVDA').pl === 'number' && find(trimTax.trims, 'NVDA').pl > 0);
ok('trim proceeds fund a same-session buy of the underweight name', !!find(trimTax.buys, 'SPY'));

// ═══ v98 — limited margin (2026-08-11): instant settlement + the PDT day-trade guard ═══

// Instant settlement: with zero settled cash, a ticket's own sale proceeds still fund its buys today.
const noCash = planDeployment({
  target: { driftTriggerPp: 5, names: [{ ticker: 'AAPL', weightPct: 100, entry: '304-312', stop: 284 }] },
  positions: [{ symbol: 'MSFT', qty: 2, avgCost: 400 }],
  cash: 0, quotes: { AAPL: 309, MSFT: 450 }, opts: { asOf: '2026-08-11' },
});
ok('zero settled cash still funds buys from this ticket\'s proceeds', !!find(noCash.buys, 'AAPL') && noCash.spent > 0);
ok('…and the plan flags that the buys need the sells to fill first', noCash.buysNeedProceeds === true);
ok('…summary spells out the same-session funding', /same session/.test(noCash.summary));

// PDT guard: a name BOUGHT TODAY is never sold today — one day trade is one too many on a sub-$25k
// margin account, and the hourly executor would otherwise walk into the 4-in-5 restriction.
const pdtArgs = {
  target: { driftTriggerPp: 5, names: [{ ticker: 'AAPL', weightPct: 100, entry: '304-312', stop: 284 }] },
  positions: [{ symbol: 'MSFT', qty: 2, avgCost: 400 }],
  cash: 0, quotes: { AAPL: 309, MSFT: 450 }, opts: { asOf: '2026-08-11' },
};
const pdt = planDeployment({ ...pdtArgs, accountActivity: { MSFT: { lastBuyDate: '2026-08-11' } } });
ok('a name bought TODAY is not sold today', !find(pdt.exits, 'MSFT'));
ok('…it lands in blockedSells with the day-trade reason', find(pdt.blockedSells, 'MSFT') && find(pdt.blockedSells, 'MSFT').blocked === 'day-trade');
ok('…with a warning naming the guard', pdt.warnings.some((w) => /day trade/.test(w)));
ok('…and its proceeds are NOT counted as funding', pdt.proceeds === 0 && pdt.spent === 0);
// (a buy a few days back is now the MIN-HOLD's territory — see the churn-governor section below;
//  only a buy outside that window sells freely)
const pdtOld = planDeployment({ ...pdtArgs, accountActivity: { MSFT: { lastBuyDate: '2026-07-01' } } });
ok('a buy outside the min-hold window does not block the sell', !!find(pdtOld.exits, 'MSFT') && !pdtOld.blockedSells.length);
ok('no accountActivity → no blocking (nothing to key off)', !!find(planDeployment(pdtArgs).exits, 'MSFT'));

// The guard covers every sell kind, not just exits.
const pdtHarvest = planDeployment({
  target: { driftTriggerPp: 5, names: [{ ticker: 'GOOGL', weightPct: 50, entry: '370-382', stop: 332 }, { ticker: 'SPY', weightPct: 50, entry: '740-750', stop: 690 }] },
  positions: [{ symbol: 'GOOGL', qty: 2, avgCost: 600 }], cash: 1000, quotes: { GOOGL: 340, SPY: 750 },
  accountActivity: { GOOGL: { lastBuyDate: '2026-08-11' } }, opts: { asOf: '2026-08-11' },
});
ok('a harvest of a name bought today is blocked too', !find(pdtHarvest.harvests, 'GOOGL') && !!find(pdtHarvest.blockedSells, 'GOOGL'));
const pdtTrim = planDeployment({
  target: { driftTriggerPp: 5, names: [{ ticker: 'NVDA', weightPct: 10, entry: '205-215', stop: 190 }, { ticker: 'SPY', weightPct: 90, entry: '740-750', stop: 690 }] },
  positions: [{ symbol: 'NVDA', qty: 5, avgCost: 150 }], cash: 0, quotes: { NVDA: 209, SPY: 747 },
  accountActivity: { NVDA: { lastBuyDate: '2026-08-11' } }, opts: { asOf: '2026-08-11' },
});
ok('a trim of a name bought today is blocked too', !find(pdtTrim.trims, 'NVDA') && !!find(pdtTrim.blockedSells, 'NVDA'));

// ── v102: symmetric entry band, zone ageing, idle-cash deadline, index parking ──────────────────
// Fresh target (asOf == asOf) so zones are live; one name, so the arithmetic is checkable by hand.
const band = (px, extra = {}, tgt = {}) => planDeployment({
  target: { asOf: '2026-08-11', driftTriggerPp: 5, names: [{ ticker: 'V', weightPct: 100, entry: '364-372', stop: 328 }], ...tgt },
  positions: [], cash: 1000, quotes: { V: px, SPY: 750 }, opts: { asOf: '2026-08-11' }, ...extra,
});
const defReason = (p, sym) => (p.deferred.find((d) => d.sym === sym) || {}).reason;

// (a) TOLERANCE — the live 2026-08-11 case: V at $363.22 vs a $364 floor is 0.2% under = noise.
ok('a 0.2% miss under the entry floor no longer defers', !!find(band(363.22).buys, 'V'));
ok('…and a real break below the floor still does', defReason(band(340), 'V') === 'below-entry');
ok('below-stop stays absolute — no tolerance band', defReason(band(320), 'V') === 'below-stop');

// (b) UPPER BOUND — the gap that would have bought all 7 names above their zones on 2026-08-11.
ok('a small premium over the entry ceiling is tolerated', !!find(band(375).buys, 'V'));
ok('a real premium over the ceiling defers (above-entry)', defReason(band(400), 'V') === 'above-entry');

// (c) AGEING — ASYMMETRIC since 2026-09-08. v102 made a stale target waive BOTH sides, because three of
// seven names read "below entry" at once purely from six-day-old zones and deferring the whole book on
// the guard's own staleness is the bug that rule exists to prevent. But waiving both also switched off
// the "too expensive" check, and on 2026-09-02 that let MA fill at $588.82 against its own $584.33
// ceiling and V at $378.30 against $372.50 — on a 9-day-stale target, with V one trading day from
// clearing cleanly. A stale zone tells you which way price MOVED, and the two directions differ:
//   • zone now ABOVE spot ⇒ price FELL ⇒ buying the pullback is fair, and deferring is the v102 bug.
//   • zone now BELOW spot ⇒ price RAN  ⇒ paying up on an ageing thesis has nothing to recommend it.
const staleBelow = band(340, {}, { asOf: '2026-07-12' });
ok('a stale zone still waives the BELOW-entry check (the v102 whole-book-stall lesson survives)',
  !!find(staleBelow.buys, 'V') && staleBelow.entryPolicy.zonesStale === true);
ok('…and says so in the warnings', staleBelow.warnings.some((w) => /advisory/i.test(w)));
const staleAbove = band(400, {}, { asOf: '2026-07-12' });
ok('…but the ABOVE-entry check SURVIVES staleness — an ageing thesis is not a reason to pay up',
  defReason(staleAbove, 'V') === 'above-entry');
ok('…and the deferral explains why it still binds while the other side is advisory',
  /ageing thesis/.test(find(staleAbove.deferred, 'V').detail));
ok('…with both flags exposed for the consumer to mirror',
  staleAbove.entryPolicy.belowBandActive === false && staleAbove.entryPolicy.aboveBandActive === true);
ok('…and bandsActive keeps its old below-side meaning for back-compat',
  staleAbove.entryPolicy.bandsActive === staleAbove.entryPolicy.belowBandActive);
// REGRESSION: the 2026-09-02 fill. V at $378.30 against a $372.50 tolerance ceiling on a stale target.
{
  const sep2 = planDeployment({
    target: { asOf: '2026-08-25', driftTriggerPp: 5, names: [{ ticker: 'V', weightPct: 100, entry: '$362-365.20', stop: 336 }] },
    positions: [], cash: 1000, quotes: { V: 378.30, SPY: 750 }, opts: { asOf: '2026-09-02' },
  });
  ok('the live 2026-09-02 V fill would now be deferred, not filled above its own ceiling',
    (sep2.deferred.find((d) => d.sym === 'V') || {}).reason === 'above-entry');
}

// (d) IDLE DEADLINE — cash sitting past the deadline waives the bands and tranches in.
const idle = band(400, { opts: { asOf: '2026-08-11', cashIdleDays: 12 } });
ok('past the idle deadline the bands are waived', !!find(idle.buys, 'V') && idle.entryPolicy.idleOverdue === true);
ok('…and only a tranche of the idle cash is deployed', idle.entryPolicy.tranching === true && idle.spent < 500);
ok('…while a small balance is swept whole, not tranched forever',
  planDeployment({ target: { asOf: '2026-08-11', names: [{ ticker: 'V', weightPct: 100, entry: '364-372', stop: 328 }] },
    positions: [], cash: 200, quotes: { V: 400 }, opts: { asOf: '2026-08-11', cashIdleDays: 30 } }).entryPolicy.tranching === false);

const near2 = (a, b) => Math.abs(a - b) < 0.1;
// ONE SLICE A DAY (Jack, 2026-12-23). The forced path had the same flaw the deposit path lost on 2026-09-08: it
// took a slice per PASS, and the executor passes every hour. Replays the real day: $2,047.27 idle 9 days, four new
// names, UNP on a wash-sale hold to 2027-01-15. It bought $1,816.29 in six rounds and left $231 for UNP's $852.
// Dated from Dec 24, the rule's first day: Dec 23 itself is not counted as a slice (OLD_RULE_DAY).
{
  const names = [['GWW', 8.64, 1421], ['AVGO', 7.4, 395.5], ['VRSK', 6.99, 212.5], ['CTAS', 6.58, 225.6], ['UNP', 9.05, 281]];
  const target = { asOf: '2026-12-23', driftTriggerPp: 5, names: names.map(([ticker, weightPct]) => ({ ticker, weightPct })) };
  const quotes = Object.fromEntries(names.map(([sym, , px]) => [sym, px])), washMap = { UNP: { until: '2027-01-15' } };
  const book = 9400, qty = {}, lots = {};
  let cash = 2047.27;
  const pass = (asOf, idleDays, extra = {}) => {
    const accountActivity = Object.fromEntries(Object.entries(lots).map(([sym, buys]) => [sym, { lastBuyDate: buys.at(-1).date, buys }]));
    const plan = planDeployment({ target, cash, quotes, washMap, accountActivity,
      positions: Object.entries(qty).map(([symbol, quantity]) => ({ symbol, quantity, avgCost: quotes[symbol] })),
      opts: { asOf, book, cashIdleDays: idleDays }, ...extra });
    for (const b of plan.buys) { qty[b.sym] = (qty[b.sym] || 0) + b.dollars / quotes[b.sym]; (lots[b.sym] ||= []).push({ date: asOf, dollars: b.dollars, shares: b.dollars / quotes[b.sym] }); }
    cash = +(cash - plan.spent).toFixed(2);
    return plan;
  };
  const free = +(2047.27 - book * 0.0905).toFixed(2);   // UNP's $850.70 is on hold
  const first = pass('2026-12-24', 10);
  near('the first pass puts in one slice of the cash that is not on hold', first.spent, free * 0.34, 0.05);
  near('…and sets the held name\'s money aside', first.entryPolicy.heldCash, book * 0.0905, 0.01);
  ok('…the ticket says which slice this is', first.warnings.some((w) => /slice 1 of 3/.test(w)) && first.entryPolicy.slice.of === 3);
  ok('…and names the hold and its date', first.warnings.some((w) => /on hold for UNP until 2027-01-15/.test(w)));
  const rest = [1, 2, 3, 4, 5, 6].map(() => pass('2026-12-24', 10));
  ok('six more hourly passes that day buy nothing', rest.every((x) => x.spent === 0 && x.buys.length === 0 && x.entryPolicy.idleWait === true));
  ok('…and say why', rest[0].warnings.some((w) => /one slice a day/.test(w)));
  const second = pass('2026-12-28', 14);
  near('the next session puts in half of what is left, weekend and holiday included', second.spent, free * 0.33, 0.1);
  ok('…once', pass('2026-12-28', 14).spent === 0 && /slice 2 of 3/.test(second.warnings.join()));
  const third = pass('2026-12-29', 15);
  near('the third session puts in the rest', third.spent, free * 0.33, 0.1);
  near('UNP\'s cash is still there', cash, book * 0.0905, 0.05);
  const after = pass('2026-12-30', 16);
  ok('cash that is only on hold buys nothing and does not waive the entry bands', after.spent === 0 && after.entryPolicy.idleOverdue === false
    && after.entryPolicy.aboveBandActive === true && after.entryPolicy.idleDays === 16);
  const clear = planDeployment({ target, cash, quotes, positions: Object.entries(qty).map(([symbol, quantity]) => ({ symbol, quantity, avgCost: quotes[symbol] })),
    opts: { asOf: '2027-01-15', book, cashIdleDays: null } });
  ok('on Jan 15 the hold clears, the money is free, and UNP takes the largest share of it', clear.entryPolicy.heldCash === 0
    && near2(clear.spent, 850.7) && clear.buys.every((b) => b.sym === 'UNP' || b.dollars < find(clear.buys, 'UNP').dollars));
  // The day this was found: $230.98 left, UNP still on hold. The old code would have spent it the next morning.
  const tomorrow = planDeployment({ target, cash: 230.98, quotes, washMap, positions: [], opts: { asOf: '2026-12-24', book, cashIdleDays: 10 } });
  ok('Dec 24: the last $231 stays for UNP', tomorrow.spent === 0 && tomorrow.entryPolicy.heldCash === 230.98);
  ok('…and the ticket admits it is short', tomorrow.warnings.some((w) => /was planned, only \$230\.98 is there/.test(w)));
}
{
  const one = (cash, extra = {}, activity = {}) => planDeployment({ target: { asOf: '2026-08-11', names: [{ ticker: 'V', weightPct: 100 }] }, positions: [], cash,
    quotes: { V: 400 }, accountActivity: activity, ...extra, opts: { asOf: '2026-08-12', cashIdleDays: 12, ...(extra.opts || {}) } });
  const lots = (...dates) => ({ V: { lastBuyDate: dates.at(-1), buys: dates.map((date) => ({ date, dollars: 100, shares: 0.25 })) } });
  near('a stressed tape halves the slice', one(3000, { vix: { v: 33 }, opts: { cashIdleDays: 25 } }).entryPolicy.cashThisPass, 510, 0.01);
  ok('…and takes six sessions', one(3000, { vix: { v: 33 }, opts: { cashIdleDays: 25 } }).entryPolicy.slice.of === 6);
  ok('a small balance goes in whole on a day with no buy', one(200).spent === 200);
  ok('…but waits when today\'s slice has gone', one(200, {}, lots('2026-08-12')).spent === 0);
  near('buys from before the deadline passed are not slices', one(900, {}, lots('2026-08-03')).entryPolicy.cashThisPass, 306, 0.01);
  near('old slices do not speed up a deposit that lands weeks later', one(900, { opts: { asOf: '2026-09-10', cashIdleDays: 41 } }, lots('2026-08-12', '2026-08-13')).entryPolicy.cashThisPass, 306, 0.01);
  const swap = planDeployment({ target: { asOf: '2026-08-12', driftTriggerPp: 5, names: [{ ticker: 'V', weightPct: 100 }] }, cash: 900, quotes: { V: 400, OLD: 50 },
    positions: [{ symbol: 'OLD', quantity: 20, avgCost: 60 }], accountActivity: lots('2026-08-12'), opts: { asOf: '2026-08-12', cashIdleDays: 12 } });
  ok('sale proceeds still move the same day', swap.proceeds === 1000 && swap.spent === 1000);
}

// NO OUTSIZED LAST SLICE (2026-12-23). The last slice was 100% of what was there, so a deposit that landed on slice day 3
// rode along: $396 left over plus $1,500 new as one $1,896 buy. A day is now capped at the larger of one tranche of the
// free cash and 1.1 times the biggest day in the run. Six passes a day; the fills go to a ledger and come back through
// activityFromDecisions, the way the executor does it.
{
  const DAYS = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-19'];
  const play = ({ cash, hold = 0, land = {}, sell = {}, idle = 9, vix = () => 15, macro = null, days = 6 }) => {
    const ledger = [], byDay = [], passes = [], free = [], plans = [];
    DAYS.slice(0, days).forEach((asOf, i) => {
      cash = +(cash + (land[i + 1] || 0)).toFixed(2); free.push(cash - hold);
      let old = sell[i + 1] || 0, own = 0, n = 0;
      for (let k = 0; k < 6; k++) {
        const p = planDeployment({ target: { asOf, driftTriggerPp: 5, names: [{ ticker: 'BUY', weightPct: 60 }, ...(hold ? [{ ticker: 'HLD', weightPct: hold / 500 }] : [])] },
          positions: old ? [{ symbol: 'OLD', quantity: old / 50, avgCost: 50 }] : [], cash, quotes: { BUY: 100, HLD: 50, OLD: 50 }, washMap: hold ? { HLD: { until: '2027-02-15' } } : {}, macro, vix: { v: vix(i + 1, k) },
          accountActivity: activityFromDecisions(ledger, { asOf }), opts: { asOf, book: 50000, cashIdleDays: cash >= 200 ? idle + Math.round((Date.parse(asOf) - Date.parse(DAYS[0])) / 86400000) : 0 } });
        if (!(p.turnover >= 25)) continue;
        if (p.spent - p.proceeds > 1) { own += p.spent - p.proceeds; n++; plans[i] ??= p; }
        cash = +(cash + p.proceeds - p.spent).toFixed(2); old = 0;
        ledger.push({ date: asOf, trades: [...p.sells.map((x) => ({ sym: x.sym, side: 'SELL', dollars: x.dollars, priceAt: x.price })), ...p.buys.map((x) => ({ sym: x.sym, side: 'BUY', dollars: x.dollars, priceAt: x.price }))] });
      }
      byDay.push(own); passes.push(n);
    });
    return { byDay, passes, free, plans, cash };
  };
  const goes = (label, o, want, left = 0) => {
    const r = play(o), hit = r.byDay.every((x, i) => Math.abs(x - want[i]) < 0.1);
    ok(`${label}: ${want.map((x) => '$' + x).join(', ')}`, hit && Math.abs(r.cash - left) < 0.1 && r.passes.every((n) => n <= 1));
    if (!hit) console.log('    got', r.byDay.map((x) => x.toFixed(2)).join(', '), 'passes', r.passes.join('/'));
    return r;
  };
  goes('no new money, three slices as before', { cash: 1200 }, [408, 396, 396, 0, 0, 0]);
  const f1 = goes('$1,500 on slice day 3 does not ride along with the last slice', { cash: 1200, land: { 3: 1500 } }, [408, 396, 644.64, 709.1, 542.26, 0]);
  ok('…and the ticket does not call it the last slice', f1.plans[2].warnings.some((w) => /\$644\.64 goes in today, the rest over the next trading days/.test(w)));
  goes('…the same with $900 on hold', { cash: 2100, hold: 900, land: { 3: 1500 } }, [408, 396, 644.64, 709.1, 542.26, 0], 900);
  goes('$1,500 on slice day 2', { cash: 1200, land: { 2: 1500 } }, [408, 779.28, 857.21, 655.51, 0, 0]);
  goes('$1,500 on day 4 with the hold still running', { cash: 2100, hold: 900, land: { 4: 1500 } }, [408, 396, 396, 510, 561, 429], 900);
  goes('a stressed market keeps six slices', { cash: 3000, idle: 20, vix: () => 33, days: 7 }, [510, 498, 498, 497.95, 498.02, 498.03, 0]);
  goes('…and caps new money there too', { cash: 3000, idle: 20, vix: () => 33, land: { 6: 1500 }, days: 9 }, [510, 498, 498, 497.95, 498.02, 561, 617.1, 678.81, 141.12]);
  goes('a sale that pays for buys does not raise the cap', { cash: 1200, sell: { 1: 2000 }, land: { 3: 1500 } }, [408, 396, 644.64, 709.1, 542.26, 0]);
  goes('a CPI pause moves the run by a day and nothing else', { cash: 1200, macro: { events: [{ date: '2027-01-06', kind: 'cpi', title: 'CPI' }] } }, [408, 0, 396, 396, 0, 0]);
  // Made-up amounts in the shape of the real run: small buys, then a big day on Dec 23 under the old rule. New money must not ride on that day.
  const dec = (asOf, cash, trades) => planDeployment({ target: { asOf, driftTriggerPp: 5, names: [{ ticker: 'BUY', weightPct: 60 }] }, positions: [], cash, quotes: { BUY: 100 },
    accountActivity: activityFromDecisions(trades.map(([date, dollars]) => ({ date, trades: [{ sym: 'BUY', side: 'BUY', dollars, priceAt: 100 }] })), { asOf }), opts: { asOf, book: 50000, cashIdleDays: 14 } }).entryPolicy.cashThisPass;
  const past = [['2026-12-17', 55], ['2026-12-18', 27], ['2026-12-23', 1800]];
  near('$1,500 on Dec 24 starts with a third, whatever Dec 23 did', dec('2026-12-24', 1500, past), 510, 0.01);
  near('…then half of the rest', dec('2026-12-28', 990, [...past, ['2026-12-24', 510]]), 495, 0.01);
  near('…then the rest', dec('2026-12-29', 495, [...past, ['2026-12-24', 510], ['2026-12-28', 495]]), 495, 0.01);
  near('$1,500 on Dec 28 starts with a third too', dec('2026-12-28', 1500, past), 510, 0.01);
  const jump = play({ cash: 1200, idle: 5, vix: (day, k) => (k > 0 ? 23 : 15), days: 1 });
  ok('a VIX jump that moves the deadline does not allow a second buy that day', jump.passes[0] === 1 && Math.abs(jump.byDay[0] - 408) < 0.1);
  // ONE CASH BUY PASS A DAY for cash that is 3 or 4 days old too (neither fresh nor overdue).
  const again = (activity) => planDeployment({ target: { asOf: '2027-01-05', names: [{ ticker: 'V', weightPct: 50 }, { ticker: 'W', weightPct: 50 }] }, positions: [], cash: 1000, quotes: { V: 400, W: 100 },
    accountActivity: activity, opts: { asOf: '2027-01-05', book: 4000, cashIdleDays: 3 } });
  ok('cash 3 days old waits once something was bought today', again({ V: { lastBuyDate: '2027-01-05' } }).spent === 0 && again({ V: { lastBuyDate: '2027-01-04' } }).spent === 1000);
  // Any mix of deposits: one buy pass a day, never over the cap, and all of it in by the third buy day after the last lands.
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let bad = null;
  for (let t = 0; t < 150 && !bad; t++) {
    const land = {}, hold = rnd() < 0.5 ? 900 : 0, start = Math.round(300 + rnd() * 5000); let last = 1;
    // Without a hold the clock resets once the cash is in, and the next deposit is a fresh one with its own rule.
    for (let d = 2; d <= 8; d++) if (rnd() < 0.35 && (hold || d - last <= 1)) { land[d] = Math.round(200 + rnd() * 3500); last = d; }
    const r = play({ cash: start + hold, hold, land, days: last + 3 });
    r.byDay.forEach((x, i) => { const cap = r.free[i] <= 250 ? r.free[i] : Math.max(0.34 * r.free[i], 1.1 * Math.max(0, ...r.byDay.slice(0, i))); if (x > cap + 25 || r.passes[i] > 1) bad = { t, day: i + 1, x, cap }; });
    if (Math.abs(r.cash - hold) > 25 || r.byDay.at(-1) > 1) bad ||= { t, left: r.cash, hold, start, land, byDay: r.byDay };
  }
  ok('150 random deposit plans: one buy pass a day, never over the cap, all in by the third buy day', !bad);
  if (bad) console.log('   ', JSON.stringify(bad));
}

// (e) PARKING — a deferred name's dollars go to the VTI waiting ground instead of idling in cash.
const parkArgs = {
  target: { asOf: '2026-08-11', driftTriggerPp: 5, names: [
    { ticker: 'V', weightPct: 50, entry: '364-372', stop: 328 }, { ticker: 'SPY', weightPct: 50, entry: '740-760', stop: 690 }] },
  positions: [], cash: 2000, quotes: { V: 450, SPY: 750, VTI: 300 }, opts: { asOf: '2026-08-11' },
};
const parked = planDeployment(parkArgs);
// UNDATED (2026-09-03) — an above-entry deferral clears on a price move with no known date, and the
// real book showed those clearing in 1-6 days: too short for beta to cover the vehicle's spread.
ok('an UNDATED deferral (above-entry) does NOT park', defReason(parked, 'V') === 'above-entry' && parked.parking.parked === null);
ok('…and the ticket says the money is waiting in cash', parked.warnings.some((w) => /stays in CASH/.test(w)));
// WASH-SALE WAITS IN CASH TOO (owner, 2026-12-11 "Move to cash"): PARK_DATED_REASONS is empty, so the
// one deferral that still parked now stays in cash (the high-yield sweep). Nothing new buys the vehicle.
const parkedDated = planDeployment({ ...parkArgs, washMap: { V: { until: '2026-09-10' } } });
ok('no deferral reason parks any more (PARK_DATED_REASONS is empty)', PARK_DATED_REASONS.size === 0);
ok('a wash-sale deferral does NOT park in VTI', defReason(parkedDated, 'V') === 'wash-sale' && parkedDated.parking.parked === null);
ok('the vehicle is VTI, not the SPY ballast', parkedDated.parking.vehicle === 'VTI');
ok('…no VTI buy is written', !find(parkedDated.buys, 'VTI'));
ok('…the pool stays empty and names nobody', parkedDated.parking.after === 0 && parkedDated.parking.forNames.length === 0);
ok('…and the ticket says the wash-sale money is waiting in cash', parkedDated.warnings.some((w) => /stays in CASH/.test(w) && /\bV\b/.test(w)));
ok('parking off → the money stays in cash', planDeployment({ ...parkArgs, washMap: { V: { until: '2026-09-10' } }, opts: { ...parkArgs.opts, park: false } }).parking.parked === null);
ok('the SPY ballast is untouched by parking', !find(parkedDated.buys, 'VTI') || (find(parkedDated.buys, 'SPY') || {}).parked !== true);

// (f) INVARIANT 1 — the placeholder is absent from the target, so the off-target EXIT rule would
//     liquidate it every pass and the parking rule would rebuild it. That loop must not exist.
const heldPark = planDeployment({ ...parkArgs,
  parked: { vehicle: 'VTI', dollars: 900, forNames: ['V'] },
  positions: [{ symbol: 'VTI', qty: 3, avgCost: 300 }], cash: 0 });
ok('the parked VTI position is NOT exited as off-target',
  !heldPark.exits.some((e) => e.sym === 'VTI' && e.kind === 'exit'));
ok('…nor trimmed as drift', !find(heldPark.trims, 'VTI'));
ok('parking off → VTI IS a normal off-target orphan again', !!find(planDeployment({ ...parkArgs,
  positions: [{ symbol: 'VTI', qty: 3, avgCost: 300 }], cash: 0, opts: { ...parkArgs.opts, park: false } }).exits, 'VTI'));

// (g) RELEASE — V clears, so the parked slice is sold to fund it (taxable, in the sell list).
const relArgs = {
  target: { asOf: '2026-08-11', driftTriggerPp: 5, names: [
    { ticker: 'V', weightPct: 50, entry: '364-372', stop: 328 }, { ticker: 'SPY', weightPct: 50, entry: '740-760', stop: 690 }] },
  positions: [{ symbol: 'VTI', qty: 5, avgCost: 280 }, { symbol: 'SPY', qty: 2, avgCost: 700 }],
  cash: 0, quotes: { V: 368, SPY: 750, VTI: 300 },
  parked: { vehicle: 'VTI', dollars: 1400, forNames: ['V'] }, opts: { asOf: '2026-08-11' },
};
const rel = planDeployment(relArgs);
ok('a cleared name releases the parked slice', rel.parking.released !== null && rel.parking.after < rel.parking.before);
ok('the release is a SELL carrying a realized P&L', (rel.parking.released || {}).kind === 'park-release' && rel.parking.released.pl !== null);
ok('…and it funds the cleared name', !!find(rel.buys, 'V'));
ok('release respects the PDT guard', planDeployment({ ...relArgs,
  accountActivity: { VTI: { lastBuyDate: '2026-08-11' } } }).parking.released === null);
ok('the release never exceeds what was parked', rel.parking.released.dollars <= 1400 + 1e-6);
// (g1) THE EXISTING POOL AFTER 2026-12-11 — nothing new parks, but what is already held keeps working.
//      One name clears and is funded from the pool; the other is still wash-blocked, so the remainder
//      stays in the vehicle (no forced sale, not exited as off-target) and is still named for it.
const legacyArgs = {
  target: { asOf: '2026-12-09', driftTriggerPp: 5, names: [
    { ticker: 'V', weightPct: 25, entry: '364-372', stop: 328 }, { ticker: 'AAPL', weightPct: 25, entry: '300-312', stop: 284 },
    { ticker: 'SPY', weightPct: 50, entry: '740-760', stop: 690 }] },
  positions: [{ symbol: 'VTI', qty: 5, avgCost: 280 }, { symbol: 'SPY', qty: 2, avgCost: 700 }],
  cash: 0, quotes: { V: 368, AAPL: 309, SPY: 750, VTI: 300 },
  washMap: { AAPL: { until: '2027-01-08' } },
  parked: { vehicle: 'VTI', dollars: 1400, forNames: ['V', 'AAPL'] }, opts: { asOf: '2026-12-21' },
};
const legacy = planDeployment(legacyArgs);
ok('legacy pool: the cleared name is funded by a release', legacy.parking.released !== null && !!find(legacy.buys, 'V'));
ok('legacy pool: nothing new is parked for the still-blocked name', legacy.parking.parked === null && !find(legacy.buys, 'VTI'));
ok('legacy pool: the remainder is not force-sold', legacy.parking.after > 0 && legacy.exits.filter((x) => x.sym === 'VTI').length === 1);
ok('legacy pool: it stays named for the name still waiting, not the one that cleared',
  legacy.parking.forNames.includes('AAPL') && !legacy.parking.forNames.includes('V'));
const legacyIdle = planDeployment({ ...legacyArgs, washMap: { AAPL: { until: '2027-01-08' }, V: { until: '2026-12-30' } } });
ok('legacy pool: while every name is still blocked, VTI is neither sold nor added to',
  legacyIdle.parking.released === null && legacyIdle.parking.parked === null && !find(legacyIdle.exits, 'VTI')
  && legacyIdle.parking.after === legacyIdle.parking.before && legacyIdle.parking.forNames.join() === 'V,AAPL');
// (g1b) HELD CAP — the ledger says more dollars than the vehicle position is worth (cost basis vs a
//       fallen price). The pool is what the shares are worth: the release cannot ask for more than exist.
const overLedger = planDeployment({ ...relArgs, positions: [{ symbol: 'VTI', qty: 2, avgCost: 360 }, { symbol: 'SPY', qty: 2, avgCost: 700 }],
  parked: { vehicle: 'VTI', dollars: 1400, forNames: ['V'] } });
ok('held cap: the pool is capped at the held value', overLedger.parking.before === 600);
ok('held cap: the release sells no more than the shares held', overLedger.parking.released !== null
  && overLedger.parking.released.dollars <= 600 + 1e-6 && overLedger.parking.released.shares <= 2 + 1e-6);
ok('held cap: selling every share empties the pool', overLedger.parking.after === 0 && overLedger.parking.forNames.length === 0);
// (g1c) NO STRANDED SLIVER — the last names clear and the shortfall is just under the pool: the release
//       takes every share rather than leaving a sub-floor remainder that could never be released again.
const lastClear = planDeployment({ ...relArgs, positions: [{ symbol: 'VTI', qty: 4.9, avgCost: 280 }, { symbol: 'SPY', qty: 2, avgCost: 700 }],
  parked: { vehicle: 'VTI', dollars: 1470, forNames: ['V'] } });
ok('no sliver: a release that would leave < PARK_MIN sells the whole pool', lastClear.parking.released !== null
  && lastClear.parking.after === 0 && lastClear.parking.released.shares === 4.9);
ok('no sliver: the release is still a normal losses-first ST sale', lastClear.parking.released.kind === 'park-release' && lastClear.parking.released.term === 'short');
ok('held cap: buys never exceed what the release really frees', overLedger.spent <= overLedger.proceeds + overLedger.parking.released.dollars + 1e-6);

// (g2) LOCKED POOL — the vehicle was bought TODAY, so releasing it is a day trade. The parked pool
//      must not count as funding: buys cap at real cash, and nothing pretends the release happened.
const locked = planDeployment({ ...relArgs, positions: [{ symbol: 'VTI', qty: 5, avgCost: 280 }],
  cash: 100, parked: { vehicle: 'VTI', dollars: 1400, forNames: ['V'] },
  accountActivity: { VTI: { lastBuyDate: '2026-08-11' } } });
ok('PDT-locked pool: buys never exceed real cash', locked.spent <= 100 + locked.proceeds + 1e-6);
ok('PDT-locked pool: no phantom release', locked.parking.released === null && locked.parking.after === locked.parking.before);

// (g3) SUB-FLOOR SHORTFALL (2026-08-28) — the pool counts the waiting ground, but a shortfall under
//      PARK_MIN correctly fires no release, so those dollars are never actually freed. The buy must be
//      re-sized to what cash can really pay for, NOT shipped as an unpayable ticket. This is the live
//      2026-08-28 case: $485.99 parked, $0.90 cash, a $26.94 JNJ top-up needing $26.04 of release.
const subFloorArgs = {
  target: { asOf: '2026-08-27', driftTriggerPp: 5, names: [
    { ticker: 'JNJ', weightPct: 66, entry: '256-277', stop: 246 },
    { ticker: 'MA', weightPct: 34, entry: '400-420', stop: 380 }] },
  positions: [{ symbol: 'JNJ', qty: 3, avgCost: 260 }, { symbol: 'VTI', qty: 1.62, avgCost: 300 }],
  cash: 0.9, quotes: { JNJ: 265, MA: 520, VTI: 300 },
  parked: { vehicle: 'VTI', dollars: 485.99, forNames: ['MA'] }, opts: { asOf: '2026-08-27' },
};
const subFloor = planDeployment(subFloorArgs);
ok('sub-floor shortfall: no release fires', subFloor.parking.released === null);
ok('sub-floor shortfall: the waiting ground is untouched', subFloor.parking.after === subFloor.parking.before);
ok('sub-floor shortfall: buys never exceed cash + proceeds',
  subFloor.spent <= +(0.9 + subFloor.proceeds).toFixed(2) + 1e-6);
ok('sub-floor shortfall: the dust-sized leg waits rather than forcing a release', !find(subFloor.buys, 'JNJ'));
ok('sub-floor shortfall: the re-size is explained', subFloor.warnings.some((w) => /re-sized/.test(w)));
ok('sub-floor shortfall: the funding invariant is NOT breached',
  !subFloor.warnings.some((w) => /PLANNER BUG/.test(w)));

// (g4) …and the mirror: a shortfall AT or above the floor still releases exactly as it did before, so
//      the fix narrows nothing. Same book, a bigger gap.
const overFloor = planDeployment({ ...subFloorArgs,
  target: { ...subFloorArgs.target, names: [
    { ticker: 'JNJ', weightPct: 85, entry: '256-277', stop: 246 },
    { ticker: 'MA', weightPct: 15, entry: '400-420', stop: 380 }] } });
ok('at-floor shortfall: the release still fires', overFloor.parking.released !== null);
ok('at-floor shortfall: JNJ is funded', !!find(overFloor.buys, 'JNJ'));
ok('at-floor shortfall: spend is covered by cash + proceeds + release',
  overFloor.spent <= +(0.9 + overFloor.proceeds + overFloor.parking.released.dollars).toFixed(2) + 1e-6);
ok('at-floor shortfall: no re-size was needed', !overFloor.warnings.some((w) => /re-sized/.test(w)));

// (g5) the OTHER way the pool can lie: the parked block itself is under PARK_MIN, so the release branch
//      never even opens — yet those dollars were still counted as deployable.
const tinyPark = planDeployment({ ...subFloorArgs,
  parked: { vehicle: 'VTI', dollars: 50, forNames: ['MA'] } });
ok('sub-floor PARKED BLOCK: no release', tinyPark.parking.released === null);
ok('sub-floor PARKED BLOCK: buys still never exceed cash + proceeds',
  tinyPark.spent <= +(0.9 + tinyPark.proceeds).toFixed(2) + 1e-6);
ok('sub-floor PARKED BLOCK: invariant holds', !tinyPark.warnings.some((w) => /PLANNER BUG/.test(w)));

// (g6) PER-LEG ROUNDING MUST NOT OUTSPEND THE POOL (2026-09-08, caught live).
//      Each leg is rounded to cents on its own, so a pro-rated pass across many names can sum to MORE
//      than the pool it was sized against. Live: ten legs against $1,817.29 of cash summed to
//      $1,817.31 — two cents over — and tripped the funding invariant, which correctly refused to place
//      a ticket the broker would have rejected on its last leg. Sizing against a pool is a promise not
//      to exceed it; this pins that promise for the shape that broke it (many legs, pool < total gap).
const manyNames = ['SPY', 'JNJ', 'NVDA', 'GOOGL', 'KO', 'VTI', 'GLDM', 'MA', 'V', 'BKNG'];
const oddCash = 1817.29; // the exact live figure — awkward cents are the whole point
const roundArgs = {
  target: { asOf: '2026-09-08', driftTriggerPp: 5,
    names: manyNames.map((t) => ({ ticker: t, weightPct: 10, entry: '1-9999', stop: 1 })) },
  positions: [], cash: oddCash,
  quotes: Object.fromEntries(manyNames.map((t, i) => [t, 100 + i * 37.5])), // deliberately un-round prices
  opts: { asOf: '2026-09-08' },
};
const rounded = planDeployment(roundArgs);
const legSum = +(rounded.buys || []).reduce((a, b) => a + b.dollars, 0).toFixed(2);
ok('many-leg pro-rate: the legs never sum above the funding pool', legSum <= oddCash + 1e-9);
ok('…and `spent` agrees with the legs', Math.abs(rounded.spent - legSum) < 1e-9);
ok('…so the funding invariant does NOT trip', !rounded.warnings.some((w) => /PLANNER BUG/.test(w)));
ok('…and it still deploys essentially the whole pool', legSum > oddCash - 25);
// The same must hold when the pool is proceeds-funded rather than cash, since that path re-sizes too.
const roundedSell = planDeployment({ ...roundArgs, cash: 0.37,
  positions: [{ symbol: 'ZZZZ', qty: 10, avgCost: 100 }], quotes: { ...roundArgs.quotes, ZZZZ: 181.7 } });
const sellSum = +(roundedSell.buys || []).reduce((a, b) => a + b.dollars, 0).toFixed(2);
ok('proceeds-funded pro-rate: legs never exceed cash + proceeds',
  sellSum <= +(0.37 + roundedSell.proceeds).toFixed(2) + 1e-9);
ok('…and that plan carries no PLANNER BUG either',
  !roundedSell.warnings.some((w) => /PLANNER BUG/.test(w)));

// (h) entry zones with commas + trailing prose must parse (the live research writes them this way).
const prose = planDeployment({
  target: { asOf: '2026-08-11', names: [{ ticker: 'LLY', weightPct: 100, entry: '$1,130-$1,180 (into the $1,160 50-DMA)', stop: 1075 }] },
  positions: [], cash: 1000, quotes: { LLY: 1216.41 }, opts: { asOf: '2026-08-11' },
});
ok('a "$1,130-$1,180 (prose)" zone parses and defers on premium', defReason(prose, 'LLY') === 'above-entry');

// (i) NO QUOTE — a brand-new target name with no snapshot price defers honestly (not phantom below-stop),
//     and an unquoted park vehicle warns instead of silently disabling the waiting ground.
const noQuote = planDeployment({
  target: { asOf: '2026-08-11', names: [{ ticker: 'SHEL', weightPct: 50, entry: '86-92', stop: 82 }, { ticker: 'SPY', weightPct: 50, entry: '740-780', stop: 690 }] },
  positions: [], cash: 2000, quotes: { SPY: 750 }, opts: { asOf: '2026-08-11' },   // no SHEL, no VTI quote
});
ok('unquoted target name defers as no-quote, not below-stop', defReason(noQuote, 'SHEL') === 'no-quote');
ok('an undated no-quote deferral waits in cash, so no vehicle is needed', noQuote.parking.parked === null);
// Since 2026-12-11 nothing is parkable at all, so an unquoted vehicle is irrelevant to a new deferral:
// no "parking unavailable" warning, and a quoted vehicle changes nothing.
const shelTarget = { asOf: '2026-08-11', names: [{ ticker: 'SHEL', weightPct: 50, entry: '86-92', stop: 82 }, { ticker: 'SPY', weightPct: 50, entry: '740-780', stop: 690 }] };
const shelWash = { SHEL: { until: '2026-09-10' } };
ok('…a wash-sale deferral with no VTI quote raises no parking-unavailable warning', !planDeployment({
  target: shelTarget, positions: [], cash: 2000, quotes: { SPY: 750, SHEL: 88 },   // no VTI quote
  washMap: shelWash, opts: { asOf: '2026-08-11' },
}).warnings.some((w) => /parking unavailable/.test(w)));
ok('…and a quoted VTI still parks nothing', planDeployment({
  target: shelTarget, positions: [], cash: 2000, quotes: { SPY: 750, SHEL: 88, VTI: 300 },
  washMap: shelWash, opts: { asOf: '2026-08-11' },
}).parking.parked === null);

// ═══ Churn governor (2026-08-12) — min-hold, re-entry cooldown, dust floor, phase-out ═══
// The live failure this encodes: 08-10 exited GE/LLY/AMZN/MSFT and bought AAPL/UNH/V; 08-12 the next
// target reversed both legs — a near-total book flip in 48h. These guards make that impossible.

// MIN-HOLD: an off-target exit of a name bought 2 days ago is blocked (the AAPL-bought-08-10 case).
const mh = planDeployment({ ...pdtArgs, accountActivity: { MSFT: { lastBuyDate: '2026-08-09' } } });
ok('an exit of a name bought 2d ago is min-hold blocked',
  !find(mh.exits, 'MSFT') && find(mh.blockedSells, 'MSFT') && find(mh.blockedSells, 'MSFT').blocked === 'min-hold');
ok('…the note names the unlock date', /2026-08-23/.test(find(mh.blockedSells, 'MSFT').note));
// STRUCTURED alongside the prose (2026-08-25): the ticket now persists these and the Plan tab renders
// them, so the unlock date has to be a field — re-parsing it back out of the sentence would be absurd.
ok('…and carries the unlock date + age as fields, not just prose',
  find(mh.blockedSells, 'MSFT').until === '2026-08-23' && find(mh.blockedSells, 'MSFT').heldDays === 2);
ok('a day-trade block carries an unlock date too', find(pdt.blockedSells, 'MSFT').until === '2026-08-12');
ok('…and a churn-guard warning is raised', mh.warnings.some((w) => /min-hold/.test(w)));
ok('…its proceeds are NOT counted as funding', mh.proceeds === 0);

// Risk control outranks churn control: a ≥10% loss may exit regardless of age.
const mhLoss = planDeployment({ ...pdtArgs, positions: [{ symbol: 'MSFT', qty: 2, avgCost: 520 }],
  accountActivity: { MSFT: { lastBuyDate: '2026-08-09' } } });
ok('a deep (≤−10%) loss overrides the min-hold', !!find(mhLoss.exits, 'MSFT'));

// A research verdict that the BUSINESS broke overrides too (finalize-target records it in target.dropped).
const mhBroken = planDeployment({ ...pdtArgs,
  target: { ...pdtArgs.target, dropped: [{ ticker: 'MSFT', reason: 'business-broken' }] },
  accountActivity: { MSFT: { lastBuyDate: '2026-08-09' } } });
ok('a business-broken drop overrides the min-hold', !!find(mhBroken.exits, 'MSFT'));

// A TLH harvest is exempt by kind (it has its own floor; a real loss harvested fast is legitimate).
// GOOGL here is −8.6% — NOT deep enough for the loss override, so only the kind-exemption passes it.
const mhHarvest = planDeployment({
  target: { driftTriggerPp: 5, names: [{ ticker: 'GOOGL', weightPct: 50, entry: '370-382', stop: 332 }, { ticker: 'SPY', weightPct: 50, entry: '740-750', stop: 690 }] },
  positions: [{ symbol: 'GOOGL', qty: 10, avgCost: 420 }], cash: 0, quotes: { GOOGL: 340, SPY: 750 },
  accountActivity: { GOOGL: { lastBuyDate: '2026-08-06' } }, opts: { asOf: '2026-08-11' },
});
ok('a TLH harvest is exempt from the min-hold', !!find(mhHarvest.harvests, 'GOOGL'));

// ── MIN-HOLD IS PER-LOT (2026-09-09) ────────────────────────────────────────────────────────────
// The guard used to lock the whole POSITION because part of it was bought recently: a $200.73 SPY
// top-up on 09-08 froze ~$2,265 of SPY until 09-22, and that trim was the only funding for the new
// target's four buys. Now the in-window LOTS lock and the older shares trade.
// (`mh` above passes {lastBuyDate} with no `buys` — the executor's live overlay and every older caller
//  are shaped that way, so the whole-position block must survive unchanged.)
ok('activity without lot detail keeps the per-name block (absent detail is not evidence)',
  !find(mh.exits, 'MSFT') && find(mh.blockedSells, 'MSFT').blocked === 'min-hold'
  && find(mh.blockedSells, 'MSFT').dollars === 900 && !find(mh.blockedSells, 'MSFT').partial);

// 10 sh held, 1 sh bought yesterday. A 3-sh trim fits inside the 9 free shares → untouched.
const lotPlan = (weightPct, buys, positions) => planDeployment({
  target: { asOf: '2026-09-09', driftTriggerPp: 5, names: [
    { ticker: 'SPY', weightPct, entry: '740-780', stop: 690 },
    { ticker: 'NVDA', weightPct: 100 - weightPct, entry: '200-215', stop: 190 }] },
  positions: positions || [{ symbol: 'SPY', qty: 10, avgCost: 700 }],
  cash: 0, quotes: { SPY: 750, NVDA: 209 },
  accountActivity: { SPY: { lastBuyDate: '2026-09-08', buys } }, opts: { asOf: '2026-09-09' },
});
const lot1 = lotPlan(70, [{ date: '2026-09-08', dollars: 750, shares: 1 }]);
ok('a trim that fits inside the free lots is not blocked at all',
  !!find(lot1.trims, 'SPY') && lot1.blockedSells.length === 0);
near('…and is placed in full', find(lot1.trims, 'SPY').shares, 3, 1e-6);

// A 9.5-sh trim against 1 locked share: 9 sh trim now, 0.5 sh held to the lot's own unlock date.
const lot2 = lotPlan(5, [{ date: '2026-09-08', dollars: 750, shares: 1 }]);
const lot2Trim = find(lot2.trims, 'SPY'), lot2Blk = find(lot2.blockedSells, 'SPY');
ok('an oversized trim is RESIZED to the free shares rather than blocked', !!lot2Trim && lot2Trim.partial === true);
near('…resized to the free share count', lot2Trim.shares, 9, 1e-6);
near('…with dollars recomputed off the same price', lot2Trim.dollars, 9 * 750, 0.01);
near('…and its estimated P&L scaled with it', lot2Trim.pl, 9 * (750 - 700), 0.01);
eqr('…while plPct is a per-share figure and is unchanged', lot2Trim.plPct, 7.14);
ok('…the locked remainder is reported as a min-hold block', !!lot2Blk && lot2Blk.blocked === 'min-hold' && lot2Blk.partial === true);
near('…for exactly the locked shares', lot2Blk.shares, 0.5, 1e-6);
near('…and their dollars', lot2Blk.dollars, 0.5 * 750, 0.01);
eqr('…unlocking at the LOT date + 14d, not the position age', lot2Blk.until, '2026-09-22');
eqr('…dated from that lot', lot2Blk.heldDays, 1);
ok('…the note names both halves', /0\.5 sh bought 2026-09-08/.test(lot2Blk.note) && /9 sh from older lots/.test(lot2Blk.note));
near('…and the freed proceeds fund the buys', lot2.proceeds, 6750, 0.01);

// An off-target EXIT splits the same way and stays an exit.
const exArgs = {
  target: { asOf: '2026-09-09', driftTriggerPp: 5, names: [{ ticker: 'AAPL', weightPct: 100, entry: '304-312', stop: 284 }] },
  cash: 0, quotes: { AAPL: 309, MSFT: 450 }, opts: { asOf: '2026-09-09' },
};
const lot3 = planDeployment({ ...exArgs, positions: [{ symbol: 'MSFT', qty: 2, avgCost: 400 }],
  accountActivity: { MSFT: { lastBuyDate: '2026-09-06', buys: [{ date: '2026-09-06', dollars: 225, shares: 0.5 }] } } });
const lot3Exit = find(lot3.exits, 'MSFT');
ok('a partial exit still exits (kind unchanged) and is flagged partial',
  !!lot3Exit && lot3Exit.kind === 'exit' && lot3Exit.partial === true);
near('…selling only the free shares', lot3Exit.shares, 1.5, 1e-6);
near('…for their dollars', lot3Exit.dollars, 675, 0.01);
near('…with the locked remainder held', find(lot3.blockedSells, 'MSFT').shares, 0.5, 1e-6);
eqr('…to that lot’s unlock date', find(lot3.blockedSells, 'MSFT').until, '2026-09-20');

// DUST: a free slice under MIN_BUY is not worth its own taxable round trip → the whole sell waits.
const lot4 = planDeployment({ ...exArgs, positions: [{ symbol: 'MSFT', qty: 1.02, avgCost: 400 }],
  accountActivity: { MSFT: { lastBuyDate: '2026-09-06', buys: [{ date: '2026-09-06', dollars: 450, shares: 1 }] } } });
ok('a free slice under the $25 order floor is fully blocked, not shipped as dust',
  !lot4.exits.length && find(lot4.blockedSells, 'MSFT').blocked === 'min-hold'
  && /order floor/.test(find(lot4.blockedSells, 'MSFT').note));

// FAIL SAFE: an in-window lot of UNKNOWN size locks the whole position — an unknown lot must never be
// read as a zero-share one, or the guard unlocks exactly the case it cannot measure.
const lot5 = planDeployment({ ...exArgs, positions: [{ symbol: 'MSFT', qty: 2, avgCost: 400 }],
  accountActivity: { MSFT: { lastBuyDate: '2026-09-06', buys: [{ date: '2026-09-06', dollars: 225, shares: null }] } } });
ok('an in-window lot with no share count locks the whole position',
  !lot5.exits.length && /size.* is unknown/i.test(find(lot5.blockedSells, 'MSFT').note));

// PDT is per SECURITY (FINRA), so lot detail changes nothing about a name bought TODAY.
const lot6 = planDeployment({ ...exArgs, positions: [{ symbol: 'MSFT', qty: 2, avgCost: 400 }],
  accountActivity: { MSFT: { lastBuyDate: '2026-09-09', buys: [{ date: '2026-09-09', dollars: 225, shares: 0.5 }] } } });
ok('a name bought TODAY is still fully blocked (PDT is per security, not per lot)',
  !lot6.exits.length && find(lot6.blockedSells, 'MSFT').blocked === 'day-trade');

// REGRESSION — the live 2026-09-09 book, the case that motivated the change. SPY 2.97 sh @ $762.17 is
// 17.2% of a ~$13.2k book against a 4.48% target; one $200.73 lot landed the day before. The trim
// (~2.2 sh) is the only funding the four new buys have.
const liveArgs = {
  target: { asOf: '2026-09-09', driftTriggerPp: 5, names: [
    { ticker: 'SPY',   weightPct: 4.48, entry: '700-790', stop: 640 },
    { ticker: 'NVDA',  weightPct: 31,   entry: '190-220', stop: 175 },
    { ticker: 'GOOGL', weightPct: 27,   entry: '225-250', stop: 205 },
    { ticker: 'JPM',   weightPct: 23,   entry: '330-360', stop: 305 },
    { ticker: 'MA',    weightPct: 8,    entry: '540-580', stop: 500 },
    { ticker: 'ABBV',  weightPct: 6.52, entry: '200-225', stop: 185 }] },
  positions: [
    { symbol: 'SPY', qty: 2.97, avgCost: 700 }, { symbol: 'NVDA', qty: 20, avgCost: 180 },
    { symbol: 'GOOGL', qty: 15, avgCost: 210 }, { symbol: 'JPM', qty: 9, avgCost: 300 }],
  cash: 0, quotes: { SPY: 762.17, NVDA: 209, GOOGL: 240, JPM: 348.8, MA: 560, ABBV: 210 },
  opts: { asOf: '2026-09-09' },
};
const liveLot = { date: '2026-09-08', dollars: 200.73, shares: +(200.73 / 767.13).toFixed(6) };
const live = planDeployment({ ...liveArgs, accountActivity: { SPY: { lastBuyDate: '2026-09-08', buys: [liveLot] } } });
near('live 09-09: the SPY trim is placed, not blocked', find(live.trims, 'SPY').shares, 2.196, 0.02);
ok('…with nothing held back (the 0.26 sh lot is well inside the free 2.71 sh)', live.blockedSells.length === 0);
ok('…the buys are funded by those proceeds', live.buysNeedProceeds === true && live.buys.length > 0);
near('…and turnover is a real ticket, not $0', live.turnover, 1673 + live.spent, 5);
// The same book under the old per-NAME rule (no lot detail): the whole position freezes and the
// rebalance is a no-op for two weeks. This is the contrast the change exists to remove.
const livePerName = planDeployment({ ...liveArgs, accountActivity: { SPY: { lastBuyDate: '2026-09-08' } } });
ok('…whereas the per-name fallback would freeze the whole position and fund nothing',
  !livePerName.trims.length && find(livePerName.blockedSells, 'SPY').blocked === 'min-hold'
  && livePerName.proceeds === 0 && livePerName.spent === 0);

// RE-ENTRY COOLDOWN: a name sold 2 days ago is not rebought (the GE-sold-08-10-rebought-08-12 case).
// Its weight waits in CASH since 2026-09-03 — the owner turned on a high-yield sweep, so PARK_DATED_
// REASONS narrowed to wash-sale alone, and on 2026-12-11 ("Move to cash") to nothing at all.
const reArgs = {
  target: { asOf: '2026-08-12', driftTriggerPp: 5, names: [
    { ticker: 'AAPL', weightPct: 50, entry: '300-312', stop: 284 }, { ticker: 'SPY', weightPct: 50, entry: '740-760', stop: 690 }] },
  positions: [], cash: 2000, quotes: { AAPL: 309, SPY: 750, VTI: 300 }, opts: { asOf: '2026-08-12' },
};
const re = planDeployment({ ...reArgs, accountActivity: { AAPL: { lastSellDate: '2026-08-10' } } });
ok('a name sold 2d ago is not rebought (re-entry cooldown)', !find(re.buys, 'AAPL') && defReason(re, 'AAPL') === 'reentry');
ok('…the deferral carries the unlock date', find(re.deferred, 'AAPL').until === '2026-08-24');
ok('…and the deferred weight now waits in CASH, not VTI', !re.parking.parked && !(re.parking.forNames || []).includes('AAPL'));
// The last park case is gone too (owner, 2026-12-11): a 30-day wash-sale wait sits in cash.
const wsPark = planDeployment({ ...reArgs, washMap: { AAPL: { until: '2026-09-11', account: 'agentic' } } });
ok('a wash-sale deferral waits in CASH, not VTI', defReason(wsPark, 'AAPL') === 'wash-sale'
  && wsPark.parking.parked === null && !find(wsPark.buys, 'VTI') && !wsPark.parking.forNames.includes('AAPL'));
ok('a sell outside the cooldown does not defer',
  !!find(planDeployment({ ...reArgs, accountActivity: { AAPL: { lastSellDate: '2026-07-01' } } }).buys, 'AAPL'));
ok('wash-sale still outranks the re-entry reason', defReason(planDeployment({ ...reArgs,
  washMap: { AAPL: { until: '2026-09-01' } }, accountActivity: { AAPL: { lastSellDate: '2026-08-10' } } }), 'AAPL') === 'wash-sale');

// DUST FLOOR: a sub-$25 gap is not worth an order (the 08-05 ticket placed a $1.80 UNH buy).
const dust = planDeployment({
  target: { asOf: '2026-08-12', names: [{ ticker: 'SPY', weightPct: 100, entry: '740-760', stop: 690 }] },
  positions: [{ symbol: 'SPY', qty: 1.3, avgCost: 700 }], cash: 10, quotes: { SPY: 750 }, opts: { asOf: '2026-08-12' },
});
ok('a sub-$25 gap is not traded (dust floor)', dust.buys.length === 0 && MIN_BUY === 25);
ok('…opts.minBuy can lower the floor', planDeployment({
  target: { asOf: '2026-08-12', names: [{ ticker: 'SPY', weightPct: 100, entry: '740-760', stop: 690 }] },
  positions: [{ symbol: 'SPY', qty: 1.3, avgCost: 700 }], cash: 10, quotes: { SPY: 750 },
  opts: { asOf: '2026-08-12', minBuy: 1 } }).buys.length === 1);

// PHASE-OUT: a name finalize-target retained after the research dropped it is held but never added to —
// and it is NOT a deferral, so its weight must not attract parked dollars.
const po = planDeployment({
  target: { asOf: '2026-08-12', driftTriggerPp: 5, names: [
    { ticker: 'GE', weightPct: 50, entry: '350-372', stop: 336, phaseOut: true },
    { ticker: 'SPY', weightPct: 50, entry: '740-760', stop: 690 }] },
  positions: [], cash: 1000, quotes: { GE: 368, SPY: 750, VTI: 300 }, opts: { asOf: '2026-08-12' },
});
ok('no NEW money into a phase-out name', !find(po.buys, 'GE') && !find(po.deferred, 'GE'));
ok('…its weight does not park', po.parking.parked === null);
near('…while the live names still deploy to target', po.spent, 500, 1);
ok('governor windows: min-hold and re-entry are both 14d', MIN_HOLD_DAYS === 14 && REENTRY_COOLDOWN_DAYS === 14);

// STOP-BROKEN PHASE-OUT EXIT (2026-11-02, owner "A + B"): a phase-out name at/below its stop exits now;
// an ACTIVE name at/below its stop is held (the stop only blocks its buys; triggers re-research instead).
{
  const sbT = { asOf: '2026-10-28', driftTriggerPp: 5, names: [
    { ticker: 'GOOGL', weightPct: 7,  entry: '345-358', stop: 322, phaseOut: true },
    { ticker: 'CAT',   weightPct: 4,  entry: '755-790', stop: 695, phaseOut: true },
    { ticker: 'AAPL',  weightPct: 6,  entry: '320-335', stop: 306, phaseOut: true },
    { ticker: 'NVDA',  weightPct: 40, entry: '200-215', stop: 190 },
    { ticker: 'SPY',   weightPct: 43, entry: '680-700', stop: 640 }] };
  const sbPos = [
    { symbol: 'GOOGL', qty: 1.650189, avgCost: 341.57 },
    { symbol: 'CAT',   qty: 0.440328, avgCost: 726.57 },
    { symbol: 'AAPL',  qty: 1.042121, avgCost: 333.25 },
    { symbol: 'NVDA',  qty: 14, avgCost: 195 },  // loss $140 < TLH floor, so only the stop is in play
    { symbol: 'SPY',   qty: 4.4, avgCost: 690 }];
  const sbQ = { GOOGL: 281.87, CAT: 628, AAPL: 330, NVDA: 185, SPY: 694, VTI: 330 };
  const sb = planDeployment({ target: sbT, positions: sbPos, cash: 50, quotes: sbQ, opts: { asOf: '2026-11-02' } });
  const gx = find(sb.exits, 'GOOGL'), cx = find(sb.exits, 'CAT');
  ok('phase-out GOOGL below its $322 stop exits whole', gx && gx.reason === 'phase-out-below-stop' && Math.abs(gx.shares - 1.650189) < 1e-6);
  ok('phase-out CAT below its $695 stop exits whole', cx && cx.reason === 'phase-out-below-stop');
  near('…sized at the live price', gx.dollars, 465.14, 0.02);
  ok('phase-out AAPL ABOVE its stop is held (no exit)', !find(sb.exits, 'AAPL') && !find(sb.sells, 'AAPL'));
  ok('ACTIVE NVDA below its stop is NOT sold by price alone', !find(sb.sells, 'NVDA'));
  ok('…and gets no new money (below-stop buy guard unchanged)', !find(sb.buys, 'NVDA'));
  ok('stop exits are not also harvested (one sell leg per name)', !find(sb.harvests, 'GOOGL') && !find(sb.harvests, 'CAT'));
  ok('the exited names are not rebought on the same ticket', !find(sb.buys, 'GOOGL') && !find(sb.buys, 'CAT'));
  // Guards still apply: a phase-out name bought TODAY is never sold today (PDT), stop break or not.
  const pdt = planDeployment({ target: sbT, positions: sbPos, cash: 50, quotes: sbQ,
    accountActivity: { CAT: { lastBuyDate: '2026-11-02' } }, opts: { asOf: '2026-11-02' } });
  ok('PDT guard still blocks a same-day stop exit', !find(pdt.exits, 'CAT') && !!find(pdt.exits, 'GOOGL'));
  // Min-hold: a recent buy down less than 10% waits for its unlock; a ≥10% loss overrides (risk first).
  const mhT = { ...sbT, names: [{ ticker: 'XYZ', weightPct: 50, entry: '100-105', stop: 99, phaseOut: true },
    { ticker: 'SPY', weightPct: 50, entry: '680-700', stop: 640 }] };
  const mh = planDeployment({ target: mhT, positions: [{ symbol: 'XYZ', qty: 10, avgCost: 104 }, { symbol: 'SPY', qty: 1.5, avgCost: 690 }],
    cash: 0, quotes: { XYZ: 98, SPY: 694 }, accountActivity: { XYZ: { lastBuyDate: '2026-10-28' } }, opts: { asOf: '2026-11-02' } });
  ok('min-hold still holds a recent buy down <10% (reported in blockedSells)', !find(mh.exits, 'XYZ') && !!find(mh.blockedSells, 'XYZ'));
  // No stop on file ⇒ nothing to break.
  const ns = planDeployment({ target: { ...sbT, names: sbT.names.map((n) => n.ticker === 'GOOGL' ? { ...n, stop: null } : n) },
    positions: sbPos, cash: 50, quotes: sbQ, opts: { asOf: '2026-11-02' } });
  ok('a phase-out name with no stop is held', !find(ns.exits, 'GOOGL'));
}


// ---- BOOK-LEVEL DRAWDOWN BREAKER (v121) -------------------------------------
{
  const dq = { SPY: 747, NVDA: 209, GOOGL: 360, VTI: 380 };
  const dt = { asOf: '2026-07-23', driftTriggerPp: 5, names: [
    { ticker: 'SPY',   weightPct: 40, entry: '740-750', stop: 690 },
    { ticker: 'NVDA',  weightPct: 35, entry: '205-215', stop: 190 },
    { ticker: 'GOOGL', weightPct: 25, entry: '352-368', stop: 320 },
  ]};
  const mk = (level, extra = {}) => planDeployment({
    target: dt, positions: extra.positions || [], cash: extra.cash ?? 3000, quotes: dq,
    parked: extra.parked || null,
    drawdown: level ? { level, dd: level === 'hard' ? -0.14 : -0.09, peakT: '2026-06-01', note: 'test' } : null,
    opts: { asOf: '2026-07-23', ...(extra.opts || {}) },
  });

  const okRun = mk(null);
  ok('no drawdown input ⇒ buys proceed exactly as before', okRun.buys.length > 0);
  ok('…and nothing is deferred for drawdown', !okRun.deferred.some((d) => d.reason === 'drawdown'));
  ok("level 'ok' behaves identically to no input", mk('ok').buys.length === okRun.buys.length);

  const soft = mk('soft');
  ok('soft tier: no new buys at all', soft.buys.length === 0);
  ok('soft tier: every target name is deferred with reason drawdown',
    ['SPY', 'NVDA', 'GOOGL'].every((t) => { const d = find(soft.deferred, t); return d && d.reason === 'drawdown'; }));
  ok('soft tier: the deferral explains itself with the book figure',
    find(soft.deferred, 'SPY').detail.includes('from its peak'));
  ok('soft tier: the summary leads with the breaker', /DRAWDOWN SOFT/.test(soft.summary));

  // THE POINT of keeping deferred money in cash: the park vehicle is 100% equity beta, so routing
  // "the market is falling" dollars into it defeats the purpose. (Owner kept VTI over SGOV, which is
  // exactly why this rule is load-bearing rather than cosmetic.)
  ok('soft tier: deferred cash is NOT parked', !soft.parking || !soft.parking.park);
  ok('soft tier: cash actually stays in cash', soft.cashLeft >= 2900);

  // INVARIANT: suspending parking must NOT make the planner treat an EXISTING waiting ground as an
  // off-target orphan. Flipping the whole parking flag would do exactly that — liquidating the
  // placeholder the moment a drawdown began, the infinite park→liquidate churn the exemption prevents.
  const withPark = mk('soft', {
    positions: [{ symbol: 'VTI', qty: 2, avgCost: 375 }],
    parked: { vehicle: 'VTI', dollars: 760, forNames: ['NVDA'] },
  });
  ok('soft tier: an existing waiting ground is NOT exited as an orphan', !find(withPark.exits, 'VTI'));
  ok('soft tier: …and is not trimmed either', !find(withPark.trims, 'VTI'));

  // The idle-cash deadline must not force money in while the breaker is tripped.
  const idleOk = mk(null, { opts: { cashIdleDays: 30 } });
  const idleSoft = mk('soft', { opts: { cashIdleDays: 30 } });
  ok('the idle-cash deadline forces deployment when the book is healthy', idleOk.buys.length > 0);
  ok('…but is paused by the breaker', idleSoft.buys.length === 0);

  // Sells are never blocked by the breaker — de-risking must always be possible.
  const softExit = planDeployment({
    target: dt, quotes: { ...dq, ORCL: 100 }, cash: 0,
    positions: [{ symbol: 'ORCL', qty: 20, avgCost: 90 }],
    drawdown: { level: 'soft', dd: -0.09, peakT: '2026-06-01' },
    opts: { asOf: '2026-07-23' },
  });
  ok('soft tier: an off-target exit still happens (de-risking is never blocked)', !!find(softExit.exits, 'ORCL'));
}
{
  // HARD TIER — raise defensive cash, losses first, through the existing guards.
  const dq = { AAA: 100, BBB: 100, CCC: 100 };
  const hard = planDeployment({
    target: { asOf: '2026-07-23', driftTriggerPp: 5, names: [
      { ticker: 'AAA', weightPct: 34, entry: '90-110', stop: 50 },
      { ticker: 'BBB', weightPct: 33, entry: '90-110', stop: 50 },
      { ticker: 'CCC', weightPct: 33, entry: '90-110', stop: 50 },
    ]},
    // Losses deliberately SHALLOWER than the TLH floor (max($75, 5% of cost)) so this exercises the
    // drawdown raise itself. A deeper loser is harvested by the existing TLH path first, which already
    // raises cash — worth knowing: the two paths compose rather than double-selling.
    positions: [
      { symbol: 'AAA', qty: 30, avgCost: 90 },    // +11% winner
      { symbol: 'BBB', qty: 30, avgCost: 103 },   // −2.9%  ← least-bad first: sold first
      { symbol: 'CCC', qty: 30, avgCost: 102 },   // −2.0%
    ],
    cash: 0, quotes: dq,
    drawdown: { level: 'hard', dd: -0.14, peakT: '2026-06-01', note: 'test' },
    opts: { asOf: '2026-07-23' },
  });
  ok('hard tier: defensive cash is raised', hard.ddRaises.length > 0);
  ok('hard tier: the most-underwater name is sold first', hard.ddRaises[0].sym === 'BBB');
  ok('hard tier: raises appear in the combined sells list', hard.sells.some((x) => x.kind === 'drawdown-raise'));
  ok('hard tier: raises count toward turnover', hard.turnover > 0);
  ok('hard tier: the tax summary sees the realized loss', hard.taxSummary.realizedLoss < 0);
  ok('hard tier: it does not sell more than the floor needs', hard.ddRaises.reduce((a, x) => a + x.dollars, 0) <= 9000 * 0.20 + 1);
  ok('hard tier: still no new buys', hard.buys.length === 0);
  const raised = hard.ddRaises.reduce((a, x) => a + x.dollars, 0);
  near('hard tier: raises roughly reach the 20% cash floor', raised, 9000 * 0.20, 60);
  ok('hard tier: the summary announces it', /DRAWDOWN HARD/.test(hard.summary));

  // The breaker does NOT override the churn/PDT guards — a name bought today can't be sold today.
  const pdt = planDeployment({
    target: { asOf: '2026-07-23', names: [{ ticker: 'BBB', weightPct: 100, entry: '90-110', stop: 50 }] },
    positions: [{ symbol: 'BBB', qty: 30, avgCost: 103 }],
    cash: 0, quotes: { BBB: 100 },
    accountActivity: { BBB: { lastBuyDate: '2026-07-23' } },
    drawdown: { level: 'hard', dd: -0.14, peakT: '2026-06-01' },
    opts: { asOf: '2026-07-23' },
  });
  ok('hard tier: the PDT day-trade guard still binds', !pdt.ddRaises.some((x) => x.sym === 'BBB'));
  ok('…and the block is reported rather than silently dropped',
    pdt.blockedSells.some((b) => b.sym === 'BBB' && b.blocked === 'day-trade'));
  ok('…with a warning that the floor was not reached',
    pdt.warnings.some((w) => /cash floor/.test(w)));
}

// ---- REGIME-AWARE PACING (v121) ---------------------------------------------
{
  const rq = { SPY: 747, NVDA: 209 };
  const rt = { asOf: '2026-07-23', driftTriggerPp: 5, names: [
    { ticker: 'SPY',  weightPct: 50, entry: '740-750', stop: 690 },
    { ticker: 'NVDA', weightPct: 50, entry: '205-215', stop: 190 },
  ]};
  const mk = (vix, extra = {}) => planDeployment({
    target: extra.target || rt, positions: [], cash: 3000, quotes: rq, vix,
    opts: { asOf: '2026-07-23', ...(extra.opts || {}) },
  });

  eqr('missing VIX ⇒ calm (fails open to current behaviour)', marketRegime(null), 'calm');
  eqr('unparseable VIX ⇒ calm', marketRegime({ v: 'n/a' }), 'calm');
  eqr('VIX 14 ⇒ calm', marketRegime({ v: 14 }), 'calm');
  eqr('VIX 22 ⇒ elevated (boundary)', marketRegime({ v: 22 }), 'elevated');
  eqr('VIX 27 ⇒ elevated', marketRegime({ v: 27 }), 'elevated');
  eqr('VIX 30 ⇒ stressed (boundary)', marketRegime({ v: 30 }), 'stressed');
  eqr('VIX 41 ⇒ stressed', marketRegime({ v: 41 }), 'stressed');
  eqr('a bare number works too', marketRegime(33), 'stressed');

  // The deadline stretches; the tranche shrinks only when stressed.
  near('calm keeps the 5d deadline', mk({ v: 14 }).regime.idleDeadlineDays, 5, 0.01);
  near('elevated stretches it to 7.5d', mk({ v: 25 }).regime.idleDeadlineDays, 7.5, 0.01);
  near('stressed stretches it to 10d', mk({ v: 33 }).regime.idleDeadlineDays, 10, 0.01);
  near('calm keeps the full tranche', mk({ v: 14 }).regime.tranchePct, 34, 0.01);
  near('stressed halves the tranche', mk({ v: 33 }).regime.tranchePct, 17, 0.01);

  // 8 idle days: past the calm deadline (5d), inside the stressed one (10d).
  const calmForced = mk({ v: 14 }, { opts: { cashIdleDays: 8 } });
  const stressForced = mk({ v: 33 }, { opts: { cashIdleDays: 8 } });
  ok('calm: 8 idle days forces the backlog in', calmForced.buys.length > 0);
  ok('stressed: the same 8 days does NOT yet force it', stressForced.regime.idleDeadlineDays > 8);
  // …but a long enough wait still deploys — pacing stretches the deadline, it never removes it.
  const stressEventually = mk({ v: 33 }, { opts: { cashIdleDays: 25 } });
  ok('stressed still deploys once its stretched deadline passes', stressEventually.buys.length > 0);

  // Regime NEVER changes WHICH names are bought in a normal (non-stale) target.
  const calmBuys = mk({ v: 14 }).buys.map((b) => b.sym).sort().join(',');
  const stressBuys = mk({ v: 33 }).buys.map((b) => b.sym).sort().join(',');
  eqr('regime does not change the buy SET on a fresh target', stressBuys, calmBuys);

  // …but a STRESSED tape plus ADVISORY (stale) bands defers: buying unbanded into a stressed tape is
  // the worst of both. A stale target in a CALM tape still buys (the v102 lesson: stale zones must not
  // defer the whole book).
  const staleT = { ...rt, asOf: '2026-06-01' };   // >7d old ⇒ zones advisory
  const staleCalm = mk({ v: 14 }, { target: staleT });
  const staleStress = mk({ v: 33 }, { target: staleT });
  ok('stale zones in a calm tape still deploy', staleCalm.buys.length > 0);
  ok('stale zones in a stressed tape defer', staleStress.buys.length === 0);
  ok('…with reason regime', staleStress.deferred.every((d) => d.reason === 'regime'));
  ok('…explaining both halves', /stressed/.test(find(staleStress.deferred, 'SPY').detail) && /advisory/.test(find(staleStress.deferred, 'SPY').detail));

  // Regime never blocks a sell.
  const sellStress = planDeployment({
    target: staleT, quotes: { ...rq, ORCL: 100 }, cash: 0,
    positions: [{ symbol: 'ORCL', qty: 20, avgCost: 90 }], vix: { v: 40 },
    opts: { asOf: '2026-07-23' },
  });
  ok('a stressed tape never blocks an off-target exit', !!find(sellStress.exits, 'ORCL'));
}

// ── DEPOSIT TRANCHING (Mandate A, 2026-09-08) ──────────────────────────────────────────────────
// Every deposit to date was deployed in full, at market, the day it landed, into names the model
// already wanted more of — the maximum-variance way to add money. Fresh cash now averages in over a
// few days. It is a VARIANCE reduction, not a return improvement, and it must never be able to veto.
{
  const tgt = { asOf: '2026-09-08', driftTriggerPp: 5, names: [
    { ticker: 'SPY', weightPct: 50, entry: '740-760', stop: 690 },
    { ticker: 'V', weightPct: 50, entry: '360-380', stop: 336 },
  ]};
  const dep = (idleDays, cash = 2000) => planDeployment({ target: tgt, positions: [], cash,
    quotes: { SPY: 750, V: 370 }, opts: { asOf: '2026-09-08', cashIdleDays: idleDays } });

  const day0 = dep(0);
  ok('cash that landed today deploys a tranche, not the lump', day0.entryPolicy.depositFresh === true);
  near('…sized at DEPOSIT_TRANCHE_PCT of the balance', day0.entryPolicy.cashThisPass, 1000, 1);
  ok('…and the ticket says so rather than leaving the reader to infer it',
    day0.warnings.some((w) => /fresh cash/i.test(w)));
  ok('…while still actually buying (a delay, never a veto)', day0.buys.length > 0);
  near('…and spends no more than the tranche', day0.spent, 1000, 1);

  ok('day 1 is still rationed', dep(1).entryPolicy.depositFresh === true);
  const day3 = dep(3);
  ok('past DEPOSIT_TRANCHE_DAYS the whole balance is deployable', day3.entryPolicy.depositFresh === false);
  near('…and the rest goes in', day3.entryPolicy.cashThisPass, 2000, 1);

  // A small deposit is NOT split — thirds of a small balance just manufacture sub-MIN_BUY dust.
  const small = dep(0, 400);
  ok('a balance under DEPOSIT_TRANCHE_MIN deploys whole', small.entryPolicy.depositFresh === false);
  near('…at its full size', small.entryPolicy.cashThisPass, 400, 1);

  // The idle-cash deadline still wins: this can delay a buy, never block one indefinitely.
  const overdue = planDeployment({ target: tgt, positions: [], cash: 2000, quotes: { SPY: 750, V: 370 },
    opts: { asOf: '2026-09-08', cashIdleDays: 12 } });
  ok('past the idle deadline the deposit tranche is irrelevant — the deadline forces the rest in',
    overdue.entryPolicy.depositFresh === false && overdue.entryPolicy.idleOverdue === true);

  // ONE TRANCHE PER DAY (verify, 2026-09-08). The executor runs HOURLY and idleDays only advances at
  // midnight, so the first build rationed the REMAINDER by 50% again on every pass of deposit day —
  // $2,000 went in as $1,000/$500/$250/$250 across four consecutive hours, fully deployed in ~3 hours.
  // Simulate the hourly loop: each pass sees the cash the prior pass left and the buys it placed.
  {
    let cash = 2000, acts = {}, spentToday = 0, passes = 0;
    for (let i = 0; i < 4; i++) {
      const p = planDeployment({ target: tgt, positions: [], cash, quotes: { SPY: 750, V: 370 },
        accountActivity: acts, opts: { asOf: '2026-09-08', cashIdleDays: 0 } });
      passes++; spentToday += p.spent; cash = +(cash - p.spent).toFixed(2);
      for (const b of p.buys) acts[b.sym] = { lastBuyDate: '2026-09-08' };
      if (i === 1) {
        ok('the SECOND pass of deposit day places nothing more (one tranche per day)', p.spent === 0 && p.entryPolicy.depositWait === true);
        ok('…and the ticket says why', p.warnings.some((w) => /today's tranche has already been placed/.test(w)));
      }
    }
    near('deposit day deploys the first tranche and only the first tranche', spentToday, 1000, 1);
    // Next trading day: the day-0 buys are yesterday's, so the second tranche goes.
    const day1 = planDeployment({ target: tgt, positions: [], cash, quotes: { SPY: 750, V: 370 },
      accountActivity: acts, opts: { asOf: '2026-09-09', cashIdleDays: 1 } });
    ok('the next trading day deploys the next tranche', day1.spent > 0 && day1.entryPolicy.depositWait === false);
    near('…at half of what remains', day1.spent, 500, 1);
    // A deposit BETWEEN the split floor and twice it: the second half is under the floor, but it still
    // waits for tomorrow — the floor decides whether to split, never whether to wait.
    {
      const p1 = planDeployment({ target: tgt, positions: [], cash: 600, quotes: { SPY: 750, V: 370 },
        accountActivity: {}, opts: { asOf: '2026-09-08', cashIdleDays: 0 } });
      near('a $600 deposit deploys $300 on its first pass', p1.spent, 300, 1);
      const p2 = planDeployment({ target: tgt, positions: [], cash: 300, quotes: { SPY: 750, V: 370 },
        accountActivity: { SPY: { lastBuyDate: '2026-09-08' }, V: { lastBuyDate: '2026-09-08' } }, opts: { asOf: '2026-09-08', cashIdleDays: 0 } });
      ok('…and the sub-floor remainder WAITS for tomorrow rather than going in the next hour', p2.spent === 0 && p2.entryPolicy.depositWait === true);
      const p3 = planDeployment({ target: tgt, positions: [], cash: 300, quotes: { SPY: 750, V: 370 },
        accountActivity: { SPY: { lastBuyDate: '2026-09-08' }, V: { lastBuyDate: '2026-09-08' } }, opts: { asOf: '2026-09-09', cashIdleDays: 1 } });
      near('…then deploys whole the next day (under the split floor)', p3.spent, 300, 1);
    }
    // A buy today that was NOT a deposit tranche (an ordinary rebalance leg) still counts — the point is
    // one entry per day on fresh cash, whatever placed the earlier order.
    const afterRebal = planDeployment({ target: tgt, positions: [], cash: 2000, quotes: { SPY: 750, V: 370 },
      accountActivity: { V: { lastBuyDate: '2026-09-08' } }, opts: { asOf: '2026-09-08', cashIdleDays: 0 } });
    ok('any buy placed today defers the tranche to tomorrow', afterRebal.entryPolicy.depositWait === true && afterRebal.spent === 0);
    // …but a buy on a PRIOR day does not.
    const oldBuy = planDeployment({ target: tgt, positions: [], cash: 2000, quotes: { SPY: 750, V: 370 },
      accountActivity: { V: { lastBuyDate: '2026-09-05' } }, opts: { asOf: '2026-09-08', cashIdleDays: 0 } });
    ok('a buy on an earlier day does not block the current day tranche', oldBuy.entryPolicy.depositWait === false && oldBuy.spent > 0);
  }

  // Sale proceeds are a rebalance already in motion and are NOT rationed.
  const withProceeds = planDeployment({
    target: { asOf: '2026-09-08', driftTriggerPp: 5, names: [{ ticker: 'SPY', weightPct: 100, entry: '740-760', stop: 690 }] },
    positions: [{ symbol: 'ORCL', qty: 10, avgCost: 100 }], cash: 2000,
    quotes: { SPY: 750, ORCL: 120 }, opts: { asOf: '2026-09-08', cashIdleDays: 0 } });
  ok('proceeds from the sells are not held back by the deposit tranche',
    withProceeds.deployable > withProceeds.entryPolicy.cashThisPass);
}

// ---- macro blackout (v182) — book-wide Fed/CPI pause on NEW buys, sells never blocked ----
{
  const MAC = { events: [
    { date: '2026-11-10', kind: 'cpi', title: 'CPI (October 2026)', source: 'https://www.bls.gov/x' },
    { date: '2026-12-09', kind: 'fomc', title: 'FOMC decision (Dec 8–9)', source: 'https://www.federalreserve.gov/x' },
  ] };
  const T2 = { names: [{ ticker: 'NVDA', weightPct: 50, entry: '205-215', stop: 190 }, { ticker: 'JPM', weightPct: 50, entry: '336-345', stop: 310 }] };
  const args = { target: T2, positions: [], cash: 1000, quotes: { NVDA: 209, JPM: 340 }, macro: MAC };
  const eve = planDeployment({ ...args, opts: { asOf: '2026-11-09' } });
  ok('session before CPI: every new buy deferred with reason macro', eve.buys.length === 0 && eve.deferred.length === 2 && eve.deferred.every((d) => d.reason === 'macro'));
  ok('macro deferral names the event and says buys resume', /CPI \(October 2026\)/.test(eve.deferred[0].detail) && /resume next session/.test(eve.deferred[0].detail));
  ok('macro deferral carries the event date as until', eve.deferred[0].until === '2026-11-10');
  const printDay = planDeployment({ ...args, opts: { asOf: '2026-11-10' } });
  ok('CPI release day: buys go ahead', printDay.buys.length === 2 && !printDay.deferred.some((d) => d.reason === 'macro'));
  const fomc = planDeployment({ ...args, opts: { asOf: '2026-12-09' } });
  ok('FOMC decision day: buys deferred', fomc.buys.length === 0 && fomc.deferred.every((d) => d.reason === 'macro'));
  const none = planDeployment({ ...args, macro: null, opts: { asOf: '2026-11-09' } });
  ok('no macro calendar → normal buys (no-op)', none.buys.length === 2);
  // sells are never paused: an over-drift trim still plans on a blackout day
  const trimDay = planDeployment({ target: { driftTriggerPp: 5, names: [{ ticker: 'NVDA', weightPct: 20, entry: '205-215', stop: 190 }, { ticker: 'JPM', weightPct: 80, entry: '336-345', stop: 310 }] },
    positions: [{ symbol: 'NVDA', quantity: 4, average_buy_price: 150 }, { symbol: 'JPM', quantity: 1, average_buy_price: 300 }], cash: 0,
    quotes: { NVDA: 209, JPM: 340 }, macro: MAC, opts: { asOf: '2026-12-09' } });
  ok('macro day does not block a drift trim', !!find(trimDay.trims, 'NVDA'));
  // coverage warning when the calendar is about to run out
  const late = planDeployment({ ...args, opts: { asOf: '2026-12-01' } });
  ok('calendar running out → planner warning', late.warnings.some((w) => /macro calendar runs short/.test(w)));
  ok('macro deferral stays in cash (not a dated park reason)', !(eve.parking && eve.parking.forNames || []).length && !(eve.parking && eve.parking.parked));
}

console.log(`\nagentic-deploy.test: ${pass} passed, ${fail} failed  (blackout=${EARNINGS_BLACKOUT_DAYS}d)`);
process.exit(fail ? 1 : 0);
