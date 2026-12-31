import { assessResearch, staleFeedGate } from './agentic-evidence.mjs';
// producer/finalize-target.mjs — turn the agentic-research workflow's raw allocation into the committed
// producer/agentic-target.json, ENFORCING the deterministic risk caps (riskweights.mjs) on top of the
// model's conviction weights. The workflow proposes; this disposes — so correlation-cluster and vol-scaled
// caps are guaranteed regardless of what the LLM returned.
//
// Used two ways:
//   • import { finalizeTarget } and call it programmatically (on-demand rebalance in a session), or
//   • CLI: node producer/finalize-target.mjs <raw-allocation.json> [--book N] [--asOf YYYY-MM-DD] [--write]
//     where raw-allocation.json is the workflow's return `.allocation` (or { picks:[…] }).
//
// Output shape matches AGENTIC.md: { asOf, method, account, book, driftTriggerPp, names:[{ticker,sector,
// weightPct,entry,stop,target,thesis}] }.
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { riskAdjustWeights, AG_DEFENSIVE_MIN, isDefensive, isDiversifier,
  DIVERSIFIER_SYMS, AG_DIVERSIFIER_MIN, volScaledCap, INDEX_SYMS, AG_DIVERSIFIER_MAX, AG_INDEX_MAX, assertTarget } from './riskweights.mjs';
import { etDate } from './market.mjs';
import { MODEL_VERSION, MANDATE_VERSION, RISK_VERSION, FACTOR_WEIGHTS, stableHash, targetIdentity } from './agentic-model.mjs';
import { finalTargetExplanation, targetFacts } from './agentic-target-facts.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

// A sleeve counts as a "driver" of a name at or above this score (0-10). 7 = clearly strong, not merely
// non-negative, so `drivers` stays a short, meaningful list rather than tagging every sleeve.
export const DRIVER_THRESHOLD = 7;

// How long a carried-forward `dropped` record stays alive when the name is still held and still absent
// from the target. The natural terminator is the exit itself (a name that leaves the book leaves this
// list), so this is only a backstop against an entry living forever because `held` was never supplied —
// long enough to outlast the min-hold + re-entry windows it exists to inform, short enough to expire.
export const DROP_RETENTION_DAYS = 90;
const daysBetween = (a, b) => Math.round((Date.parse(String(b).slice(0, 10)) - Date.parse(String(a).slice(0, 10))) / 86400000);

// ── Churn governor: two-strike phase-out (2026-08-12) ───────────────────────────────────────────
// The weekly research is memoryless — each run builds a target from scratch, so a name sitting at
// 51/49 conviction flips fully in or out of the book week to week. Live cost: the 08-05 target
// dropped GE/LLY/AMZN/MSFT (all exited 08-10), the 08-11 target re-included all four and dropped
// AAPL/UNH/V (bought 08-10, all exited 08-12) — a near-total book flip in 48 hours, every leg
// short-term taxable. So absence from ONE refresh is no longer an exit signal:
//   • strike 1 — a HELD name in the prior target but missing from the new allocation is RETAINED at
//     its prior weight, flagged `phaseOut:true`. Zero trades: if next week's research re-includes it
//     (the whipsaw case), nothing was ever sold. The deploy planner holds it but never adds to it.
//   • strike 2 — still missing on the NEXT refresh → genuinely dropped; the planner's off-target
//     exit fires. One week of patience is the price of certainty.
//   • override — a verdict that says the BUSINESS is broken (businessOk=false / rec 'avoid') drops
//     immediately, recorded in `target.dropped` with reason 'business-broken', which also unlocks
//     the planner's 14-day min-hold. Churn discipline never holds a broken thesis.
// `meta.held` (currently-held tickers) scopes retention to names that would otherwise be EXITED —
// a prior-target name that was never actually bought has nothing to churn-protect.

// allocation: the workflow's { picks:[{ticker,sector,weightPct,entryZone,stop,target,thesis,...}], summary? }
// meta: { asOf, book, account, method, driftTriggerPp, universe?:[{t,px,hi,lo}], ranked?:[{t,m,q,g,c,v,f}],
//   prior?:<the previous committed target>, held?:['SYM',…], verdicts?:[{t,rec,businessOk,risk},…] }
//   universe feeds the vol proxy; ranked feeds the deterministic `drivers` attribution; prior+held+verdicts
//   feed the two-strike phase-out (all optional — omit prior and the churn guard is inert)

