import { provenance } from './agentic-model.mjs';
// producer/agentic-deploy.mjs — PURE deployment / rebalance planner for the agentic account (••••3900).
//
// Turns (research target + current holdings + idle cash + live prices) into a READY-TO-CONFIRM ticket,
// enforcing the execution discipline the old flow only described in prose:
//   • EARNINGS BLACKOUT — never put NEW money into a name inside `earningsBlackoutDays` (7) of its report.
//     A pre-print gap of 5-10% overnight can erase the edge; wait for the number, then buy with full info.
//   • POLICY BLACKOUT — the same rule for a SCHEDULED policy decision (tariff ruling, PDUFA date,
//     antitrust judgment) inside `policyBlackoutDays` (7), read from producer/policy.json via policy.mjs.
//     Only high-impact events block, and it no-ops entirely while that calendar is empty (the default).
//   • GAP-THROUGH-ENTRY RE-VERIFY — if a name has fallen BELOW its target stop (setup broken) or below its
//     planned entry zone (thesis in question), do NOT auto-buy the "bargain". Defer it for a fresh look —
//     a stock crashing through the level we planned to buy at is exactly when the thesis needs re-checking
//     (this is the GOOGL-gaps-after-earnings case that prompted the feature).
//   • WASH-SALE — never rebuy a name a TAXABLE account booked a loss on inside the 30-day window (reads
//     data.agentic.recentLosses via washMap — since v105 the ledger spans BOTH taxable accounts, so a
//     loss the owner realized in the self-directed margin book blocks an agentic buy too; the IRS
//     window is per taxpayer, which is exactly how a real Jul-29 NVDA loss got partially disallowed by
//     an Aug-11 agentic rebuy the single-account ledger couldn't see).
//   • CASH-FLOW-FIRST / SETTLEMENT — deploying NEW cash needs no sells; when a trim is required (a name
//     drifted over target), it's sequenced first so its proceeds fund the buys.
//   • NO INTRADAY ROUND TRIPS — never sell a name this account bought TODAY (see PDT note below).
//
// v98 — LIMITED MARGIN (2026-08-11). The owner upgraded ••••3900 from a cash account to **limited
// margin**: proceeds from a closing order are spendable IMMEDIATELY, with no borrowing and no leverage
// (`unleveraged_buying_power == buying_power`). Two consequences, both encoded here:
//   1. THE T+1 LEG IS GONE. The planner used to split buys into `buys` (settled cash, today) and
//      `buysT1` (sale proceeds, next session) purely because a cash account can't spend unsettled
//      proceeds without freeriding. Now sale proceeds fund buys in the SAME session, so there is one
//      allocation pass over (cash + proceeds). This is also strictly better sizing: the old leg-1
//      pro-rated over settled cash alone and topped names up a day later, which could underfill a name
//      overnight. `buysT1` is retained in the RESULT as an always-empty array only so in-flight tickets
//      written under the old model (and the consumer that reads `legs.buysT1`) keep working — new plans
//      never populate it. Sells are still sequenced FIRST: instant settlement means "spendable once the
//      sell FILLS", not "spendable before it fills", so the executor still places sells, confirms the
//      fills, then places buys.
//   2. PDT NOW APPLIES. A limited-margin account is a margin account for FINRA purposes, so the
//      pattern-day-trader rule bites: 4+ day trades in 5 rolling business days with equity under
//      $25,000 gets the account restricted. This book is ~$5k, and the executor runs hourly — exactly
//      the shape that could stumble into it (buy a name at 10am, have the research drop it, sell it at
//      2pm = one day trade). A cash account had no such rule, so nothing guarded against it before.
//      Rather than count day trades and creep toward the limit, `accountActivity` blocks the whole
//      class: a name this account BOUGHT TODAY is not sold today. Zero round trips ⇒ PDT can never
//      accrue, and the only cost is that a same-day reversal waits one session — which the drift band
//      and the 5-day ticket staleness window already tolerate.
//
// v96 — the planner became FULL-BOOK (it used to see only target names, which left off-target
// holdings invisible — 40% of the book once sat in names the research had dropped, with no ticket):
//   • OFF-TARGET EXITS — a held name absent from the target is an explicit SELL-to-exit, sequenced
//     with the other sells. The research dropping a name IS the sell signal; before v96 it was a
//     prose footnote in the card hand-off and the deploy planner never saw it.
//   • TAX-AWARE SALE ORDERING + ESTIMATES — every sell (exit/trim/harvest) carries an estimated
//     realized P&L vs avg cost (all lots in this account are short-term); the combined `sells` list
//     is ordered losses-first (harvest what we're selling anyway), then smallest gain first.
//     `taxSummary` nets the ticket's ST gains against its losses.
//   • OPPORTUNISTIC TLH — a held TARGET name underwater ≥ max(TLH_MIN_LOSS, TLH_MIN_LOSS_PCT% of
//     cost) is harvested (full position — Robinhood MCP can't pick lots), then wash-blocked from
//     this ticket's buys; its target weight sits underweight until the 30-day window clears.
//   • CROSS-ACCOUNT WASH GUARD — IRS wash-sale spans accounts and the margin book trades the same
//     names. Pass `crossActivity` ({SYM:{lastBuyDate}}, from the margin account's recent orders —
//     the executor fetches this live at execution time); a loss-sale on a name the OTHER account
//     bought within 30d gets its harvest skipped (no tax benefit) or its exit flagged washRisk.
//   • AUTO TIER — `autoEligible` = turnover ≤ AUTO_TURNOVER_CAP (owner-approved $10,000): the executor
//     may place an auto-eligible ticket unattended; anything larger goes out as push + one-tap. History:
//     $500 → $1,000 (2026-08-11, drift top-ups kept stalling on a confirm) → $10,000 (2026-08-25, owner:
//     "i dont like that i have to approve everything — make it all auto up to $10k"). On a ~$10k book
//     that means full-book rebalances execute unattended; the confirm tier survives only for tickets
//     bigger than the book is today (a large deposit). The cap only decides WHO presses go — every
//     deferral rule above (earnings/wash/policy/gap/PDT) applies either way.
//
// Buys move each underweight name only toward its (already cluster/vol-capped) target weight, so honoring
// the target inherently respects the risk caps riskweights.mjs enforced when the target was built.
//
// PURE + unit-tested (agentic-deploy.test.mjs). The producer/agent turns `.sells` then `.buys` into
// review_equity_order → confirm → place (auto ≤ cap, owner-confirmed above; see AGENTIC.md).

import { policyBlackout, POLICY_BLACKOUT_DAYS } from './policy.mjs';
import { macroBlackout, macroCoverage, MACRO_MIN_COVER_DAYS } from './macro.mjs';
import { AG_DD_CASH_FLOOR, AG_DD_REL_RESUME } from './drawdown.mjs';

export const EARNINGS_BLACKOUT_DAYS = 7;
export { POLICY_BLACKOUT_DAYS };
export const AUTO_TURNOVER_CAP = 10000; // $/ticket the executor may place unattended (owner-approved tier, 2026-08-25)
// OPPORTUNISTIC-TLH FLOOR — raised 75/5% → 200/10% under Mandate A (2026-09-08). The rule harvests a
// target name underwater past the floor WHOLE, and the wash guard then blocks the rebuy for 30 days. At
// the old floor that was a de-facto −5% hard stop with a forced month out, on a concentrated ~1.0-beta
// book whose names routinely swing ±5% in a fortnight — and a harvest is exempt from min-hold, so
// nothing else slowed it. It had never fired (0 harvests across 11 confirmed decisions) but BKNG sat
// ~$60 of loss short of tripping it on 2026-09-08. The tax saved is not worth the absence: a $75
// harvest is ~$19 at a 25% marginal rate, against 30 days out of a name the research still wants.
export const TLH_MIN_LOSS = 200;      // opportunistic harvest floor, dollars…
export const TLH_MIN_LOSS_PCT = 10;   // …and as % of cost basis — must clear max() of both
export const MIN_EXIT = 5;            // ignore off-target dust below this value
export const WASH_WINDOW_DAYS = 30;   // IRS wash-sale window (either side of a loss sale)

// ── Churn governor (2026-08-12) ─────────────────────────────────────────────────────────────────
// On 2026-08-10 the planner exited GE/LLY/AMZN/MSFT (dropped by the 08-05 target) and bought
// AAPL/UNH/V; on 2026-08-12 the next target re-included the four and dropped the three, and the
// planner executed the full round trip — a near-100% book flip in 48 hours, four positions held
// under two days each, all short-term taxable. Nothing priced the cost of changing our mind: the
// research is memoryless week to week, and this planner executed the full delta immediately. These
// three rules make conviction changes pay a toll before they become trades. They pair with the
// target-level guard in finalize-target.mjs (a dropped-but-held name is RETAINED one cycle unless
// the research says the business is broken — see `target.dropped` below).
//   • MIN-HOLD: the SHARES this account bought within MIN_HOLD_DAYS are not exited/trimmed — PER LOT
//     since 2026-09-09, so an oversized sell is resized to the free (older) shares and only the
//     remainder is held; see minHoldBlock for why the per-NAME version was the wrong unit. UNLESS the
//     research explicitly marked the name business-broken (`target.dropped` reason), the position is
//     down ≤ MIN_HOLD_EXEMPT_LOSS_PCT (risk control outranks churn control), or it's a TLH harvest /
//     park-release (each has its own floor and purpose). Day 0 stays the harder PDT 'day-trade' block,
//     which is per NAME because FINRA counts a day trade per security.
//   • RE-ENTRY COOLDOWN: a name this account sold within REENTRY_COOLDOWN_DAYS is not rebought —
//     the deferred weight waits in cash like any other deferral (nothing parks since 2026-12-11). (The wash-sale
//     ledger already blocks loss-sale rebuys for 30d; this covers GAIN-sells, which is exactly what
//     the 08-10 exits were.) The park vehicle itself is exempt or park/release would jam.
//   • MIN_BUY: no dust orders (the 08-05 ticket placed a $1.80 UNH buy) — below this the gap just
//     waits for the next pass.
// `accountActivity` carries {SYM:{lastBuyDate,lastSellDate,buys:[{date,dollars,shares}]}} — the gate
// derives it from the committed agentic-decisions.json (activityFromDecisions) and the executor
// overlays today's live fills. `buys` is the per-lot detail the min-hold splits on; an entry without
// it (the executor's overlay, older callers) falls back to the per-name block.
export const MIN_HOLD_DAYS = 14;
export const REENTRY_COOLDOWN_DAYS = 14;
export const MIN_HOLD_EXEMPT_LOSS_PCT = -10; // a position down this much may exit regardless (risk first)
export const MIN_BUY = 25;                   // smallest buy order worth placing

// ── Entry-zone discipline (v102) ────────────────────────────────────────────────────────────────
// The zone check used to be a BRIGHT LINE on one side only: defer iff `px < entryLow`, no tolerance,
// nothing above. Three failure modes, all observed live on 2026-08-11:
//   (a) NO TOLERANCE — V at $363.22 against a $364.00 floor is 0.2% under, indistinguishable from
//       noise, and it parked $437. A rounding-error miss is not a broken thesis.
//   (b) NO AGEING — zones are written against the prices of the day the research ran. Six days later
//       the market had drifted and THREE of seven target names were "below entry" at once. That is a
//       stale-zone artifact, not three broken companies; the guard was measuring its own staleness.
//   (c) NO UPPER BOUND — nothing deferred a name trading ABOVE its zone. The 2026-08-11 re-verification
//       set every zone below spot on purpose (5 of 6 names failed adversarial verify on entry price)
//       and the planner would have bought all seven anyway, because "too expensive" had no code path.
// So: a symmetric band with tolerance on both sides, and zones expire.
export const ENTRY_TOLERANCE_PCT = 2.5; // how far UNDER the floor before below-entry defers
export const ENTRY_PREMIUM_PCT = 2.0;   // how far OVER the ceiling before above-entry defers
export const ENTRY_ZONE_STALE_DAYS = 7; // zones older than this go ADVISORY (band checks skipped)
// `below-stop` is deliberately NOT banded and NOT aged — at/below the stop is the real thesis-broken
// signal, and it stays absolute.