// ── ENTRY-QUALITY → ENTRY BAND (2026-08-25) ──────────────────────────────────────────────────────────
// The gap this closes: `entryQuality` was documented as "sizes, does not veto", and it does shrink the
// weight — but it had NO effect on WHEN a name is bought, because the entry ZONE came from the model,
// and the v102 prompt (rightly) tells it to set REACHABLE zones. So it obligingly sets zones that
// BRACKET spot, the deploy planner's `above-entry` deferral never fires, and a 3/10 entry executes at
// market exactly like a 9/10 one.
//
// Live proof, 2026-08-25: all 16 verdicts came back entryQuality 2-5 (ten of them on exactly 3) against
// a genuinely extended tape — 25 of 60 universe names in the top quartile of their 52-week range, and
// V/MA/KO/JNJ at 97-99% of theirs. Every single entry zone still enclosed spot, so nothing would have
// been deferred and five new positions would have opened on one day at the top of the range.
//
// So the band is now derived DETERMINISTICALLY from the verdict rather than trusted from the prose:
// a poor entry pulls the zone's ceiling BELOW spot, which makes the planner defer the name (reason
// `above-entry`) and park its weight until price actually comes in. The workflow proposes; this
// disposes — same contract as the cluster and vol caps.
//
// FOUR GUARDS, each load-bearing:
//  (a) BOUNDED. The demanded discount caps at AG_ENTRY_Q_MAX (8%). The v102 lesson is that a zone far
//      below spot reads as "never buy" and strands the money; a shallow, reachable haircut defers,
//      a deep one abstains forever.
//  (b) The IDLE-CASH DEADLINE still backstops it. Past CASH_IDLE_DEPLOY_DAYS the planner waives bands
//      entirely, so this can delay a buy but can never veto one — "wait for a pullback" keeps an expiry.
//  (c) DEFENSIVE-FLOOR NAMES ARE EXEMPT. Deferred weight used to park in VTI (cash since 2026-12-11), 100% equity beta, so
//      deferring the book's ballast would swap stabilizers for beta at exactly the wrong moment — the
//      same reasoning that makes the drawdown breaker hold deferred dollars in CASH rather than park
//      them. Ballast is bought for drawdown reduction, not for entry timing.
//  (d) NEVER LOOSENS. If the model already set a ceiling below the computed one, its (tighter) zone
//      stands. This can only ever make an entry stricter.
// ── THE SCALE IS RELATIVE, NOT ABSOLUTE (Mandate A, 2026-09-08) ─────────────────────────────────
// The absolute version measured every name against a fixed AG_ENTRY_Q_OK (6). That turned out to be a
// backdoor MARKET-TIMING lever, which is the one thing this account's mandate says it does not pull.
//
// The mechanism: entryQuality verdicts cluster hard. On 2026-08-25 all sixteen came back 2-5, TEN of
// them on exactly 3; on 2026-09-07, nine of fifteen were ≤4. Against a fixed bar of 6 that means
// *almost every name* is haircut at once — and because the synthesis normalizes weights to ~100%, a
// haircut applied to everything cannot change the relative ordering. The freed weight has nowhere to go
// but the index core and the ballast. The 2026-09-07 target says so in its own summary: "Risk posture is
// defensive-tilted for a book where nine of fifteen verdicts scored entryQuality ≤4."
//
// That is the model concluding "everything is expensive, hold more ballast" — a market call, made by a
// scorer that was only ever asked to rank entries. And in most bull tapes *everything is* somewhat
// extended, so the absolute bar makes the account chronically under-invested in exactly the regime a
// beat-SPY mandate must participate in.
//
// So the bar is now the COHORT MEDIAN. A name is haircut for being a worse entry THAN ITS PEERS, never
// for the tape as a whole being rich. A uniformly extended cohort produces a uniform zero haircut and
// therefore the same book at the same weights — which is the correct answer, because "all sixteen are a
// 3" carries information about the market and none whatsoever about which of the sixteen to buy first.
//
// ONE ABSOLUTE COMPONENT SURVIVES, deliberately. A cohort where every entry is genuinely terrible would
// otherwise haircut nothing at all. AG_ENTRY_Q_FLOOR (2) is a "badly chased on any basis" line that
// binds regardless of the median, so a 0-2 entry is still tightened even if all its peers are as bad.
//
// The four original guards are UNCHANGED and still load-bearing:
//  (a) BOUNDED. The demanded discount caps at AG_ENTRY_Q_MAX (8%). The v102 lesson is that a zone far
//      below spot reads as "never buy" and strands the money; a shallow, reachable haircut defers,
//      a deep one abstains forever.
//  (b) The IDLE-CASH DEADLINE still backstops it. Past CASH_IDLE_DEPLOY_DAYS the planner waives bands
//      entirely, so this can delay a buy but can never veto one — "wait for a pullback" keeps an expiry.
//  (c) EXEMPT NAMES stay exempt (see the caller). Under Mandate A the defensive floor is 0, so this
//      exemption is normally inert — it remains correct for the day the floor is restored.
//  (d) NEVER LOOSENS. If the model already set a ceiling below the computed one, its (tighter) zone
//      stands. This can only ever make an entry stricter.
export const AG_ENTRY_Q_OK = 6;        // legacy absolute bar — retained for callers that pass no cohort
export const AG_ENTRY_Q_STEP = 0.015;  // demand 1.5% more discount per point below the bar
export const AG_ENTRY_Q_MAX = 0.08;    // …but never more than 8% under spot (guard (a))
export const AG_ENTRY_Q_FLOOR = 2;     // at/below this the entry is badly chased on ANY basis

// Median entryQuality across the scored cohort → the bar each name is measured against. Names with no
// score are excluded (absent is not zero — see entryDiscountFor). Returns null when nothing is scored,
// which makes entryDiscountFor fall back to the legacy absolute bar.
export function cohortEntryBar(verdicts) {
  const qs = (verdicts || [])
    .map((v) => (v == null || v === '' ? null : +(v && typeof v === 'object' ? v.entryQuality : v)))
    .filter((q) => Number.isFinite(q))
    .sort((a, b) => a - b);
  if (!qs.length) return null;
  const mid = Math.floor(qs.length / 2);
  return qs.length % 2 ? qs[mid] : (qs[mid - 1] + qs[mid]) / 2;
}

// entryQuality (0-10) → the discount below spot the entry ceiling must sit at. 0 = leave the zone alone.
// `bar` is the cohort median (cohortEntryBar); omitted ⇒ the legacy absolute AG_ENTRY_Q_OK.
export function entryDiscountFor(entryQuality, bar = null) {
  // ABSENT is not ZERO. `+null` and `+''` both coerce to 0, which would read as "the worst possible
  // entry" and silently demand the maximum 8% haircut on any name the verifier never scored — the
  // opposite of failing safe. A missing verdict must leave the model's zone exactly as it was.
  if (entryQuality == null || entryQuality === '') return 0;
  const q = +entryQuality;
  if (!Number.isFinite(q)) return 0;
  // ABSENT IS NOT ZERO, again — the same trap as the entryQuality guard above, and it bites harder here.
  // `+null` and `+''` both coerce to 0 and Number.isFinite(0) is TRUE, so a naive finite-check would set
  // the cohort bar to 0 whenever none was supplied: every name would then read as "better than the
  // cohort" and NO zone would ever be tightened — the guard silently disabled rather than falling back.
  const ref = (bar == null || bar === '' || !Number.isFinite(+bar)) ? AG_ENTRY_Q_OK : +bar;
  // relative: how much worse than the cohort is this entry?
  const rel = Math.max(0, ref - q) * AG_ENTRY_Q_STEP;
  // absolute backstop: a genuinely chased entry is tightened even if all its peers are equally chased
  const abs = q <= AG_ENTRY_Q_FLOOR ? (AG_ENTRY_Q_FLOOR - Math.max(0, q) + 1) * AG_ENTRY_Q_STEP : 0;
  return Math.min(AG_ENTRY_Q_MAX, Math.max(rel, abs));
}

// Same first-two-numbers convention agentic-deploy's entryBounds() parses, so one rewrite reaches the
// planner, the Plan tab and the Agentic card alike. Returns the name unchanged when nothing applies.
export function tightenEntryByQuality(name, entryQuality, opts = {}) {
  const px = +(name && name.px);
  const disc = entryDiscountFor(entryQuality, opts.bar);
  if (!(px > 0) || !disc) return name;
  if (opts.exempt) return name;                                   // guard (c)
  const m = String(name.entry || '').replace(/,/g, '').match(/\d+(\.\d+)?/g);
  const modelLo = m && m[0] != null ? +m[0] : null;
  const modelHi = m && m[1] != null ? +m[1] : modelLo;
  const cap = +(px * (1 - disc)).toFixed(2);
  if (modelHi != null && modelHi <= cap) return name;              // guard (d) — already stricter
  // Keep the model's band WIDTH where we can, so the floor stays a real support level rather than a
  // number pinned mechanically under the ceiling.
  const width = (modelLo != null && modelHi != null && modelHi > modelLo) ? (modelHi - modelLo) : cap * 0.04;
  const lo = +Math.max(0.01, cap - width).toFixed(2);
  return {
    ...name,
    entry: `$${lo}-$${cap} (entry-quality ${entryQuality}/10 vs cohort ${opts.bar ?? AG_ENTRY_Q_OK} → ceiling held ${(disc * 100).toFixed(1)}% under the $${px.toFixed(2)} spot; was ${name.entry || 'unset'})`,
    entryTightened: { from: modelHi, to: cap, discountPct: +(disc * 100).toFixed(1), entryQuality: +entryQuality, bar: opts.bar ?? null },
  };
}