// ── Idle-cash deadline (v102) ───────────────────────────────────────────────────────────────────
// Nothing in the system ever forced cash IN. "Wait for a pullback" had no expiry, so a rising market
// could leave a deposit uninvested indefinitely — a loss that never shows up as a loss. Past the
// deadline the entry bands are waived (stop/earnings/wash/policy still bind) and the idle cash is
// deployed a TRANCHE at a time, so it averages in instead of picking a single day.
// ── Regime-aware deployment PACING (v121) ──────────────────────────────────────────────────────
// The idle-cash deadline forced money in after N days regardless of tape: it fired identically at VIX 12
// and VIX 35. Funds pace deployment by regime; so does this now. Deliberately narrow — regime NEVER
// picks names or sizes positions (that is the research workflow's job), it only stretches or shrinks the
// pacing dials. Bands: matches the consumer's azVix labels so the app and the planner say the same thing.
export const REGIME_ELEVATED_VIX = 22;
export const REGIME_STRESSED_VIX = 30;
export const REGIME_STRETCH = { calm: 1, elevated: 1.5, stressed: 2 };      // × the idle-cash deadline
export const REGIME_TRANCHE_SCALE = { calm: 1, elevated: 1, stressed: 0.5 }; // × the forced tranche size
// `vix` = data.vix from the snapshot. Missing/unparseable ⇒ 'calm' ⇒ today's behaviour exactly (fails
// open, the fetchgate posture: one un-paced deployment is cheaper than a planner frozen on a bad parse).
export function marketRegime(vix) {
  const v = vix && typeof vix === 'object' ? parseFloat(vix.v) : parseFloat(vix);
  if (!Number.isFinite(v) || v <= 0) return 'calm';
  if (v >= REGIME_STRESSED_VIX) return 'stressed';
  if (v >= REGIME_ELEVATED_VIX) return 'elevated';
  return 'calm';
}

export const CASH_IDLE_DEPLOY_DAYS = 5;   // idle days before deployment is forced (10 → 5, Mandate A: cash is drag)
export const CASH_IDLE_TRANCHE_PCT = 34;  // the first day's share of idle cash. ONE slice a day, so the backlog is in after 3 trading days
export const CASH_IDLE_SWEEP_FLOOR = 250; // …below this, stop tranching and deploy the remainder
const OLD_RULE_DAY = '2026-12-23';         // ran under the old hourly rule: not a slice, and no guide for the next one

// ── Deposit tranching (Mandate A, 2026-09-08) ───────────────────────────────────────────────────
// Every deposit to date was deployed IN FULL, at market, the day it landed — 8/11 $5,000, 8/25 $1,400,
// 9/8 $1,815 — into names the model already wanted more of, and the model's buys land at the ~85th
// percentile of their observed range. That is the maximum-variance way to add money, and it is exactly
// what produces "every time I add cash it's immediately red": post-8/25 buys marked −2.27% on average
// against pre-8/25's +0.19%. At n=5 events that is not evidence of a systematic defect — it is a reason
// not to concentrate the entry on one arbitrary day.
//
// So a FRESH deposit deploys over DEPOSIT_TRANCHE_DAYS instead of all at once. This is a VARIANCE
// reduction, not a return improvement: the expected cost is a day or two of drift, which is trivial,
// and the expected benefit is not buying a one-day spike with the whole lump.
//
// It reuses `cashIdleDays` (build-data's data.agentic.cashIdleSince — the first date deployable cash
// crossed the floor and stayed there), so it needs NO new fetch, NO new committed state and NO Routine
// prompt change: cash that arrived today reads idleDays 0. Two guards keep it from doing harm:
//   • Below DEPOSIT_TRANCHE_MIN the whole balance deploys at once — splitting a small deposit just
//     manufactures orders under MIN_BUY and the variance it would save is immaterial.
//   • The idle-cash deadline still backstops it, so this can DELAY a buy by a few days and can never
//     veto one. Past CASH_IDLE_DEPLOY_DAYS the tranche cap is irrelevant — the deadline forces the rest.
export const DEPOSIT_TRANCHE_DAYS = 3;    // fresh cash is rationed for this many days after it lands
export const DEPOSIT_TRANCHE_PCT = 50;    // …at most this % of it per pass (≈2 tranches)
export const DEPOSIT_TRANCHE_MIN = 500;   // …and only when the balance is at least this big

// ── Index parking — the "waiting ground" (v102, owner's design) ─────────────────────────────────
// Better answer to cash drag than the deadline above: instead of a deferred name's dollars sitting in
// cash earning nothing while we wait for its entry, park them in a broad index and rotate into the name
// when it finally clears. The deadline stays as a BACKSTOP for when parking isn't available.
//
// VEHICLE CHOICE — VTI (total US market), owner's call, and it is deliberately NOT SPY:
//   • SPY is already the target's ballast. Parking there buries the placeholder inside a position that
//     has its own target weight, so "is this 30% SPY our ballast or someone else's waiting money?" has
//     to be answered by bookkeeping. A separate ticker makes it structural — you can see it.
//   • NOT QQQ: ~half megacap tech, and the deferred names are usually megacap tech, so parking there
//     piles into the very cluster riskweights.mjs caps at 48% — "waiting to buy NVDA" while holding a
//     leveraged proxy for it. VTI is ~3,600 names; it is the diversifier, not a bet.
//   • WASH-SALE: VTI (CRSP US Total Market) and SPY (S&P 500) track different indexes, so they are not
//     substantially identical — harvesting the SPY ballast while the placeholder sits in VTI is clean.
//     A second S&P fund would have entangled the two. (There is no liquid Wilshire 5000 ETF; VTI is the
//     standard total-market proxy. ITOT/SCHB are equivalent substitutes if VTI is ever unavailable.)
//
// TWO INVARIANTS, both load-bearing:
//   1. THE PLACEHOLDER IS NOT AN ORPHAN. The vehicle is (by design) absent from the research target, and
//      the v96 full-book rule says a held name absent from the target is an off-target EXIT. Left alone,
//      the exit rule would liquidate the waiting ground every single pass while the parking rule rebuilt
//      it — an infinite churn loop. `parkVehicle` is therefore exempt from off-target exits. (When the
//      vehicle IS configured to a target name, the drift allowance below covers the same collision.)
//   2. UNPARKING IS TAXABLE. Releasing a slice is a real short-term sale in a taxable account. So we
//      park only past PARK_MIN (never dust), release only what a cleared name actually needs, and the
//      released sale flows through the SAME tax-aware ordering and PDT guard as any other sell.
export const PARK_VEHICLE = 'VTI';
export const PARK_MIN = 100;   // don't park (or release) less than this — the tax/spread isn't worth it
// PARK ONLY WHAT HAS A DATED END (2026-09-03). PARK_MIN gates on SIZE, but the cost that actually bites
// is DURATION: a round trip through the vehicle pays a full spread (VTI quoted 376.69/377.50 on 09-02,
// 0.21%) to rent a few days of equity beta, which is a coin flip. Measured on the real book: the 08-26
// park of $1,028.66 was released 08-27 (+$1.78) and 09-02 (−$1.00) — +$0.78 gross across ~$1,000 of
// turnover, less than the spread it paid, and VTI itself fell 0.22% over that window, so the money would
// have done better sitting in cash. The one park that DID earn its keep was 08-12: NVDA wash-blocked to
// 08-28, a known 16-day wait. The discriminator is therefore whether the deferral has a DATE on it:
//   • dated  — wash-sale / reentry (both carry `until`), earnings and policy (blackouts with a print or
//     decision date). Multi-day to multi-week by construction, so beta has time to mean something.
//   • undated — below/above-entry, below-stop, no-quote, regime, drawdown. These clear when the MARKET
//     moves, which historically took 1-6 days, and can clear on the very next pass.
// Undated deferrals now wait in CASH. Cash is the safe failure mode — it cannot lose to a spread — and
// the idle-cash deadline still backstops it, so this delays a buy at worst and never vetoes one.
//
// NARROWED AGAIN TO WASH-SALE ONLY (owner decision, 2026-09-03): the owner turned on a HIGH-YIELD
// SWEEP for idle cash, which removes the last argument for the waiting ground. Parking only ever paid
// for itself by earning beta that cash could not, and cash now earns a real rate while carrying no
// spread, no short-term taxable round trip, and no wash-sale exposure of its own. What survives is the
// single case the measurement above actually supported: the 30-day WASH-SALE wait, which is long
// enough (16 days on the 08-12 NVDA park) for beta to mean something and is a hard, known date.
// Earnings and policy blackouts are ~7 days, and a re-entry cooldown clears on a date the account
// chose — all short enough that the round trip is a coin flip against a now-yielding alternative.
//
// EMPTIED — NOTHING NEW PARKS (owner decision, 2026-12-11, "Move to cash"): money waiting out a wash-sale
// window now sits in CASH (the high-yield sweep) like every other deferral. The Dec 9-11 parks rented
// equity beta through a falling tape (VTI lots bought at $357-$363 marked ~$348 two days later) while
// the sweep would have paid a rate with no spread and no taxable round trip. What is ALREADY in the
// vehicle is untouched by this constant: releases (section 2b) and the off-target-exit exemption key off
// `parkingOn`/`parkedNow`, so the held shares keep funding their names as those clear — no forced sale.
// To bring parking back, add a reason here; the park branch below is otherwise unreachable.
export const PARK_DATED_REASONS = new Set();