export function finalizeTarget(allocation, meta = {}) {
  const picks = (allocation && (allocation.picks || allocation.names)) || [];
  if (!Array.isArray(picks) || !picks.length) throw new Error('INVALID_TARGET: allocation is empty');
  const seenPicks = new Set();
  for (const p of picks) {
    const t = String(p?.ticker || '').trim().toUpperCase();
    if (!t || seenPicks.has(t) || typeof p.weightPct !== 'number' || !Number.isFinite(p.weightPct) || p.weightPct <= 0)
      throw new Error('INVALID_TARGET: missing/duplicate ticker or non-positive/non-finite weight');
    seenPicks.add(t);
    const verdict = (meta.verdicts || []).find(v => String(v.t || v.ticker).toUpperCase() === t);
    if (verdict && (verdict.businessOk === false || (verdict.rec || verdict.recommendation) === 'avoid'))
      throw new Error(`INVALID_TARGET: ${t} failed the business verifier and cannot be allocated`);
  }
  const uni = Object.fromEntries((meta.universe || []).map((u) => [String(u.t || u.ticker).toUpperCase(), u]));
  // carry price/52wk range into each name so riskweights can compute a vol proxy
  const named = picks.filter((p) => p && p.ticker).map((p) => {
    const sym = String(p.ticker).toUpperCase();
    const u = uni[sym] || {};
    return {
      ticker: sym,
      sector: p.sector || u.sec || '',
      weightPct: +p.weightPct || 0,
      entry: p.entry || p.entryZone || '',
      stop: p.stop != null ? +p.stop : null,
      target: p.target != null ? +p.target : null,
      thesis: p.thesis || '',
      px: p.px ?? u.px, hi: p.hi ?? u.hi, lo: p.lo ?? u.lo,
    };
  });
  // ── GOLD SLEEVE, INJECTED STRUCTURALLY (2026-08-25) ────────────────────────────────────────────────
  // Added here rather than asked of the synthesis, for the same reason SPY is handed to it as ballast
  // ("add it, not a survivor"): the sleeves score quality/growth/catalyst, all of which are meaningless
  // for a bullion trust, so gold takes the "no data" 5.0 on three of five and tops out at a 5.72
  // composite against a ~6.8 marginal finalist. It CANNOT be selected by the research no matter how
  // sound the idea — so a mandate dial places it and `riskAdjustWeights` sizes it into the 5-10% band.
  // Never overrides a gold vehicle the allocation already contains; `meta.diversifierMin: 0` disables.
  const divMin = meta.diversifierMin != null ? +meta.diversifierMin : AG_DIVERSIFIER_MIN;
  // Set ONLY when this block actually appends a vehicle. The `method` note below keys on this flag, not on
  // gold merely being PRESENT — with the floor at 0 (Mandate A) a GLDM row can still reach the target as a
  // phase-out retention, and the first Mandate A target (2026-09-09) falsely claimed a sleeve had been
  // "added structurally" for exactly that reason.
  let injectedGold = false;
  if (divMin > 0 && !named.some((n) => isDiversifier(n.ticker))) {
    injectedGold = true;
    const sym = meta.diversifierSym || DIVERSIFIER_SYMS[0];   // GLDM — same spot gold as GLD, ~1/4 the fee
    const gpx = +((uni[sym] || {}).px) || 0;
    // Inject the weight that survives normalization, not the floor itself. The allocation already sums to
    // ~100, so appending exactly `divMin` and then re-normalizing lands BELOW the floor every time
    // (5 → 5/105 → 4.76%). Solve for g such that g/(S+g) = divMin/100.
    const sumNamed = named.reduce((a, n) => a + (+n.weightPct || 0), 0) || 100;
    const injectAt = +(divMin * sumNamed / Math.max(1e-6, 100 - divMin)).toFixed(4);
    named.push({
      ticker: sym,
      sector: 'Diversifier',
      weightPct: injectAt,
      // A core hold, banded wide like SPY: this is a correlation position, not a timing one, and the
      // entry-quality tightening cannot touch it anyway (no verdict ⇒ no discount).
      entry: gpx > 0 ? `$${(gpx * 0.94).toFixed(2)}-$${(gpx * 1.03).toFixed(2)} (core hold — buy at market)` : 'core hold — buy at market',
      stop: gpx > 0 ? +(gpx * 0.82).toFixed(2) : null,
      target: gpx > 0 ? +(gpx * 1.25).toFixed(2) : null,
      thesis: 'Gold diversifier (mandate sleeve, not a research pick). The book\'s only non-equity holding and its only NON-CORRELATED one: the defensive floor buys staples/pharma, which still fall in a drawdown (~0.5-0.7 correlation to SPY), and the drawdown breaker only acts after the book is already down 8%. Sized by mandate between the 5% floor and 10% ceiling, never by the composite — the research sleeves cannot score bullion.',
      px: gpx || undefined, hi: (uni[sym] || {}).hi, lo: (uni[sym] || {}).lo,
    });
  }

  // Two-strike phase-out (churn governor — see the header note). Runs BEFORE riskAdjustWeights so the
  // retained names participate in the renormalization and the caps hold over the whole book.
  const prior = (meta.prior && Array.isArray(meta.prior.names)) ? meta.prior : null;
  const heldSet = Array.isArray(meta.held) ? new Set(meta.held.map((s) => String(s).toUpperCase())) : null;
  const verdictMap = Object.fromEntries((meta.verdicts || [])
    .map((v) => [String(v.t || v.ticker || '').toUpperCase(), v]));
  const dropped = [];
  const phaseOuts = [];
  const asOfStr = meta.asOf || etDate();
  if (prior) {
    const newSyms = new Set(named.map((n) => n.ticker));
    for (const p of prior.names) {
      if (!p || !p.ticker) continue;
      const sym = String(p.ticker).toUpperCase();
      if (newSyms.has(sym)) continue;
      if (heldSet && !heldSet.has(sym)) { dropped.push({ ticker: sym, reason: 'not-held', since: asOfStr }); continue; }
      const v = verdictMap[sym];
      const rec = String((v && (v.rec || v.recommendation)) || '').toLowerCase();
      if (v && (v.businessOk === false || rec === 'avoid')) {
        dropped.push({ ticker: sym, reason: 'business-broken', detail: (v.risk || v.biggestRisk || ''), since: asOfStr });
        continue;
      }
      // Finalization retries are not a second research observation. Keep the first
      // strike on a same-date rebuild; explicit broken-business verdicts above
      // still take precedence. A later dated research target may complete it.
      if (p.phaseOut && prior.asOf === asOfStr) {
        phaseOuts.push({ ...p, ticker: sym,
          px: p.px ?? uni[sym]?.px, hi: p.hi ?? uni[sym]?.hi, lo: p.lo ?? uni[sym]?.lo });
        continue;
      }
      if (p.phaseOut) { dropped.push({ ticker: sym, reason: 'phase-out-complete', detail: 'absent from two consecutive research targets', since: asOfStr }); continue; }
      phaseOuts.push({
        ticker: sym, sector: p.sector || '', weightPct: +p.weightPct || 0,
        entry: p.entry || '', stop: p.stop != null ? +p.stop : null, target: p.target != null ? +p.target : null,
        phaseOut: true,
        thesis: `PHASE-OUT (churn governor) — dropped by the ${meta.asOf || 'latest'} research but held one more cycle at its prior weight: exits on the NEXT refresh unless re-included; no new money goes in meanwhile. Was: ${p.thesis || '(no prior thesis)'}`,
        px: p.px ?? (uni[sym] && uni[sym].px), hi: p.hi ?? (uni[sym] && uni[sym].hi), lo: p.lo ?? (uni[sym] && uni[sym].lo),
      });
    }
    // CARRY FORWARD THE PRIOR DROP RECORDS (2026-08-25) — the loop above can only detect a drop by
    // comparing against `prior.names`, so re-running finalize against its OWN output ERASES the record:
    // the second run's prior already lacks the dropped name, nothing is "missing", and `dropped` comes
    // back empty. That is not hypothetical — it happened on 2026-08-25, when three finalize runs landed
    // the same day (research refresh → entry bands → gold sleeve) and the JPM/GE `phase-out-complete`
    // entries written by the first were overwritten by the second and third. Benign that day (the reason
    // was phase-out, and min-hold binds either way), but `business-broken` is the ONE reason that unlocks
    // the planner's 14-day min-hold — silently losing it would strand a broken thesis in the book for
    // two more weeks. So a prior record survives while it is still true: the name is still absent from
    // the target, still held (when we're told what's held), and the record hasn't aged out.
    const seen = new Set(dropped.map((d) => d.ticker));
    for (const d of (prior.dropped || [])) {
      if (!d || !d.ticker) continue;
      const sym = String(d.ticker).toUpperCase();
      if (seen.has(sym) || newSyms.has(sym)) continue;            // re-included, or freshly re-detected
      if (heldSet && !heldSet.has(sym)) continue;                 // already exited — the record is spent
      const since = d.since || prior.asOf || null;
      if (since && daysBetween(since, asOfStr) > DROP_RETENTION_DAYS) continue;
      dropped.push({ ...d, ticker: sym, since, carried: true });
      seen.add(sym);
    }
  }
  // DEFENSIVE FLOOR (v124) — see the header note above DEFENSIVE_CLUSTERS in riskweights.mjs. The
  // synthesis prompt asks the research for defensive weight; this is the deterministic guarantee, exactly
  // as the cluster/vol caps are. meta.defensiveMin overrides the mandate dial (0 disables it).
  const defensiveMin = meta.defensiveMin != null ? +meta.defensiveMin : AG_DEFENSIVE_MIN;
  // Use the SAME policy for construction and validation. The previous post-construction-only limit
  // rejected feasible research after cluster trimming had redirected excess weight into SPY.
  const indexPolicy = meta.researchVersion === 'evidence-v1' ? { indexMaxPct: AG_INDEX_MAX } : {};
  const adj = riskAdjustWeights([...named, ...phaseOuts], { defensiveMin, diversifierMin: divMin, ...indexPolicy });
  // ATTRIBUTION (v95): tag each name with the sleeves that actually earned it a slot, derived
  // DETERMINISTICALLY from the workflow's sleeve scores rather than trusted from the model's prose. This
  // is what lets the Rebalance Log eventually answer "is the flow sleeve earning its weight?" — and
  // therefore what makes adding a new sleeve reversible instead of permanent. Pass meta.ranked (the
  // workflow's `ranking` array); omit it and names simply carry no drivers.
  const rankMap = Object.fromEntries((meta.ranked || [])
    .map((r) => [String(r.t || r.ticker).toUpperCase(), r]));
  const SLEEVE_KEYS = { m: 'momentum', q: 'quality', g: 'growth', c: 'catalyst', v: 'valuation', f: 'flow' };
  const driversFor = (sym) => {
    const r = rankMap[sym];
    if (!r) return null;
    const hits = Object.entries(SLEEVE_KEYS)
      .filter(([k]) => Number.isFinite(r[k]) && r[k] >= DRIVER_THRESHOLD)
      .sort((a, b) => r[b[0]] - r[a[0]])
      .map(([, name]) => name);
    return hits.length ? hits : null;
  };
  // strip the vol-proxy helper fields from the committed target
  // Entry bands, derived from the adversarial verdict (see the block above). Applied AFTER
  // riskAdjustWeights so `isDefensive` reflects the final, capped book — the exemption has to know
  // which names actually carry the floor, not which ones were proposed to.
  // The bar is the COHORT MEDIAN over the verdicts that actually scored an entry (Mandate A) — so a name
  // is tightened for being a worse entry than its peers, never for the whole tape being rich. Computed
  // over ALL verdicts rather than just the surviving names: the cohort is what the verifier saw.
  const entryBar = cohortEntryBar(Object.values(verdictMap || {}));
  const tightened = [];
  const withBands = adj.names.map((n) => {
    const v = verdictMap[n.ticker];
    if (!v) return n;
    // The exemption is conditional on the floor being ACTIVE. It exists because deferred weight parks in
    // VTI (100% equity beta), so deferring the book's mandated ballast would swap stabilizers for beta at
    // the worst moment. Under Mandate A the floor is 0 — a defensive name in the target is there on
    // MERIT, not as mandated ballast, so there is no stabilizer to protect and it should face the same
    // entry discipline as any other pick. Restoring the floor restores the exemption automatically.
    const out = tightenEntryByQuality(n, v.entryQuality, { exempt: defensiveMin > 0 && isDefensive(n), bar: entryBar });
    if (out.entryTightened) tightened.push(`${n.ticker} entry ceiling ${out.entryTightened.from ?? '—'} → ${out.entryTightened.to} (entryQuality ${out.entryTightened.entryQuality}/10 vs cohort median ${entryBar ?? AG_ENTRY_Q_OK}, ${out.entryTightened.discountPct}% under spot)`);
    return out;
  });
  const names = withBands.map(({ px, hi, lo, ...rest }) => {
    const d = driversFor(rest.ticker);
    const cap = INDEX_SYMS.includes(rest.ticker) ? (indexPolicy.indexMaxPct ?? 100) : isDiversifier(rest.ticker) ? AG_DIVERSIFIER_MAX
      : volScaledCap({px,hi,lo});
    return { ...rest, singleNameCapPct: cap, ...(d ? {drivers:d} : {}) };
  });
  const out = {
    asOf: meta.asOf || etDate(),
    account: meta.account || 'AGENTIC',
    book: meta.book != null ? Math.round(meta.book) : null,
    driftTriggerPp: meta.driftTriggerPp != null ? meta.driftTriggerPp : 5,
    names,
    // What ballast the book actually carries, and against what floor. Emitted so the shortfall is visible
    // on the Plan tab and in the run log rather than only inside a `method` string nobody re-reads.
    defensive: adj.defensive,
    // Gold sits on its own axis — not an equity, no sector exposure, its own floor (it fails the
    // equity-calibrated defensive vol gate at ~0.47 range/price, and loosening that gate to admit it
    // would also re-admit LLY at 0.48 — the bug fixed earlier the same day).
    diversifier: adj.diversifier,
    // Why prior names left the target — the deploy planner reads 'business-broken' entries to unlock
    // its min-hold (a broken thesis exits regardless of position age). Only present when a prior
    // target was supplied, so pre-governor callers see an unchanged shape.
    ...(prior ? { dropped } : {}),
  };
  out.researchSummary = meta.method || allocation.summary || '';
  out.adjustments = adj.notes;
  out.construction = targetFacts(out);
  out.method = finalTargetExplanation(out)
    + ' | risk-adjusted (finalize-target.mjs: hard correlation-cluster + vol-scaled caps)'
    + (adj.notes.length ? ' | ' + adj.notes.join(' | ') : '')
    + (phaseOuts.length ? ` | phase-out retained: ${phaseOuts.map(n => n.ticker).join(', ')}` : '')
    + (injectedGold ? ` | ${adj.diversifier.direct.toFixed(1)}% gold diversifier added structurally` : '')
    + (entryBar != null ? ` | entry bands measured against the COHORT MEDIAN entryQuality ${entryBar}` : '');
  out.modelVersion = meta.researchVersion === 'evidence-v1' ? MODEL_VERSION : 'legacy-unversioned';
  out.mandateVersion = MANDATE_VERSION;
  out.riskVersion = RISK_VERSION;
  out.factorWeights = { ...FACTOR_WEIGHTS };
  out.universeVersion = stableHash((meta.universe || []).map(u => ({ticker:u.t || u.ticker, sector:u.sec || u.sector})).sort((a,b) => a.ticker.localeCompare(b.ticker)));
  out.research = meta.research || { coverage: null, status: 'not-recorded' };
  out.riskSettings = { ...indexPolicy, singleNameCaps: Object.fromEntries(names.map(n => [n.ticker,n.singleNameCapPct])), lookThroughEnforced: false };
  out.targetId = targetIdentity(out);
  assertTarget(out);
  out.construction = targetFacts(out);
  return { target: out, notes: adj.notes, entryBands: tightened, diversifier: adj.diversifier, clusters: adj.clusters, defensive: adj.defensive, phaseOuts: phaseOuts.map((p) => p.ticker), dropped };
}