// OWNER WASH-SALE WAIVERS (Jack, 2026-11-10: "remove any nvda wash sale restrictions for agentic").
// A name listed here is never deferred by the wash-sale LEDGER — the buy goes ahead inside the 30-day
// window and the disallowed loss moves into the replacement shares' cost basis (deferred, not lost).
// Applied where the ledger becomes a washMap (the exec gate, the card's agenticWashMap mirror), NOT
// inside planDeployment — the planner stays a pure function of the map it is handed, and a same-ticket
// TLH harvest still blocks its own rebuy (harvesting a name and rebuying it at once is pointless).
// Keep AG_WASH_WAIVED in index.html in step.
export const WASH_WAIVED = ['NVDA'];
export function applyWashWaiver(washMap, waived = WASH_WAIVED) {
  const out = {}, skip = new Set((waived || []).map((s) => String(s).toUpperCase()));
  for (const [sym, v] of Object.entries(washMap || {})) if (!skip.has(String(sym).toUpperCase())) out[sym] = v;
  return out;
}

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const money = (n) => '$' + (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
// entry zones are "745-755" | "745–755" | "745" | "$1,130-$1,180 (some prose)" → numeric bounds.
// Commas are stripped first so "$1,130" reads as 1130, not 1; only the leading numeric pair counts,
// so trailing prose ("toward the $345 50-DMA") can't be mistaken for a bound.
function entryBounds(entry) {
  if (entry == null) return { lo: null, hi: null };
  const m = String(entry).replace(/,/g, '').match(/\d+(\.\d+)?/g);
  if (!m || !m.length) return { lo: null, hi: null };
  const lo = num(m[0]);
  const hi = m.length > 1 ? num(m[1]) : lo;
  if (lo == null) return { lo: null, hi: null };
  return (hi != null && hi >= lo) ? { lo, hi } : { lo, hi: lo };
}
function entryLow(entry) { return entryBounds(entry).lo; }

export function planDeployment(input = {}) {
  const plan = planOnce(input), { idleOverdue, idleDays, heldCash, freeCash } = plan.entryPolicy;
  // Cash that is only on hold for a dated name is promised, not idle. Counting it as idle would keep the deadline
  // "passed" for weeks, and with it the entry bands waived for every other buy.
  if (!(idleOverdue && heldCash > 0 && freeCash < Math.max(1, (input.opts || {}).minBuy ?? MIN_BUY))) return plan;
  const held = planOnce({ ...input, opts: { ...(input.opts || {}), cashIdleDays: null } });
  held.entryPolicy.idleDays = idleDays;
  return held;
}

function planOnce(input = {}) {
  const {
    target = {}, positions = [], cash = 0, quotes = {},
    earnings = {}, washMap = {}, policy = null, macro = null, crossActivity = {}, accountActivity = {},
    parked = null, drawdown = null, vix = null, opts = {},
  } = input;
  // Regime pacing (v121). Never touches WHICH names are bought — only how fast idle cash is forced in.
  const regime = opts.regime || marketRegime(vix);
  const regimeStretch = REGIME_STRETCH[regime] ?? 1;
  // BOOK-LEVEL DRAWDOWN BREAKER (v121). `drawdown` = bookDrawdown(data.agentic.equityHistory) from
  // drawdown.mjs, supplied by the exec gate. Absent/insufficient ⇒ 'ok' ⇒ today's behaviour exactly.
  const ddLevel = (drawdown && drawdown.level) || 'ok';
  const ddSoft = ddLevel === 'soft' || ddLevel === 'hard';
  const ddHard = ddLevel === 'hard';
  const ddPct = drawdown && drawdown.dd != null ? (drawdown.dd * 100).toFixed(1) + '%' : null;
  // `parked` = {vehicle, dollars, forNames:[]} carried in the snapshot (data.agentic.parked). Dollars
  // already sitting in the vehicle ON BEHALF of deferred names — excluded from drift, released on clear.
  const parkVehicle = String(opts.parkVehicle || (parked && parked.vehicle) || PARK_VEHICLE).toUpperCase();
  const parkingOn = opts.park !== false;
  // SUSPEND NEW PARKS while the breaker is tripped — but ONLY new parks. `parkingOn` itself must stay
  // true, because it also gates the off-target-exit exemption for the vehicle: flipping it would make
  // the planner liquidate the existing waiting ground as an "orphan" the moment a drawdown started,
  // which is the infinite park→liquidate churn the exemption exists to prevent. Releases stay allowed
  // (moving money OUT of the placeholder is de-risking). The park vehicle is 100% equity beta, so
  // routing "the market is falling" money into it is precisely backwards — deferred cash stays CASH.
  const parkNewOn = parkingOn && !ddSoft;
  const parkMin = opts.parkMin ?? PARK_MIN;
  const parkedLedger = Math.max(0, num(parked && parked.dollars) || 0);
  const blackout = opts.earningsBlackoutDays ?? EARNINGS_BLACKOUT_DAYS;
  const polBlackout = opts.policyBlackoutDays ?? POLICY_BLACKOUT_DAYS;
  const gapReverify = opts.gapReverify !== false;
  const tolPct = opts.entryTolerancePct ?? ENTRY_TOLERANCE_PCT;
  const premPct = opts.entryPremiumPct ?? ENTRY_PREMIUM_PCT;
  // Zones go advisory once the target they came from is stale. `target.asOf` is the research date.
  const zoneAgeDays = daysSince(target.asOf, opts.asOf);
  const zonesStale = zoneAgeDays != null && zoneAgeDays > (opts.entryZoneStaleDays ?? ENTRY_ZONE_STALE_DAYS);
  // Idle-cash deadline. `cashIdleDays` comes from data.agentic.cashIdleSince (build-data tracks the
  // first date deployable cash crossed the floor and stayed there); absent → no deadline, old behavior.
  const idleDays = num(opts.cashIdleDays);
  // The deadline's clock keeps running, but it cannot FORCE cash in while the breaker is tripped —
  // "deploy the backlog because 10 days passed" and "the book is in a drawdown" resolve in favour of
  // the drawdown. It resumes forcing the moment the breaker clears, with the elapsed days intact.
  const idleDeadline = +(((opts.cashIdleDeployDays ?? CASH_IDLE_DEPLOY_DAYS) * regimeStretch).toFixed(2));
  const idleOverdue = idleDays != null && idleDays >= idleDeadline && !ddSoft;
  // Past the deadline the BANDS are waived — but never the hard guards (stop/earnings/wash/policy).
  //
  // STALENESS IS ASYMMETRIC (2026-09-08). v102 made a stale target waive BOTH sides of the band, for a
  // real reason: on 2026-08-11 three of seven names read "below entry" at once purely because the zones
  // were six days old, and deferring the whole book on the guard's own staleness is the failure that
  // rule exists to prevent. But waiving BOTH sides also switched off the "too expensive" check, and on
  // 2026-09-02 that let MA fill at $588.82 against its own $584.33 tolerance ceiling and V at $378.30
  // against $372.50 — on a 9-day-stale target, with V one trading day from clearing its band cleanly
  // ($372.67 close on 09-01). Both traded lower a week later.
  //
  // The two directions are not symmetric, because a stale zone tells you which way price MOVED:
  //   • zone now ABOVE spot ⇒ price FELL. Buying a pullback on an ageing thesis is a fair risk, and
  //     deferring it is the v102 whole-book-stall bug. So `below-entry` is still waived when stale.
  //   • zone now BELOW spot ⇒ price RAN. Paying up on an ageing thesis is the 09-02 case, and there is
  //     no deadline pressure to justify it — the idle-cash clock, not the band, is what stops us
  //     waiting forever. So `above-entry` SURVIVES staleness.
  // The idle-cash deadline still waives both, so this can delay a buy and can never veto one.
  const belowBandActive = gapReverify && !zonesStale && !idleOverdue;
  const aboveBandActive = gapReverify && !idleOverdue;
  const names = (target.names || []).filter((n) => n && n.ticker).map((n) => ({ ...n, ticker: String(n.ticker).toUpperCase() }));
  const driftPp = num(target.driftTriggerPp) ?? 5;

  const pxOf = (sym) => {
    const q = quotes[sym];
    if (q == null) return null;
    if (typeof q === 'number') return q;
    return num(q.last_trade_price ?? q.px ?? q.price ?? q.last_extended_hours_trade_price ?? q.adjusted_previous_close);
  };
  const held = {};
  for (const p of positions) {
    const s = String(p.symbol || p.ticker || '').toUpperCase(); if (!s) continue;
    const qty = num(p.qty ?? p.quantity) || 0;
    const px = pxOf(s) ?? num(p.px) ?? num(p.avgCost) ?? 0;
    held[s] = { qty, px, value: qty * px, avgCost: num(p.avgCost ?? p.average_buy_price) };
  }
  // HELD CAP (2026-12-11). The ledger is a DOLLAR record (cost basis at park time) but only SHARES can be
  // sold, and the two drift: releases are booked at proceeds, the vehicle's price moves, and a pre-ledger
  // stake can sit beside the parked lots. Reconciled against the broker on 2026-12-11 the ledger read
  // $940.85 against 3.344387 VTI worth $1,164.82 (lot cost $1,217.04). So the releasable pool is the
  // ledger capped at what the vehicle position is actually worth right now: a release can never ask for
  // more shares than exist, and once the last share is sold the pool reads zero whatever cost basis the
  // ledger still carries.
  const parkHeldValue = held[parkVehicle] ? +(held[parkVehicle].value || 0).toFixed(2) : 0;
  const parkedNow = Math.min(parkedLedger, parkHeldValue);
  const investedVal = Object.values(held).reduce((s, h) => s + h.value, 0);
  const book = opts.book != null ? opts.book : +(investedVal + (num(cash) || 0)).toFixed(2);

  const buys = [], trims = [], deferred = [], warnings = [], blockedSells = [];
  // MACRO BLACKOUT (v182). Book-wide: FOMC decision day / the session before a CPI print holds NEW buys
  // for one session (macro.mjs). `macro` = producer/macro.json, loaded by the exec gate; absent ⇒ no-op.
  const macroEvent = macro ? macroBlackout(macro, { asOf: opts.asOf }) : null;
  if (macro && opts.asOf) {
    const cov = macroCoverage(macro, { asOf: opts.asOf });
    if (cov.short) warnings.push(`macro calendar runs short (FOMC ${cov.fomc == null ? 'none' : cov.fomc + 'd'}, CPI ${cov.cpi == null ? 'none' : cov.cpi + 'd'} ahead, need ≥${MACRO_MIN_COVER_DAYS}d) — add dates to producer/macro.json or the Fed/CPI blackout goes inert`);
  }
  // PDT guard (v98, limited margin): a name BOUGHT TODAY in this account can't be sold today without
  // booking a day trade. `accountActivity` = {SYM:{lastBuyDate,lastSellDate}} from ••••3900's own
  // recent fills (committed decisions ledger + the executor's live overlay).
  const boughtToday = (sym) => {
    const a = accountActivity && accountActivity[sym];
    return !!(a && a.lastBuyDate && opts.asOf && String(a.lastBuyDate).slice(0, 10) === opts.asOf);
  };
  const dayTradeBlock = (row) => {
    if (opts.dayTradeGuard === false || !boughtToday(row.sym)) return false;
    // `until` is STRUCTURED alongside the prose note so the consumer can render a date rather than
    // re-parse the sentence. The PDT block clears on the next session — calendar-wise that is simply
    // "not today", so the next day is the honest answer here (a weekend just slides it to the open).
    blockedSells.push({ ...row, blocked: 'day-trade', until: addDays(opts.asOf, 1),
      note: `bought earlier today — selling now would be a day trade (PDT: this account is under $25k), deferred to the next session` });
    return true;
  };
  // Churn governor (2026-08-12): min-hold on sells, re-entry cooldown on buys, dust floor on orders.
  const minHoldDays = opts.minHoldDays ?? MIN_HOLD_DAYS;
  const reentryDays = opts.reentryCooldownDays ?? REENTRY_COOLDOWN_DAYS;
  const minBuy = Math.max(1, opts.minBuy ?? MIN_BUY);
  // finalize-target records why a prior name left the target; 'business-broken' (an explicit adverse
  // verdict) is the one drop reason that overrides the min-hold — a broken thesis exits regardless of age.
  const brokenDrops = new Set((target.dropped || [])
    .filter((d) => d && d.reason === 'business-broken' && d.ticker)
    .map((d) => String(d.ticker).toUpperCase()));
  const daysSinceActivity = (sym, key) => {
    const a = accountActivity && accountActivity[sym];
    return (a && a[key]) ? daysSince(String(a[key]).slice(0, 10), opts.asOf) : null;
  };
  // MIN-HOLD IS PER-LOT (2026-09-09), not per-name — the guard used to lock a whole POSITION because
  // some of it was bought recently. That is the wrong unit. Live: SPY took a $200.73 top-up on 09-08
  // (one leg of a deposit tranche), which froze the entire ~$2,265 SPY position until 09-22 — and since
  // the new target's SPY trim (17% → 4.5%, ~$1,675) was the only funding for its four new buys, the
  // executor idled for a fortnight over a $200 lot. The churn this guard exists to stop is flipping a
  // JUST-OPENED position, not trading shares held for months that happen to share a ticker with a recent
  // top-up. So the in-window LOTS are locked, everything older trades, and an oversized sell is RESIZED
  // to the free shares with the locked remainder reported in blockedSells under its own unlock date.
  // Four things are load-bearing:
  //   • NO LOT DETAIL ⇒ the pre-2026-09-09 per-NAME block, unchanged. The executor's live overlay
  //     writes only {lastBuyDate} for today's fills, and older callers pass only that; absent detail is
  //     not evidence that the position is free.
  //   • AN IN-WINDOW LOT OF UNKNOWN SIZE ⇒ the whole position locks. An unknown lot must never be read
  //     as a zero-share one — that would unlock exactly the case we cannot measure.
  //   • THE FREE SLICE INHERITS THE DUST FLOOR (`minBuy`): a sale too small to be worth placing is not
  //     worth its taxable ST round trip either, the same judgement MIN_BUY and PARK_MIN already make.
  //   • PDT STAYS PER NAME. `dayTradeBlock` runs first (see sellBlocked) and is untouched: FINRA counts
  //     a day trade per SECURITY, so lots are irrelevant to it and a name bought TODAY is fully blocked.
  //     Day 0 is therefore its business and is excluded from the lock computed here.
  const LOT_EPS = 1e-6;
  const shTxt = (n) => String(+(+n).toFixed(4));
  const minHoldBlock = (row) => {
    if (!(minHoldDays > 0) || row.kind === 'harvest' || row.kind === 'park-release') return false;
    if (brokenDrops.has(row.sym)) return false;                       // research says the thesis broke
    const exemptLoss = opts.minHoldExemptLossPct ?? MIN_HOLD_EXEMPT_LOSS_PCT;
    if (row.plPct != null && row.plPct <= exemptLoss) return false;   // deep loss: risk control wins
    const act = (accountActivity && accountActivity[row.sym]) || null;
    const d = daysSinceActivity(row.sym, 'lastBuyDate');
    if (d == null || d < 0 || d >= minHoldDays) return false;         // day 0 already caught by PDT block
    const blockWhole = (until, days, why) => {
      blockedSells.push({ ...row, blocked: 'min-hold', until, heldDays: days, note: why });
      return true;
    };
    const churnNote = (until, days) => `bought ${days}d ago (min-hold ${minHoldDays}d) — churn guard: a just-opened position isn't flipped by the next target refresh; unlocks ${until} (a business-broken drop or a ≤${exemptLoss}% loss would override)`;
    const nameUnlock = addDays(String(act.lastBuyDate).slice(0, 10), minHoldDays);
    const lots = Array.isArray(act.buys)
      ? act.buys.filter((l) => { const age = daysSince(String(l.date || '').slice(0, 10), opts.asOf); return age != null && age > 0 && age < minHoldDays; })
      : null;
    // No usable lot detail for the buy `lastBuyDate` is pointing at — legacy per-name behaviour.
    if (!lots || !lots.length) return blockWhole(nameUnlock, d, churnNote(nameUnlock, d));
    const latest = lots.reduce((a, l) => (String(l.date) > String(a.date) ? l : a), lots[0]);
    const lotDate = String(latest.date).slice(0, 10);
    const unlocks = addDays(lotDate, minHoldDays);
    const heldDays = daysSince(lotDate, opts.asOf);
    if (lots.some((l) => !(Number.isFinite(l.shares) && l.shares >= 0)))
      return blockWhole(unlocks, heldDays, `bought ${heldDays}d ago (min-hold ${minHoldDays}d) and that lot's SIZE is unknown (the recorded leg carries no price) — locking the whole position rather than guessing how much of it is free; unlocks ${unlocks}`);
    const lockedShares = +lots.reduce((s, l) => s + l.shares, 0).toFixed(6);
    const heldQty = num((held[row.sym] || {}).qty) || 0;
    const freeShares = +Math.max(0, heldQty - lockedShares).toFixed(6);
    const price = num(row.price) ?? num((held[row.sym] || {}).px);
    const want = num(row.shares);
    // Without a share count and a price the split cannot be sized — fail safe to the whole-name block.
    if (want == null || !(price > 0)) return blockWhole(unlocks, heldDays, churnNote(unlocks, heldDays));
    if (freeShares <= LOT_EPS)
      return blockWhole(unlocks, heldDays, `all ${shTxt(heldQty)} sh held were bought inside the ${minHoldDays}d min-hold (${shTxt(lockedShares)} sh, latest ${lotDate}) — no older lot is free to sell yet; unlocks ${unlocks}`);
    if (want <= freeShares + LOT_EPS) return false;                   // fits entirely inside the free lots
    const freeDollars = +(freeShares * price).toFixed(2);
    if (freeDollars < minBuy)
      return blockWhole(unlocks, heldDays, `only ${shTxt(freeShares)} sh (${money(freeDollars)}) sit outside the ${minHoldDays}d min-hold — under the ${money(minBuy)} order floor, so the whole ${row.kind || 'sell'} waits rather than placing a dust sale; the ${shTxt(lockedShares)} sh bought ${lotDate} unlock ${unlocks}`);
    // SPLIT — the free lots trade now (the row is resized in place), the locked remainder is reported.
    const lockedPart = +(want - freeShares).toFixed(6);
    const lockedDollars = +(lockedPart * price).toFixed(2);
    const plPerShare = (row.pl != null && want > 0) ? row.pl / want : null;
    const verb = row.kind === 'exit' ? 'exit' : row.kind === 'trim' ? 'trim' : 'sell';
    blockedSells.push({ ...row, blocked: 'min-hold', until: unlocks, heldDays, partial: true,
      shares: lockedPart, dollars: lockedDollars,
      pl: plPerShare == null ? null : +(plPerShare * lockedPart).toFixed(2),
      note: `${shTxt(lockedPart)} sh bought ${lotDate} are inside the ${minHoldDays}d min-hold (unlocks ${unlocks}); the ${shTxt(freeShares)} sh from older lots ${verb} now` });
    row.shares = freeShares;
    row.dollars = freeDollars;
    if (plPerShare != null) row.pl = +(plPerShare * freeShares).toFixed(2);
    row.partial = true;
    row.lockedShares = lockedPart;
    row.note = `${row.note} · PARTIAL: ${shTxt(lockedPart)} sh bought ${lotDate} are inside the ${minHoldDays}d min-hold (unlock ${unlocks}) — only the ${shTxt(freeShares)} sh from older lots ${verb} now`;
    return false;                                                     // the RESIZED row proceeds
  };
  const sellBlocked = (row) => dayTradeBlock(row) || minHoldBlock(row);
  const currentWeights = {}, targetWeights = {};

  // 1. classify each target name: underweight → buy candidate; over-drift → trim; then apply guardrails.
  const candidates = [];
  for (const n of names) {
    const sym = n.ticker;
    const tw = num(n.weightPct) || 0;
    targetWeights[sym] = tw;
    const h = held[sym] || { qty: 0, px: pxOf(sym) || 0, value: 0 };
    const cw = book > 0 ? +(100 * h.value / book).toFixed(2) : 0;
    currentWeights[sym] = cw;
    const targetDollars = book * tw / 100;
    // INVARIANT 1: the parked slice rides inside the vehicle's position but is NOT the vehicle's target
    // weight — it's other names' money waiting. Add it as an allowance so the vehicle doesn't read as
    // overweight and get trimmed by the very next pass (parking rule vs drift rule, churning forever).
    const parkAllowance = (sym === parkVehicle) ? parkedNow : 0;
    const gap = +(targetDollars + parkAllowance - h.value).toFixed(2); // >0 underweight (buy), <0 overweight
    const px = pxOf(sym) ?? h.px;
    const stop = num(n.stop);
    const { lo: eLow, hi: eHigh } = entryBounds(n.entry);
    const ern = earnings[sym];
    const daysAway = ern ? (num(ern.daysAway) ?? daysUntil(ern.date, opts.asOf)) : null;
    // Scheduled policy decision inside the blackout window — same logic as earnings: a dated binary
    // event we KNOW is coming is a reason to wait for the outcome, not to deploy into it. No-ops
    // entirely when policy.json is empty (the shipped default).
    const polEvent = policy ? policyBlackout(sym, policy, { asOf: opts.asOf, sector: n.sector, blackoutDays: polBlackout }) : null;

    if (gap > 0.5) {
      // A phase-out name (retained by finalize-target's churn guard after the research dropped it) is a
      // lame duck: HOLD what we have, but never put NEW money into a name on its way out. Not a
      // deferral — its weight shouldn't attract parked dollars either.
      if (n.phaseOut) continue;
      // guardrails (order = most-blocking first)
      // BOOK-LEVEL DRAWDOWN outranks every name-level guard: it is a statement about the whole book, so
      // no per-name verdict can argue past it. Deferred dollars stay in CASH (see parkNewOn above).
      if (ddSoft) {
        deferred.push({ sym, reason: 'drawdown', dollars: gap,
          detail: `${drawdown && drawdown.basis === 'relative'
            ? `book is ${((drawdown.relDd || 0) * 100).toFixed(1)}pp BEHIND the benchmark since its peak (${drawdown.peakT || 'n/a'}) — an idiosyncratic decline, not a market-wide one`
            : `book is ${ddPct} from its peak (${drawdown && drawdown.peakT || 'n/a'}), breaching the absolute backstop`} — new deployment paused until it recovers above ${(AG_DD_REL_RESUME * 100).toFixed(0)}pp relative; deferred cash is NOT parked (the placeholder is equity beta)` });
        continue;
      }
      // STRESSED TAPE + ADVISORY BANDS. Zones go advisory once the target is stale (>7d), which means
      // the entry discipline is switched off exactly when price is moving fastest. In a calm tape that
      // is an acceptable trade (stale zones would otherwise defer the whole book — the v102 lesson); in
      // a stressed one, buying with no band at all is the worst version of both. Wait for fresh zones.
      if (regime === 'stressed' && zonesStale && gapReverify) {
        deferred.push({ sym, reason: 'regime', dollars: gap,
          detail: `VIX ${vix && vix.v ? vix.v : '≥' + REGIME_STRESSED_VIX} (stressed) and this target's entry zones are ${zoneAgeDays}d old, so the band check is advisory — waiting for a fresh target rather than buying unbanded into a stressed tape` });
        continue;
      }
      if (washMap[sym]) {
        const where = washMap[sym].account === 'main' ? 'in the self-directed account (cross-account wash)' : 'in this account';
        deferred.push({ sym, reason: 'wash-sale', detail: `loss booked recently ${where}; rebuy blocked to ${washMap[sym].until || '?'}`, until: washMap[sym].until, dollars: gap });
        continue;
      }
      // RE-ENTRY COOLDOWN (churn governor): we sold this name within the window — buying it back now
      // is the 48-hour flip this guard exists to stop. The weight parks in the waiting ground like any
      // other deferral. The park vehicle is exempt (releases stamp a lastSellDate on it, and blocking
      // its re-park would jam the parking mechanism against itself).
      const soldAgo = daysSinceActivity(sym, 'lastSellDate');
      if (reentryDays > 0 && sym !== parkVehicle && soldAgo != null && soldAgo >= 0 && soldAgo < reentryDays) {
        const until = addDays(accountActivity[sym].lastSellDate, reentryDays);
        deferred.push({ sym, reason: 'reentry', until, dollars: gap,
          detail: `sold ${soldAgo}d ago — re-entry cooldown ${reentryDays}d (churn guard): a name we just exited isn't rebought on the next refresh; weight waits (parked) until ${until || 'the window clears'}` });
        continue;
      }
      if (daysAway != null && daysAway >= 0 && daysAway <= blackout) {
        deferred.push({ sym, reason: 'earnings', detail: `reports ${ern.date || `in ${daysAway}d`} (≤${blackout}d) — wait for the print, then buy`, until: ern.date, dollars: gap });
        continue;
      }
      if (macroEvent) {
        deferred.push({ sym, reason: 'macro', dollars: gap, until: macroEvent.date,
          detail: `${macroEvent.title} — ${macroEvent.kind === 'cpi' ? `prints ${macroEvent.date} 8:30 AM ET; no new money the session before` : `statement 2:00 PM ET ${macroEvent.date}; no new money on decision day`}. Buys resume next session; sells are never paused` });
        continue;
      }
      if (polEvent) {
        deferred.push({ sym, reason: 'policy', detail: `${polEvent.title} on ${polEvent.date} (≤${polBlackout}d) — scheduled policy decision, wait for the outcome`, until: polEvent.date, dollars: gap });
        continue;
      }
      // NO QUOTE — a research refresh can introduce a name the account has never held; until the
      // producer's next run folds it into the quote batch it prices as 0 here, which used to read as a
      // phantom "below-stop". Defer honestly instead: fail safe, name the real cause, self-heals on the
      // next snapshot. (PRODUCER.md now quotes agentic-target tickers + the park vehicle every run.)
      if (!(px > 0)) {
        deferred.push({ sym, reason: 'no-quote', dollars: gap,
          detail: `no live quote for ${sym} in the snapshot — a new target name isn't priced until the next producer run; deferring (fail safe)` });
        continue;
      }
      if (gapReverify && px != null && stop != null && px <= stop) {
        deferred.push({ sym, reason: 'below-stop', detail: `${money(px)} is at/below target stop ${money(stop)} — setup broken, re-verify before buying`, dollars: gap });
        continue;
      }
      // Entry band. Both sides carry a tolerance so noise doesn't park a position. The idle-cash
      // deadline waives both; STALENESS waives only the below side (see `belowBandActive` above).
      if (belowBandActive && px != null && eLow != null && px < eLow * (1 - tolPct / 100)) {
        deferred.push({ sym, reason: 'below-entry', dollars: gap,
          detail: `${money(px)} is ${((1 - px / eLow) * 100).toFixed(1)}% below planned entry ${n.entry} (tolerance ${tolPct}%) — re-verify the thesis (esp. post-earnings) before deploying` });
        continue;
      }
      if (aboveBandActive && px != null && eHigh != null && px > eHigh * (1 + premPct / 100)) {
        deferred.push({ sym, reason: 'above-entry', dollars: gap,
          detail: `${money(px)} is ${((px / eHigh - 1) * 100).toFixed(1)}% above planned entry ${n.entry} (tolerance ${premPct}%) — the research priced this entry deliberately; wait for the pullback rather than chase${zonesStale ? ` (zones are ${zoneAgeDays}d old and advisory for the BELOW side, but paying up on an ageing thesis still waits — the idle-cash deadline is what stops us waiting forever)` : ''}` });
        continue;
      }
      candidates.push({ sym, gap, px, cw, tw, sector: n.sector, entry: n.entry, stop, tgt: num(n.target) });
    } else if (gap < 0 && (cw - tw) >= driftPp && h.qty > 0) {
      // over target beyond the drift band → trim (taxable — flag it, sequence before the buys it funds)
      const shares = px > 0 ? +(Math.abs(gap) / px).toFixed(4) : null;
      const pl = (h.avgCost != null && px != null && shares != null) ? +((px - h.avgCost) * shares).toFixed(2) : null;
      const trim = { sym, kind: 'trim', dollars: +Math.abs(gap).toFixed(2), shares, price: px, weightNow: cw, weightTarget: tw,
        pl, plPct: (h.avgCost > 0 && px != null) ? +((px / h.avgCost - 1) * 100).toFixed(2) : null, term: 'short',
        note: `over target by ${(cw - tw).toFixed(1)}pp — taxable trim, sequenced before the buys it funds` };
      if (!sellBlocked(trim)) trims.push(trim);
    }
  }

  // 1b. OFF-TARGET EXITS — held names the research target dropped. The drop IS the sell signal; the
  //     exit is what funds the underweight target names (before v96 these were invisible to the planner).
  //     A loss-exit on a name the MARGIN account bought within the wash window is flagged (loss may be
  //     disallowed) but still exits — the allocation reason dominates; only the tax benefit is at risk.
  const crossRecent = (sym) => {
    const c = crossActivity && crossActivity[sym];
    if (!c || !c.lastBuyDate) return false;
    const d = daysUntil(c.lastBuyDate, opts.asOf);
    return d != null && d <= 0 && d >= -WASH_WINDOW_DAYS;
  };
  const exits = [];
  for (const [sym, h] of Object.entries(held)) {
    if (targetWeights[sym] != null) continue;
    // INVARIANT 1: the waiting ground is absent from the target BY DESIGN. Without this exemption the
    // off-target rule would sell the placeholder every pass while the parking rule rebuilt it — an
    // infinite churn loop, and a taxable one. It leaves only via a release (a cleared name draws on it)
    // or by being switched off, never as an "orphan".
    if (parkingOn && sym === parkVehicle) continue;
    if (!(h.qty > 0) || h.value < (opts.minExit ?? MIN_EXIT)) continue;
    const pl = h.avgCost != null ? +((h.px - h.avgCost) * h.qty).toFixed(2) : null;
    const washRisk = pl != null && pl < 0 && crossRecent(sym);
    const exit = { sym, kind: 'exit', dollars: +h.value.toFixed(2), shares: +h.qty.toFixed(6), price: h.px,
      pl, plPct: h.avgCost > 0 ? +((h.px / h.avgCost - 1) * 100).toFixed(2) : null, term: 'short',
      ...(washRisk ? { washRisk: true } : {}),
      note: `not in the current target — exit funds the underweight names${washRisk ? ' (⚠️ loss may be wash-disallowed: margin account bought this within 30d)' : ''}` };
    if (!sellBlocked(exit)) exits.push(exit);
  }

  // 1b-2. STOP-BROKEN PHASE-OUT EXIT (2026-11-02, owner decision "A + B"). A phase-out name is one the
  //     research ALREADY dropped once; the two-strike rule holds it at its prior weight for one more
  //     cycle so a single noisy refresh can't flip the book. When that lame duck is ALSO at/below its
  //     research stop (the thesis-review level), both signals agree, so the stop break counts as the
  //     second strike and the name exits now instead of waiting up to a fortnight for the next refresh.
  //     Deliberately NOT applied to active target names: a stop break there forces a research re-check
  //     (agentic-triggers.mjs `stop-break`), it does not sell — a blanket price stop on names the research
  //     still wants is market timing under Mandate A, and the 30-day wash block after a loss sale would
  //     keep the book out of a name that simply dipped (the Sep 8 "de-facto −5% hard stop" lesson).
  //     Same sell guards as any exit (PDT, min-hold — which a ≥10% loss overrides). No rebuy follows:
  //     the planner never adds to a phaseOut name, and its weight is not parked.
  const stopExited = new Set();
  for (const n of names) {
    if (!n.phaseOut) continue;
    const sym = n.ticker, h = held[sym];
    if (!h || !(h.qty > 0) || h.value < (opts.minExit ?? MIN_EXIT)) continue;
    if (exits.some((e) => e.sym === sym)) continue;
    const stop = num(n.stop);
    const px = pxOf(sym) ?? num(h.px);
    if (!(stop > 0) || !(px > 0) || px > stop) continue;
    const pl = h.avgCost != null ? +((px - h.avgCost) * h.qty).toFixed(2) : null;
    const washRisk = pl != null && pl < 0 && crossRecent(sym);
    const exit = { sym, kind: 'exit', reason: 'phase-out-below-stop', dollars: +(h.qty * px).toFixed(2),
      shares: +h.qty.toFixed(6), price: px, pl,
      plPct: h.avgCost > 0 ? +((px / h.avgCost - 1) * 100).toFixed(2) : null, term: 'short',
      ...(washRisk ? { washRisk: true } : {}),
      note: `phase-out name at/below its research stop (${money(px)} ≤ ${money(stop)}) — already dropped once by the research, so the stop break is the second strike; exit now${washRisk ? ' (⚠️ loss may be wash-disallowed: margin account bought this within 30d)' : ''}` };
    if (!sellBlocked(exit)) { exits.push(exit); stopExited.add(sym); }
  }
  // An exit supersedes any drift trim of the same name (one sell leg per name).
  for (let i = trims.length - 1; i >= 0; i--) if (stopExited.has(trims[i].sym)) trims.splice(i, 1);

  // 1c. OPPORTUNISTIC TLH — a held TARGET name underwater ≥ max($, % of cost) is harvested whole
  //     (position-level; the MCP can't select lots), then wash-blocked from the buy legs — its target
  //     weight sits underweight until the window clears. Skipped when the margin book bought the name
  //     within the window (no tax benefit) or the name is already inside a wash window (keep it simple).
  const harvests = [];
  if (opts.tlh !== false) {
    const minLoss = opts.tlhMinLoss ?? TLH_MIN_LOSS, minPct = opts.tlhMinLossPct ?? TLH_MIN_LOSS_PCT;
    for (const n of names) {
      const sym = n.ticker, h = held[sym];
      if (stopExited.has(sym)) continue;                             // already exiting whole (1b-2)
      if (!h || !(h.qty > 0) || h.avgCost == null || !(h.px > 0)) continue;
      const cost = h.avgCost * h.qty, pl = (h.px - h.avgCost) * h.qty;
      if (!(cost > 0) || pl >= 0) continue;
      if (-pl < Math.max(minLoss, cost * minPct / 100)) continue;
      if (washMap[sym]) continue;
      if (crossRecent(sym)) { warnings.push(`TLH skipped on ${sym}: margin account bought it within ${WASH_WINDOW_DAYS}d — the loss would be wash-disallowed`); continue; }
      const hv = { sym, kind: 'harvest', dollars: +h.value.toFixed(2), shares: +h.qty.toFixed(6), price: h.px,
        pl: +pl.toFixed(2), plPct: +((h.px / h.avgCost - 1) * 100).toFixed(2), term: 'short',
        note: `tax-loss harvest — realize ${money(pl)} ST loss; rebuy blocked ${WASH_WINDOW_DAYS}d, target weight sits underweight until then` };
      if (!dayTradeBlock(hv)) harvests.push(hv);
    }
    for (const hv of harvests) {
      const i = candidates.findIndex((c) => c.sym === hv.sym);
      if (i >= 0) candidates.splice(i, 1);
      // wash outranks any earlier deferral (below-entry/earnings/…) — replace, don't stack, so the
      // deferred list stays one-entry-per-name and deferredCash isn't double-counted.
      const j = deferred.findIndex((d) => d.sym === hv.sym);
      if (j >= 0) deferred.splice(j, 1);
      deferred.push({ sym: hv.sym, reason: 'wash-sale', detail: `harvested this ticket — rebuy blocked ${WASH_WINDOW_DAYS}d`, dollars: +(book * (targetWeights[hv.sym] || 0) / 100).toFixed(2) });
    }
  }

  // 1d. HARD-TIER DEFENSIVE CASH (v121). At the hard tier (AG_DD_REL_HARD — the book 8pp BEHIND the
  // benchmark since its peak — or the AG_DD_ABS_BACKSTOP absolute floor) the breaker stops being passive: it
  //     raises cash to a floor. Ordering is LOSSES FIRST, exactly like every other sell path here — the
  //     tax benefit is real and it is also the least-conviction end of the book. Everything routes
  //     through sellBlocked(), so the PDT day-trade guard and the 14d min-hold still bind; min-hold's
  //     existing ≤-10% deep-loss exemption means the positions this most wants to sell are usually the
  //     ones it CAN sell. It deliberately does NOT force past min-hold on a small loser: churn control
  //     and risk control are both real, and a 14-day-old position is not what put the book in a
  //     drawdown. Names already exiting/harvesting this ticket are skipped so nothing is sold twice.
  const ddRaises = [];
  if (ddHard && opts.drawdownRaise !== false) {
    const floorPct = opts.ddCashFloorPct ?? AG_DD_CASH_FLOOR;
    const already = new Set([...exits, ...harvests, ...trims].map((x) => x.sym));
    const cashNow = Math.max(0, num(cash) || 0);
    const wanted = +(book * floorPct / 100).toFixed(2);
    let need = +(wanted - cashNow - [...exits, ...harvests, ...trims].reduce((a, x) => a + x.dollars, 0)).toFixed(2);
    if (need > 0) {
      const rows = Object.entries(held)
        .filter(([sym, h]) => !already.has(sym) && sym !== parkVehicle && h.qty > 0 && h.px > 0 && h.value >= (opts.minExit ?? MIN_EXIT))
        .map(([sym, h]) => {
          const plPct = h.avgCost > 0 ? +((h.px / h.avgCost - 1) * 100).toFixed(2) : null;
          return { sym, h, plPct: plPct == null ? 0 : plPct };
        })
        .sort((a, b) => a.plPct - b.plPct);   // most-underwater first
      for (const { sym, h, plPct } of rows) {
        if (need <= 0) break;
        const dollars = +Math.min(h.value, need).toFixed(2);
        if (dollars < (opts.minExit ?? MIN_EXIT)) continue;
        const shares = +(dollars / h.px).toFixed(6);
        const pl = h.avgCost != null ? +((h.px - h.avgCost) * shares).toFixed(2) : null;
        const row = { sym, kind: 'drawdown-raise', dollars, shares, price: h.px, pl, plPct, term: 'short',
          note: `book ${ddPct} from its peak — raising defensive cash to ${floorPct}% of book (losses first)` };
        // A min-hold lot split resizes `row` in place, so the shortfall must fall by what this leg
        // will ACTUALLY raise, not by what it was sized to before the guard trimmed it.
        if (sellBlocked(row)) continue;
        ddRaises.push(row);
        need = +(need - row.dollars).toFixed(2);
      }
      if (need > 0) warnings.push(`drawdown hard tier: could not reach the ${floorPct}% cash floor — ${money(need)} short after the PDT and min-hold guards (they are not overridden by the breaker)`);
    }
  }

  // 2. distribute the deployable pool across eligible buys, proportional to each name's gap and capped
  //    at the gap (never overshoot target → never breach the target's risk caps).
  //
  //    LIMITED MARGIN (v98): the pool is settled cash PLUS this ticket's sale proceeds, in ONE pass —
  //    proceeds are spendable the moment the sell fills, so there is no second-session leg any more.
  //    Harvested names were already pulled from `candidates`, so a harvest still can't fund its own
  //    wash-triggering rebuy. `buysT1` stays in the result as an empty array for wire-compatibility
  //    with tickets written under the old two-leg model (see the header note).
  const proceeds = +([...exits, ...harvests, ...trims, ...ddRaises].reduce((s, x) => s + x.dollars, 0)).toFixed(2);
  const settledNow = Math.max(0, num(cash) || 0);
  //    CASH ON HOLD (Jack, 2026-12-23). A name waiting on a known date (wash-sale, re-entry, earnings, a policy or
  //    macro day) keeps its dollars. The ticket always said they "stay in CASH" until the hold clears, but nothing set
  //    them aside: on 2026-12-23 every pass spent from one balance and left $231 of the $852 promised to UNP.
  const onHold = deferred.filter((d) => d.sym !== parkVehicle && d.until && d.dollars > 0 && (!opts.asOf || String(d.until).slice(0, 10) > opts.asOf));
  const holdNeed = +onHold.reduce((s, d) => s + d.dollars, 0).toFixed(2);
  const heldCash = +Math.min(settledNow, holdNeed).toFixed(2);
  const freeCash = +(settledNow - heldCash).toFixed(2);
  const anyBuyToday = Object.keys(accountActivity || {}).some(boughtToday);
  //    FORCED TRANCHE (v102): when the idle-cash deadline has passed we deliberately deploy only a slice
  //    of the free cash, so the backlog averages in over several sessions instead of landing
  //    on one arbitrary day. Sale proceeds are NOT tranched — those are a rebalance already in motion.
  //    ONE SLICE A DAY (Jack, 2026-12-23: "One slice a day"). The executor runs HOURLY, so a slice per PASS put
  //    $1,816 in over six passes on one day ($696, $459, $303, $200, $132, $25). A buy placed today means today's
  //    slice has gone. Earlier slices are counted from the lots bought since the deadline passed, so the shares are
  //    true thirds of the backlog: 34% of what is there, then half of the rest, then all of it. A stressed tape
  //    halves the slice and doubles the days. At or under the sweep floor the day's slice is the whole balance.
  const tranchePct = +(((opts.cashIdleTranchePct ?? CASH_IDLE_TRANCHE_PCT) * (REGIME_TRANCHE_SCALE[regime] ?? 1)).toFixed(2));
  const sweepFloor = opts.cashIdleSweepFloor ?? CASH_IDLE_SWEEP_FLOOR;
  const slices = Math.max(1, Math.round(100 / tranchePct));
  //    Held cash keeps the idle clock running, so a deposit that lands weeks later must not inherit old slices:
  //    only the last few sessions count.
  const sliceFrom = idleOverdue && opts.asOf ? addDays(opts.asOf, -Math.min(idleDays - Math.ceil(idleDeadline), slices * 2 + 1)) : null;
  const sliceDays = new Set(), idleIn = {};   // idleIn: day → idle cash that went in = that day's buys less its sales
  if (sliceFrom) for (const a of Object.values(accountActivity || {})) for (const [legs, sign] of [[a && a.buys, 1], [a && a.sells, -1]]) for (const leg of legs || []) {
    const day = String(leg && leg.date).slice(0, 10);
    if (day < sliceFrom || day >= opts.asOf || day === OLD_RULE_DAY) continue;
    if (sign > 0) sliceDays.add(day);
    idleIn[day] = (idleIn[day] || 0) + sign * (num(leg.dollars) || 0);
  }
  const slicesLeft = Math.max(1, slices - sliceDays.size);
  const slicePct = Math.min(100, Math.max(tranchePct, +(100 / slicesLeft).toFixed(2)));
  //    NO OUTSIZED LAST SLICE (2026-12-23, found in review). The last slice is 100% of what is there, so a deposit that
  //    landed that day would ride along: $396 left over plus $1,500 new as one $1,896 buy. A day's slice is never more
  //    than the larger of one tranche of today's free cash and 1.1 times the biggest day already in this run.
  const byDay = freeCash * slicePct / 100;
  const sliceCap = Math.max(freeCash * tranchePct / 100, 1.1 * Math.max(0, ...Object.values(idleIn)));
  const capped = +Math.min(byDay, sliceCap).toFixed(2);
  const slice = freeCash <= sweepFloor || freeCash - capped < minBuy ? freeCash : capped;   // a rest under the minimum buy could never go in alone
  //    DEPOSIT TRANCHE (Mandate A): the mirror of the forced tranche above, at the OTHER end of the
  //    clock. That one rations a backlog that has waited too long; this one rations cash that has only
  //    just arrived, so a lump deposit averages in over a few days instead of buying one arbitrary
  //    day's prices. Only one of the two can be active — `idleOverdue` and "fresh" are opposite ends of
  //    the same idleDays counter — and the deadline always wins, so this can never block deployment.
  //    Sale proceeds are excluded for the same reason as above: a rebalance is already in motion.
  const depTrancheDays = opts.depositTrancheDays ?? DEPOSIT_TRANCHE_DAYS;
  const depTranchePct = opts.depositTranchePct ?? DEPOSIT_TRANCHE_PCT;
  const depTrancheMin = opts.depositTrancheMin ?? DEPOSIT_TRANCHE_MIN;
  //    ONE TRANCHE PER DAY — this condition is what makes it a tranche at all. The executor runs HOURLY,
  //    and `idleDays` only advances at midnight, so without it the second pass of the same day saw the
  //    remaining cash at idleDays 0 and rationed THAT by 50% too: a $2,000 deposit went in as
  //    $1,000 → $500 → $250 → $250 across four consecutive hours on deposit day, i.e. fully deployed
  //    in ~3 hours with the variance reduction it was built for never happening. (Caught in verify,
  //    2026-09-08 — the first build's test ran a single pass.) A buy already placed TODAY, read from
  //    the same `accountActivity` the churn governor uses, means this day's tranche has gone; the rest
  //    waits for tomorrow. Resulting schedule on a lump: ~50% day 0, ~25% day 1, ~12.5% day 2, the
  //    remainder on day 3 — a real average-in, and the idle deadline still backstops the tail.
  //    Reuses the PDT guard's own `boughtToday(sym)` predicate so "today" can never mean two things.
  //    Two separate questions. `freshByDate` decides whether fresh cash WAITS for tomorrow once today's
  //    tranche has gone; `depositFresh` decides whether a balance is big enough to SPLIT at all. They
  //    were briefly one flag, which let a $600 deposit go $300 + $300 in consecutive hours: the second
  //    pass saw $300, fell under the split floor, and deployed it whole — the floor's "don't manufacture
  //    dust" judgement was being read as "don't wait". A sub-floor remainder still waits for tomorrow.
  const freshByDate = !idleOverdue && idleDays != null && idleDays < depTrancheDays;
  const depositFresh = freshByDate && freeCash >= depTrancheMin;
  const depositWait = freshByDate && anyBuyToday && freeCash >= (opts.minBuy ?? MIN_BUY);   // today's tranche went — wait
  //    ONE CASH BUY PASS A DAY for the rest of the clock too: cash 3 or 4 days old could buy again an hour later.
  const idleWait = idleDays != null && !freshByDate && anyBuyToday && freeCash >= minBuy;
  const tranching = idleOverdue && !idleWait && slice < freeCash;
  const cashThisPass = tranching
    ? slice
    : idleWait || depositWait ? 0
      : depositFresh ? +(freeCash * depTranchePct / 100).toFixed(2) : freeCash;
  //    Parked dollars are a funding source too — that is the whole point of the waiting ground. They go
  //    into the pool here so a cleared name can actually draw on them; how much was drawn (and therefore
  //    must be SOLD out of the vehicle) falls out of `spent` below as the release leg.
  //    The pool only counts money we can actually GET AT this pass: if the vehicle was bought today,
  //    releasing it would be a day trade, so the parked dollars are locked until tomorrow and must not
  //    be treated as funding — otherwise buys get sized against cash that cannot legally move (the
  //    executor's buying-power check would bounce them, but the plan itself would be wrong).
  const parkReleasable = parkingOn && parkedNow > 0 && !(opts.dayTradeGuard !== false && accountActivity[parkVehicle] && String(accountActivity[parkVehicle].lastBuyDate).slice(0, 10) === opts.asOf);
  const parkPool = parkReleasable ? parkedNow : 0;
  const deployable = +(cashThisPass + proceeds + parkPool).toFixed(2);
  const buysT1 = [];
  const totalGap = candidates.reduce((s, c) => s + c.gap, 0);
  //    Sizing is a FUNCTION of the pool, because it may have to run twice: the pool above optimistically
  //    counts the waiting ground, but the release that would actually free those dollars can decline to
  //    fire (see 2c). When it does, the buys must be re-sized against cash+proceeds alone rather than
  //    shipped as a ticket nobody can pay for.
  const allocate = (pool) => {
    const legs = [];
    let total = 0;
    if (candidates.length && pool > 0 && totalGap > 0) {
      const scale = Math.min(1, pool / totalGap); // pro-rate if the pool < total need
      for (const c of candidates) {
        // Each leg is rounded to cents INDEPENDENTLY, so a pro-rated pass can sum to MORE than the pool
        // it was sized against — 10 legs each rounding up half a cent is $0.02 over, which is exactly
        // what tripped the funding invariant live on 2026-09-08 ($1,817.31 spent against $1,817.29 of
        // cash). Sizing against a pool is a promise not to exceed it, so the promise is enforced here
        // rather than left to the rounding to honour: each leg is capped at what is actually LEFT.
        // Rounding DOWN is deliberate — the residue is a cent or two of undeployed cash, which the next
        // pass picks up, whereas rounding up is an order the broker rejects.
        const room = +(pool - total).toFixed(2);
        if (room < minBuy) break; // nothing fundable left; remaining gaps wait for the next pass
        const dollars = Math.min(+(Math.min(c.gap, c.gap * scale)).toFixed(2), room);
        if (dollars < minBuy) continue; // dust floor (churn governor) — a sub-$25 gap waits for the next pass
        const shares = c.px > 0 ? +(dollars / c.px).toFixed(4) : null;
        total += dollars;
        legs.push({ sym: c.sym, dollars, shares, price: c.px, weightNow: c.cw, weightTarget: c.tw, sector: c.sector,
          entry: c.entry, stop: c.stop, target: c.tgt,
          note: `${c.cw.toFixed(1)}% → ${c.tw}% target` });
      }
    }
    return { legs, total: +total.toFixed(2) };
  };
  let alloc = allocate(deployable);
  let spent = alloc.total;
  // 2b. INDEX PARKING — the waiting ground.
  //     RELEASE first: a name that just cleared its guard needs funding, and its money is sitting in the
  //     vehicle. Release only the shortfall (cash couldn't cover), never the whole parked block, so a
  //     single cleared name doesn't liquidate everyone else's placeholder. Taxable sale → it joins the
  //     normal sell list, inheriting the losses-first ordering and the PDT day-trade guard.
  //     PARK second: whatever is still deferred gets its dollars put to work in the vehicle instead of
  //     idling in cash. Parking is skipped when the vehicle ITSELF is what's deferred.
  const parkLegs = { release: null, park: null };
  let parkedAfter = parkedNow;
  if (parkingOn && parkedNow >= parkMin) {
    const shortfall = +(spent - cashThisPass - proceeds).toFixed(2);
    let release = Math.min(parkedNow, Math.max(0, shortfall));
    // NO STRANDED SLIVER (2026-12-11). Nothing new parks any more, so a remainder under PARK_MIN could
    // never be released again (every later release is floored at it) — the Nov 11 release left $24.02
    // that way. When a release fires and would leave less than the floor, it takes the whole pool; the
    // extra is cash, which is where deferred money lives now.
    if (release >= parkMin && parkedNow - release < parkMin) release = parkedNow;
    if (release >= parkMin) {
      const h = held[parkVehicle];
      const px = pxOf(parkVehicle) ?? (h && h.px) ?? null;
      // A whole-position release sells the exact share count held, not a dollar amount rounded to shares.
      const sellAll = h && h.qty > 0 && release >= +(h.value || 0).toFixed(2) - 0.01;
      const shares = sellAll ? +h.qty : (px > 0 ? +(release / px).toFixed(6) : null);
      const pl = (h && h.avgCost != null && px != null && shares != null) ? +((px - h.avgCost) * shares).toFixed(2) : null;
      const leg = { sym: parkVehicle, kind: 'park-release', dollars: +release.toFixed(2), shares, price: px, pl,
        plPct: (h && h.avgCost > 0 && px != null) ? +((px / h.avgCost - 1) * 100).toFixed(2) : null, term: 'short',
        note: `release parked placeholder — funds ${alloc.legs.map((b) => b.sym).join('/') || 'the cleared name(s)'}` };
      if (!dayTradeBlock(leg)) { parkLegs.release = leg; parkedAfter = +(parkedNow - release).toFixed(2); }
    }
  }
  // 2c. FUNDING RECONCILIATION (2026-08-28) — a plan must never spend money it cannot actually get at.
  //     `deployable` above optimistically counts the whole waiting ground, but the release that would
  //     free it can legitimately decline to fire: the shortfall may sit under `parkMin`, or the parked
  //     block itself may be under it, or the day-trade guard may bounce the leg. When that happens the
  //     dollars were counted as funding and never freed, and the ticket goes out unpayable.
  //     Live on 2026-08-28: $485.99 was parked in VTI against $0.90 of cash, a $26.94 JNJ top-up needed
  //     $26.04 of release, the $100 `parkMin` correctly suppressed the dust sale — and the buy shipped
  //     anyway, with `buysNeedProceeds:false` and a "fully funded to target" warning both asserting it
  //     was covered. The executor's live buying-power check caught it, but three separate signals in the
  //     plan had already said it was fine, which is the part that made it dangerous.
  //     The floor is inherited, NOT worked around: `parkMin` exists because the tax and spread on a dust
  //     sale aren't worth it, and that judgement applies with equal force to the BUY that would trigger
  //     one — closing 0.23pp of drift is not worth a taxable ST sale of the placeholder. So the buys are
  //     re-sized against cash+proceeds alone and a leg that falls under `minBuy` simply waits, which is
  //     what the dust floor would have said had it known the buy needed a liquidation to fund it.
  const releaseNow = parkLegs.release ? parkLegs.release.dollars : 0;
  const funded = +(cashThisPass + proceeds + releaseNow).toFixed(2);
  if (spent > funded + 0.01) {
    const wanted = spent;
    alloc = allocate(+(cashThisPass + proceeds).toFixed(2));
    spent = alloc.total;
    warnings.push(`buys re-sized ${money(wanted)} → ${money(spent)}: the ${money(wanted - funded)} shortfall was under the ${money(parkMin)} parking floor, so no release fired and those dollars are still in ${parkVehicle} — a sub-floor top-up waits rather than forcing a dust sale of the waiting ground`);
  }
  buys.push(...alloc.legs);
  //     Only CASH can be parked — never the already-parked remainder (re-parking is a no-op round trip)
  //     and never the pool itself, so this is what's left of cash+proceeds after the buys drew on them.
  //     (Park only fires when there was no release, so spent here is cash-funded by construction.)
  const parkableCash = +(cashThisPass + proceeds - spent).toFixed(2);
  //     Only DATED deferrals are parked (see PARK_DATED_REASONS) — an undated one clears when the market
  //     moves, and renting beta for a day or two costs more in spread than it can expect to earn.
  const parkable = deferred.filter((d) => d.sym !== parkVehicle && PARK_DATED_REASONS.has(d.reason));
  const parkWaits = deferred.filter((d) => d.sym !== parkVehicle && !PARK_DATED_REASONS.has(d.reason));
  const parkableNeed = parkable.reduce((s, d) => s + Math.max(0, d.dollars || 0), 0);
  const waitingInCash = parkWaits.reduce((s, d) => s + Math.max(0, d.dollars || 0), 0);
  //     Say it on the ticket: money sitting in cash for an unstated reason reads as the planner failing.
  if (parkNewOn && waitingInCash >= parkMin) {
    warnings.push(`the plan has ${money(waitingInCash)} for ${parkWaits.map((d) => d.sym).join(', ')}, which stays in CASH (the high-yield sweep) rather than ${parkVehicle} (owner decision 2026-12-11); each name is bought when its hold clears`);
  }
  if (parkNewOn && !parkLegs.release && parkableCash >= parkMin && parkableNeed >= parkMin) {
    const dollars = +Math.min(parkableCash, parkableNeed).toFixed(2);
    const px = pxOf(parkVehicle);
    if (!(px > 0)) warnings.push(`index parking unavailable: no live quote for ${parkVehicle} in the snapshot — deferred cash stays in cash this pass (producer must quote the park vehicle every run)`);
    if (px > 0 && dollars >= parkMin) {
      parkLegs.park = { sym: parkVehicle, kind: 'park', dollars, shares: +(dollars / px).toFixed(4), price: px,
        forNames: parkable.map((d) => d.sym),
        note: `waiting ground — holds ${money(dollars)} of deferred weight (${parkable.map((d) => d.sym).join(', ')}) in ${parkVehicle} instead of cash; released when they clear` };
      buys.push({ ...parkLegs.park, weightNow: currentWeights[parkVehicle] ?? null, weightTarget: targetWeights[parkVehicle] ?? null,
        sector: 'Index / Broad Market', entry: null, stop: null, target: null, parked: true });
      spent += dollars;
      parkedAfter = +(parkedNow + dollars).toFixed(2);
    }
  }
  if (parkLegs.release) { exits.push(parkLegs.release); }

  // Sells still lead: instant settlement means spendable once a sell FILLS, not before it does. When the
  // buys lean on proceeds, the executor must confirm the sell fills before placing them.
  const releaseD = parkLegs.release ? parkLegs.release.dollars : 0;
  const buysNeedProceeds = (proceeds + releaseD) > 0 && spent > cashThisPass + 1;
  // THE INVARIANT, stated once and checked: every dollar the plan spends must be a dollar the ticket can
  // actually produce — settled cash, this ticket's own sale proceeds, or a release leg that is really in
  // the sell list. It is asserted rather than assumed because the funding pool has been widened twice
  // (proceeds in v98, the waiting ground in v102) and each widening is a chance to count money that never
  // gets freed; the 2026-08-28 bug was exactly that, and NOTHING downstream noticed. A breach is a
  // planner defect, not a market condition, so it is surfaced loudly instead of shipped quietly.
  if (spent > +(cashThisPass + proceeds + releaseD).toFixed(2) + 0.01) {
    const gapD = +(spent - cashThisPass - proceeds - releaseD).toFixed(2);
    warnings.push(`PLANNER BUG: buys total ${money(spent)} but only ${money(cashThisPass + proceeds + releaseD)} is fundable (cash + proceeds + release) — ${money(gapD)} short; do NOT place this ticket, the broker will reject it`);
    console.warn(`[agentic-deploy] funding invariant breached: spent ${spent} > fundable ${(cashThisPass + proceeds + releaseD).toFixed(2)} (short ${gapD})`);
  }

  // 3. tax-aware combined sell order (losses first — harvest what we're selling anyway — then smallest
  //    gain first) + the ticket's ST tax picture and the executor's autonomy tier.
  const sells = [...exits, ...harvests, ...trims, ...ddRaises].sort((a, b) => (a.pl ?? 0) - (b.pl ?? 0));
  const realizedGain = +sells.reduce((s, x) => s + Math.max(0, x.pl || 0), 0).toFixed(2);
  const realizedLoss = +sells.reduce((s, x) => s + Math.min(0, x.pl || 0), 0).toFixed(2);
  const taxSummary = { realizedGain, realizedLoss, net: +(realizedGain + realizedLoss).toFixed(2), term: 'short',
    note: sells.some((x) => x.washRisk) ? 'a flagged loss may be wash-disallowed (cross-account buy within 30d)'
      : (realizedLoss < 0 && realizedGain > 0 ? 'harvested losses offset the gains — net is ST, taxed as ordinary income' : null) };
  const turnover = +(sells.reduce((s, x) => s + x.dollars, 0) + spent).toFixed(2);
  const autoCap = opts.autoCap ?? AUTO_TURNOVER_CAP;
  const autoEligible = turnover > 0 && turnover <= autoCap;

  const deferredCash = deferred.reduce((s, d) => s + Math.max(0, d.dollars || 0), 0);
  // cashLeft = actual CASH left, not "pool left": released dollars funded buys (so they don't drain
  //   cash), and still-parked dollars live in the vehicle, reported via `parking`, not here.
  const cashLeft = +Math.max(0, cashThisPass + proceeds - (spent - releaseD)).toFixed(2);

  if (!names.length) warnings.push('no research target loaded — cannot plan a deployment');
  if (deferred.length) warnings.push(`${deferred.length} name(s) deferred (${deferred.map((d) => d.sym).join(', ')}) — ~${money(deferredCash)} of intended weight held pending earnings/re-verify/wash-sale`);
  const pdtBlocked = blockedSells.filter((b) => b.blocked === 'day-trade');
  const holdBlocked = blockedSells.filter((b) => b.blocked === 'min-hold');
  if (pdtBlocked.length) warnings.push(`${pdtBlocked.length} sell(s) held to the next session (${pdtBlocked.map((b) => b.sym).join(', ')}) — bought today, selling now would be a day trade (PDT guard)`);
  if (holdBlocked.length) warnings.push(`${holdBlocked.length} sell(s) held by the ${minHoldDays}d min-hold (${holdBlocked.map((b) => `${b.sym}${b.partial ? ' — part' : ''}`).join(', ')}) — churn guard: only the SHARES bought inside the window are held; older lots trim/exit normally (“part” = the rest of that name already sold this ticket)`);
  // Judge "fully funded" against what was actually FUNDABLE, not against a pool that counted a release
  // which never fired — otherwise a plan that just held a buy back reports itself as fully deployed.
  const fundablePool = +(cashThisPass + proceeds + releaseD).toFixed(2);
  if (candidates.length && fundablePool > 0 && spent < fundablePool - 1) warnings.push(totalGap > spent + 1
    ? `${money(cashLeft)} of this pass not spent: what is left for each name is under the ${money(minBuy)} minimum buy`
    : `${money(cashLeft)} left uninvested (eligible buys fully funded to target; rest waits for deferred names to clear)`);
  if (heldCash > 0) warnings.push(`${money(heldCash)} of cash is on hold for ${onHold.map((d) => `${d.sym} until ${String(d.until).slice(0, 10)}`).join(', ')}${heldCash < holdNeed - 1 ? ` (${money(holdNeed)} was planned, only ${money(heldCash)} is there)` : ''} — no other buy can use it`);
  if (zonesStale) warnings.push(`entry zones are ${zoneAgeDays}d old (target asOf ${target.asOf || '?'}) — the BELOW-entry check is advisory (a stale zone drifts out of range on its own), but the ABOVE-entry check still binds: an ageing thesis is not a reason to pay up`);
  if (idleWait) warnings.push(`today's buy is already in — the other ${money(freeCash)} waits for the next trading day (one slice a day)`);
  else if (idleOverdue && freeCash >= minBuy) warnings.push(`cash idle ${idleDays}d (≥${opts.cashIdleDeployDays ?? CASH_IDLE_DEPLOY_DAYS}d deadline) — entry bands waived and ${!tranching ? `the last ${money(freeCash)} goes in today` : capped < +byDay.toFixed(2) ? `${money(cashThisPass)} goes in today, the rest over the next trading days` : `slice ${sliceDays.size + 1} of ${slices} (${money(cashThisPass)}) goes in today`}; waiting indefinitely is a decision too`);
  if (depositWait) warnings.push(`fresh cash ${money(settledNow)} (arrived ${idleDays}d ago) — today's tranche has already been placed, so the rest waits for the next trading day (one tranche per day; the ${opts.cashIdleDeployDays ?? CASH_IDLE_DEPLOY_DAYS}d idle deadline still forces the remainder in)`);
  else if (depositFresh) warnings.push(`fresh cash ${money(settledNow)} arrived ${idleDays}d ago — deploying a ${depTranchePct}% tranche (${money(cashThisPass)}) today and the rest one tranche per day over the next ${Math.max(0, depTrancheDays - (idleDays || 0))}d, so a lump doesn't buy one arbitrary day's prices; the ${opts.cashIdleDeployDays ?? CASH_IDLE_DEPLOY_DAYS}d idle deadline still forces the remainder in`);

  if (parkLegs.park) warnings.push(`${money(parkLegs.park.dollars)} of deferred weight parked in ${parkVehicle} rather than left in cash (${parkLegs.park.forNames.join(', ')}) — released when those names clear; unparking is a taxable ST sale`);
  if (parkLegs.release) warnings.push(`released ${money(parkLegs.release.dollars)} from the ${parkVehicle} waiting ground to fund cleared names — realizes ${parkLegs.release.pl == null ? 'an ST gain/loss' : money(parkLegs.release.pl)} ST`);

  // `bandsActive` is kept as the BELOW-side flag for back-compat (the consumer's older mirrors read it);
  // belowBandActive/aboveBandActive are the authoritative pair since the 2026-09-08 asymmetry.
  const entryPolicy = { tolerancePct: tolPct, premiumPct: premPct, zoneAgeDays, zonesStale,
    bandsActive: belowBandActive, belowBandActive, aboveBandActive,
    idleDays: idleDays ?? null, idleOverdue, tranching, tranchePct: tranching ? +(100 * slice / freeCash).toFixed(2) : null, cashThisPass,
    idleWait, slice: idleOverdue ? { day: Math.min(slices, sliceDays.size + 1), of: slices } : null, heldCash, freeCash,
    depositFresh, depositWait, depositTranchePct: depositFresh && !depositWait ? depTranchePct : null };
  const parking = { vehicle: parkVehicle, enabled: parkingOn, before: +parkedNow.toFixed(2), after: +parkedAfter.toFixed(2),
    parked: parkLegs.park, released: parkLegs.release,
    // Only the DATED names — an undated deferral waits in cash, so naming it here would report the
    // waiting ground as holding money on behalf of a name it never parked for.
    // Since 2026-12-11 nothing new parks, so `parkable` is empty: the names are the ones the EXISTING
    // pool is still held for — the ledger's forNames that are still deferred — until it is fully released.
    forNames: parkable.length ? parkable.map((d) => d.sym)
      : (parkedAfter > 0 ? ((parked && parked.forNames) || []).map((x) => String(x).toUpperCase()).filter((x) => deferred.some((d) => d.sym === x)) : []) };
  const summary = buildSummary({ buys, buysT1, trims, exits, harvests, ddRaises, deferred, spent, cashLeft, book, taxSummary, turnover, buysNeedProceeds, parking, drawdown });
  return { ...provenance(target), book, cash: +settledNow.toFixed(2), deployable, currentWeights, targetWeights, buys, buysT1, trims, exits, harvests, ddRaises, sells,
    proceeds, buysNeedProceeds, blockedSells, taxSummary, turnover, autoCap, autoEligible, entryPolicy, parking,
    drawdown: drawdown ? { dd: drawdown.dd, level: drawdown.level, peakT: drawdown.peakT, note: drawdown.note } : null,
    regime: { regime, vix: vix && vix.v != null ? vix.v : null, idleDeadlineDays: idleDeadline, tranchePct },
    deferred, deferredCash: +deferredCash.toFixed(2), spent: +spent.toFixed(2), cashLeft, warnings, summary };
}

function buildSummary({ buys, buysT1 = [], trims, exits = [], harvests = [], ddRaises = [], deferred, spent, cashLeft, taxSummary, turnover, buysNeedProceeds, parking = null, drawdown = null }) {
  const parts = [];
  const sellBits = [
    ...exits.map((x) => x.kind === 'park-release'
      ? `${x.sym} ${moneyS(x.dollars)} released from the waiting ground`
      : `${x.sym} ${moneyS(x.dollars)} exit`),
    ...harvests.map((x) => `${x.sym} ${moneyS(x.dollars)} harvest`),
    ...trims.map((t) => `${t.sym} ${moneyS(t.dollars)} trim`),
    ...ddRaises.map((x) => `${x.sym} ${moneyS(x.dollars)} defensive raise`),
  ];
  // The breaker leads the summary when it is tripped — it is the reason the rest of the ticket looks
  // the way it does, so reading it last would be reading the ticket backwards.
  if (drawdown && drawdown.level && drawdown.level !== 'ok') {
    parts.push(`⚠️ DRAWDOWN ${drawdown.level.toUpperCase()}: ${drawdown.note || `book ${(drawdown.dd * 100).toFixed(1)}% from its peak`}.`);
  }
  if (sellBits.length) parts.push(`Sell first (losses first): ${sellBits.join(', ')}.`);
  if (buys.length) parts.push(`Then deploy ${moneyS(spent)}${buysNeedProceeds ? ' (cash + these proceeds, same session — limited margin)' : ' of settled cash'}: ${buys.map((b) => `${b.sym} ${moneyS(b.dollars)}`).join(', ')}.`);
  else if (!sellBits.length) parts.push('No eligible buys this pass.');
  if (buysT1.length) parts.push(`Carried leg: ${buysT1.map((b) => `${b.sym} ${moneyS(b.dollars)}`).join(', ')}.`);
  if (taxSummary && (taxSummary.realizedGain > 0 || taxSummary.realizedLoss < 0)) parts.push(`Est. ST tax: ${moneyS(taxSummary.realizedGain)} gains ${taxSummary.realizedLoss < 0 ? `− ${moneyS(-taxSummary.realizedLoss)} losses ` : ''}= net ${moneyS(taxSummary.net)}.`);
  if (deferred.length) parts.push(`Hold ${moneyS(deferred.reduce((s, d) => s + Math.max(0, d.dollars || 0), 0))} for ${deferred.map((d) => `${d.sym} (${d.reason})`).join(', ')}.`);
  if (parking && parking.parked) parts.push(`Deferred weight waits in ${parking.vehicle}, not cash (${moneyS(parking.after)} parked).`);
  if (cashLeft > 1) parts.push(`${moneyS(cashLeft)} stays in cash.`);
  if (turnover > 0) parts.push(`Turnover ${moneyS(turnover)}.`);
  return parts.join(' ');
}
function moneyS(n) { return '$' + (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
function daysUntil(dateStr, asOf) {
  if (!dateStr) return null;
  const a = asOf ? Date.parse(asOf + 'T00:00:00Z') : Date.now();
  const d = Date.parse(String(dateStr).slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(d)) return null;
  return Math.round((d - a) / 86400000);
}
// …and the other direction: how old is `dateStr` as of `asOf`? (negative = in the future)
function daysSince(dateStr, asOf) {
  const d = daysUntil(dateStr, asOf);
  return d == null ? null : -d;
}
function addDays(dateStr, n) {
  const t = Date.parse(String(dateStr).slice(0, 10) + 'T00:00:00Z');
  return Number.isFinite(t) ? new Date(t + n * 86400000).toISOString().slice(0, 10) : null;
}