// --- CLI ---
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const _ovIdx = args.indexOf('--owner-override-stale');
  const _wvIdx = args.indexOf('--owner-override-names');
  const file = args.find((a, i) => !a.startsWith('--') && (_ovIdx < 0 || i !== _ovIdx + 1) && (_wvIdx < 0 || i !== _wvIdx + 1));
  const flag = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
  if (!file || !existsSync(file)) { console.error('usage: node producer/finalize-target.mjs <raw-allocation.json> [--book N] [--asOf YYYY-MM-DD] [--held SYM,SYM,…] [--no-prior] [--spy PRICE] [--owner-override-stale "<note>" [--owner-override-names SYM,SYM]] [--write]'); process.exit(1); }
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const allocation = raw.allocation || raw; // accept the whole workflow return or just .allocation
  // CHURN GOVERNOR: the committed target IS the prior by definition — read it unless told not to.
  // --held scopes retention to what the account actually holds (pass ••••3900's current tickers);
  // without it every prior name is churn-protected, which fails safe (extra retention, never an
  // extra exit) — the planner refuses to BUY a phaseOut name, so an unheld retained name is inert.
  let prior = null;
  if (!args.includes('--no-prior')) {
    try { const pf = join(__dirname, 'agentic-target.json'); if (existsSync(pf)) prior = JSON.parse(readFileSync(pf, 'utf8')); } catch { prior = null; }
  }
  const heldArg = flag('held');
  let research = assessResearch(raw, flag('asOf', etDate())); // quality/growth: 120 days, or raw.reportDates (report-date rule)
  if (research.reportDateRule) console.log('REPORT_DATE_RULE: older quarter still current until the next report —',
    Object.entries(research.reportDateRule).map(([t, r]) => `${t} (quarter ${r.quarterEnd}, next report ${r.nextReport})`).join(', '));
  // One-time owner override of the stale-share hold only (never default on; held/prior stale names still block).
  const overrideNote = _ovIdx >= 0 ? String(args[_ovIdx + 1] || '').trim() : null;
  if (_ovIdx >= 0 && (!overrideNote || overrideNote.startsWith('--'))) { console.error('--owner-override-stale needs a non-empty note'); process.exit(1); }
  // FIX A: hold gap-ridden research BEFORE anything is built or written. The committed target is read
  // directly (not via --no-prior) so its names are protected either way.
  let committedForGate = prior;
  try { const cf = join(__dirname, 'agentic-target.json'); if (existsSync(cf)) committedForGate = JSON.parse(readFileSync(cf, 'utf8')); } catch { /* keep prior */ }
  const gate = staleFeedGate(research, { held: heldArg ? heldArg.split(',').map((s) => s.trim()).filter(Boolean) : null, prior: committedForGate, ownerOverride: _ovIdx >= 0,
    waiveNames: _ovIdx >= 0 && _wvIdx >= 0 ? String(args[_wvIdx + 1] || '').split(',').map((s) => s.trim()).filter(Boolean) : [] });
  if (gate.overridden) {
    research = { ...research, ownerOverride: { asOf: flag('asOf', etDate()), note: overrideNote, waived: 'stale-share', staleShare: gate.pct, staleTickers: gate.stale, waivedPriorNames: gate.waived } };
    console.log(`STALE_OVERRIDE: ${gate.pct}% stale (${gate.stale.join(', ')}) — owner-approved one-time run`);
  }
  if (gate.blocked) { console.error(gate.message); process.exit(3); }
  if (args.includes('--write') && research.errors.length) throw new Error('RESEARCH_INCOMPLETE: ' + research.errors.join('; '));
  const { target, notes, clusters, defensive, diversifier, phaseOuts, dropped, entryBands } = finalizeTarget(allocation, {
    book: flag('book') != null ? +flag('book') : (allocation.book || null),
    asOf: flag('asOf'),
    ranked: raw.ranking || null,   // present when fed the whole workflow return → enables `drivers`
    // Same array doubles as the universe: it carries px/hi/lo, which the vol gate NEEDS. Without this
    // the gate cannot bind — volProxy falls back to the neutral REF_RANGE and every defensive-cluster
    // name passes regardless of how wide it trades, which is the one failure the gate exists to stop.
    universe: raw.universe || raw.ranking || null,
    prior,
    held: heldArg ? heldArg.split(',').map((s) => s.trim()).filter(Boolean) : null,
    verdicts: raw.verdicts || null, // the workflow return's adversarial verdicts → business-broken drops
    researchVersion: raw.researchVersion,
    research,
  });
  console.log('risk-adjust notes:', notes.length ? notes.join('\n  ') : '(none — allocation already within caps)');
  console.log('cluster weights:', JSON.stringify(clusters));
  console.log('defensive:', `${defensive.total.toFixed(1)}% (${defensive.direct.toFixed(1)}% direct + ${defensive.lookThrough.toFixed(1)}% via index) vs a ${defensive.floor}% floor`
    + (defensive.shortfall > 0.5 ? `  ⚠️  SHORT ${defensive.shortfall.toFixed(1)}pp` : '  ✅'));
  console.log('entry bands:', entryBands.length ? '\n  ' + entryBands.join('\n  ') : '(none tightened — all entries fair or better, or defensive-exempt)');
  console.log('diversifier:', `${diversifier.direct.toFixed(1)}% gold vs a ${diversifier.floor}% floor`
    + (diversifier.shortfall > 0.5 ? `  ⚠️  SHORT ${diversifier.shortfall.toFixed(1)}pp` : '  ✅'));
  if (phaseOuts.length) console.log('phase-out retained (strike 1):', phaseOuts.join(', '));
  if (dropped.length) console.log('dropped:', dropped.map((d) => `${d.ticker} (${d.reason})`).join(', '));
  console.log(JSON.stringify(target, null, 2));
  if (args.includes('--write')) {
    // Momentum-off PAPER shadow (momentum-shadow.mjs): a research log stored on the target as
    // `momentumShadow`, carried forward from the committed file (read here directly so --no-prior cannot
    // drop history). Outside targetIdentity; nothing allocates from it. Wrapped so it can never fail a
    // refresh — on any error the committed log is kept as it was.
    let committedShadow = null;
    try {
      const cf = join(__dirname, 'agentic-target.json');
      const committed = existsSync(cf) ? JSON.parse(readFileSync(cf, 'utf8')) : null;
      committedShadow = committed?.momentumShadow || null;
      const { nextShadow } = await import('./momentum-shadow.mjs');
      const shadow = nextShadow(committed, raw.ranking || null, { asOf: target.asOf, spyAt: flag('spy') != null ? +flag('spy') : null });
      target.momentumShadow = shadow.momentumShadow;
      console.log(shadow.added
        ? `momentum-off paper shadow recorded for ${target.asOf}: ${shadow.cohort.onlyNoMomentum.length} of ${shadow.cohort.n} names differ (in without momentum: ${shadow.cohort.onlyNoMomentum.join(', ') || 'none'}; out: ${shadow.cohort.onlyLive.join(', ') || 'none'})`
        : `momentum-off paper shadow: nothing recorded (${shadow.cohort ? 'cohort for this asOf already frozen' : 'no usable ranking'})`);
    } catch (error) {
      if (committedShadow) target.momentumShadow = committedShadow;
      console.warn('momentum-off paper shadow skipped:', error.message);
    }
    mkdirSync(join(__dirname, 'raw'), { recursive: true });
    const tmp = join(__dirname, 'raw', 'agentic-target.candidate.json');
    // Validate before touching the canonical file. A rejected candidate leaves it byte-for-byte intact.
    assertTarget(target);
    writeFileSync(tmp, JSON.stringify(target, null, 2) + '\n');
    renameSync(tmp, join(__dirname, 'agentic-target.json'));
    console.log('→ wrote producer/agentic-target.json');
  }
}
