// Recorded account-equity history — the ONE place that knows how a self-funded account's real,
// deposit-immune return is recorded. Pure + unit-tested.
//
// WHY THIS EXISTS. Robinhood publishes no account-equity-history endpoint, so an account's actual
// return cannot be backfilled — it can only be RECORDED FORWARD, one point per day, from the day the
// producer starts looking. And it exposes no transfers feed either, so a deposit is indistinguishable
// from profit unless we infer it: a $1,000 → $3,500 funding jump otherwise reads as a bogus +250%
// (the bug that prompted the agentic version of this in v92).
//
// THE INFERENCE. A deposit lands in cash without a matching position change; price moves and internal
// buys/sells do not. So
//     flow ≈ ΔEquity − Σ(priorQty × price move)
// Internal buys and sells net to ~0 (cash out, shares in), and a gap where quantities didn't change
// is exact. Only moves past a noise floor count as a flow, so ordinary P&L and rounding don't
// register. The running total is stored as `cumFlow` on each point; the consumer chains per-step
// returns with those deltas neutralized, giving a time-weighted return.
//
// THE PRICE-MOVE SUM WAS THE WEAK LINK, AND IT IS NO LONGER THE PRIMARY (2026-08-30). `equity` comes
// from the broker's `total_value` but the position prices come from `data.quotes`, and the two are
// sampled on DIFFERENT CLOCKS — quotes carry forward per-symbol (v88), so a pre-market run reuses last
// night's prices while `total_value` already reflects the broker's live marks. The difference has
// nowhere to go but `flow`. Traced in git on the real book: on 2026-08-28 at 05:07 ET the quotes were
// byte-identical to the prior evening while total_value had fallen $1,427 → a phantom WITHDRAWAL of
// $1,427.20; at 14:39 the quotes caught up and re-booked a move total_value had already absorbed → a
// phantom DEPOSIT of $1,227.55. Cash never moved once all day. The owner confirmed no transfers.
// (Account figures in these comments are made up. The arithmetic and the percentages hold.)
//
// So the primary inference is now `inferCashFlow`:
//     flow = Δcash + Σ(Δqty × px) − extraPnl
// External money must land in CASH, and an internal trade moves cash and position value in opposite
// directions by the same amount — so those two terms cancel a trade exactly and leave a transfer
// standing. Prices enter ONLY through the Δqty term, which is zero on the overwhelming majority of
// runs, making the whole thing immune to stale quotes. It is also EXACT when nothing traded, where the
// old formula was merely approximate. `inferFlow` is kept as the documented fallback for a snapshot
// with no recorded cash (pre-v119) — falling back cannot be a regression, it is the old behaviour.
//
// Two correction terms sit alongside it, both P&L the price-move sum structurally cannot see:
// the options book's mark change, and `derivativesRealized` — prediction-market / futures
// settlements, which pay into cash from sleeves OUTSIDE total_value and so are shaped exactly like
// a transfer. Anything the inference cannot attribute becomes a phantom deposit or withdrawal, and
// the consumer's return is deposit-IMMUNE, so a phantom silently deletes (or invents) real return.
//
// USED BY BOTH ACCOUNTS. The agentic book (••••3900) and the self-directed book (••••0741) record
// the same shape through the same code, so the two YTD figures cannot drift apart in their math —
// only in their inputs. On a MARGIN account, `equity` must be the account's own equity
// (`total_value`), never gross long market value: `equity_value` omits the loan, and dividing by it
// understates every return by exactly the leverage factor (see CLAUDE.md v116).

import { unwrapPnl, isDerivativeTrade } from './realizedpnl.mjs';

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

export const HISTORY_CAP = 260;          // ~1 trading year
export const FLOW_FLOOR_ABS = 40;        // $ — below this it's rounding, not a transfer
export const FLOW_FLOOR_PCT = 0.08;      // …or 8% of the prior equity, whichever is larger

/* The noise floor scales with the book so a small account isn't spammed by ordinary P&L, but it is
   also CAPPED in absolute terms: at 8% a $60k book would need a $4,800 move before a transfer
   registered, which is larger than most real deposits. Past FLOW_FLOOR_CAP the percentage term
   stops growing. */
export const FLOW_FLOOR_CAP = 750;

export function flowThreshold(priorEquity) {
  const pct = FLOW_FLOOR_PCT * Math.max(0, priorEquity || 0);
  return Math.max(FLOW_FLOOR_ABS, Math.min(pct, FLOW_FLOOR_CAP));
}

/* THE CASH PATH DOES NOT NEED THE PRICE-NOISE FLOOR (2026-10-20). `flowThreshold` was sized for the
   legacy quote-priced inference, where ordinary P&L leaks into the flow term. `inferCashFlow` has no
   P&L term at all — prices enter only through traded quantity — so on a cash-positive, option-free
   book the residual is a transfer to the cent. Holding it to 8% of equity zeroed a real $375
   withdrawal from ••••3900 on 2026-10-09 (cash 379.24 → 4.24, every position unchanged), which the
   deposit-immune return then read as a −4.2% day while SPY rose — and that one phantom loss was the
   whole of the −5.4pp relative drawdown that paused deployment. The low floor applies only where
   cash really is exact: no option exposure on either side (premium is a cash move the formula does
   not net), no derivatives sleeve on either side (buying or settling an event contract moves cash
   across the perimeter with no position to explain it), and no margin loan on either side (interest
   posts to cash). Everything else keeps the scaled floor, so the self-directed book's behaviour is
   unchanged. */
export function cashFlowThreshold({ priorEquity, priorCash, cash, optionsValue, priorOptionsValue,
                                    sleeveValue, priorSleeveValue } = {}) {
  const opt = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) > 0.005;
  const exact = !opt(optionsValue) && !opt(priorOptionsValue) && !opt(sleeveValue) && !opt(priorSleeveValue)
    && typeof cash === 'number' && cash >= 0 && typeof priorCash === 'number' && priorCash >= 0;
  return exact ? FLOW_FLOOR_ABS : flowThreshold(priorEquity);
}

/* THE MEASURED PERIMETER (2026-09-10). Sleeves that are not part of the brokerage account —
   prediction markets, futures, crypto — are held by separate legal entities, and the whole
   `derivativesRealized` treatment below depends on them sitting OUTSIDE the equity we record.
   `total_value` cannot be trusted to express that: on 2026-09-10 it demonstrably INCLUDED the
   event-contract sleeve (see the derivativesRealized docstring for the arithmetic).

   `equity_value + options_value + cash` is the brokerage book under BOTH readings — it equals
   `total_value − sleeves` when the broker folds them in, and equals `total_value` when it doesn't —
   so computing it from the components removes the dependency on which convention is in force
   rather than detecting it.

   `residual` is the invariant, and it is checked against REALITY rather than restating the model:
   whatever `total_value` carries beyond the brokerage book should be exactly the sleeves we know
   about. A non-zero residual means a bucket exists that this function has never heard of, and the
   recorded equity is therefore wrong — so it is surfaced (build-data warns, alerts.mjs pushes)
   instead of drifting silently. `mutual_funds_value` / `fixed_income_value` are deliberately NOT
   listed: they are brokerage-held securities, so if they ever go non-zero they belong INSIDE the
   measured book, and the residual is how we find out where the broker actually puts them.

   FAILS BACK to `total_value` when ANY component is missing — never worse than the old behaviour, and
   the absent component is never read as a zero. That is not hypothetical: the Railway producer
   (`producer/railway/fetch_rh.py`) writes `{total_value, equity_value, cash, buying_power}` and NO
   `options_value`, so coercing a missing field to 0 would drop the whole options mark out of the
   basis on that path — silently, and only on the producer that is not usually live, which is the
   worst possible place for a silent divergence. `absent !== zero`, the same rule `finalize-target`
   learned about `entryQuality`. A real account always reports `options_value` (the agentic book,
   which holds no options, returns the string "0"), so requiring it costs the Claude path nothing. */
export const EXTERNAL_SLEEVE_KEYS = ['event_contracts_value', 'futures_value', 'crypto_value'];

export function brokerageEquity(portfolio) {
  const p = portfolio || {};
  const n = (k) => { const v = parseFloat(p[k] ?? ''); return Number.isFinite(v) ? v : null; };
  const total = n('total_value');
  const eq = n('equity_value'), cash = n('cash'), opt = n('options_value');
  if (eq == null || cash == null || opt == null) {
    // `sleeves: null`, not 0 — the caller must NOT stamp a sleeve value it could not compute, or a
    // later run on a complete payload would see the series as already on the brokerage basis and
    // skip the one-time perimeter shift it still owes.
    return { equity: total, sleeves: null, total, residual: null, basis: 'total' };
  }
  const equity = eq + opt + cash;
  const sleeves = EXTERNAL_SLEEVE_KEYS.reduce((a, k) => a + (n(k) ?? 0), 0);
  return {
    equity: +equity.toFixed(2),
    sleeves: +sleeves.toFixed(2),
    total,
    residual: total == null ? null : +(total - equity - sleeves).toFixed(2),
    basis: 'brokerage',
  };
}

/* Realized P&L on the DERIVATIVES sleeves — prediction markets (event contracts) and futures.

   WHY THIS TERM EXISTS. The MEASURED book is the brokerage account — `equity_value + options_value
   + cash`, which `brokerageEquity` above computes directly. Robinhood's derivatives sleeves
   (`event_contracts_value`, `futures_value`, `crypto_value`) are different legal entities
   (Robinhood Derivatives, LLC is a registered FCM; Robinhood Crypto, LLC) and sit OUTSIDE that
   figure by construction. So money moving between the brokerage account and a sleeve is an INTERNAL
   transfer the flow inference cannot see: buying a contract looks like a withdrawal, and a winning
   settlement paying into cash looks EXACTLY like a deposit — cash appears with no matching change in
   any equity position, which is the literal definition the inference keys on.

   THIS DOCSTRING USED TO SAY the sleeves sit outside `total_value`, "verified to 9 decimals on the
   live payload". That claim was never actually tested, and it is false (2026-09-10). The identity
   `total = equity + options + cash` is VACUOUS whenever the sleeve is empty, and it was checked
   moments after the 08-30 settlement CLOSED the position. Measured against a live OPEN position it
   fails by exactly the sleeve: 53620.41552084 − 68 − 27910.35 = 25642.06552084 against a
   `total_value` of 25930.81552084 — a residual of precisely the 288.75 in `event_contracts_value`.
   (Control, same run: the agentic account's sleeve is 0 and the identity holds to nine decimals,
   which is what made it look verified.) Nothing about Robinhood changed; the premise was wrong from
   the start. Hence `brokerageEquity`: deriving the basis from the COMPONENTS instead of reading it
   off `total_value` keeps this term correct whether or not the broker folds a sleeve into its
   headline number, so the question never has to be re-litigated.

   That is not academic. On 2026-08-30 a prediction-market position settled for $1,680 on a $345.35
   cost — $1,334.65 of real profit — into a book carrying $22,840.15 of equity. The noise floor at
   that size is the $750 cap, so the next run would have booked ~$1,305 of genuine trading profit as an
   inferred DEPOSIT, and the consumer's time-weighted return neutralizes deposits: ~5.7pp of real
   return erased, plus a phantom contribution the owner never made on the Account Performance card's
   💰 strip. A withdrawal-shaped loss fails the same way with the sign flipped, FLATTERING the return.

   THE DISCRIMINATOR IS A BLANK SYMBOL. `get_pnl_trade_history` covers prediction markets alongside
   equities, and the settlement row comes back with an EMPTY `symbol` and an EMPTY `side`:
     {"timestamp":"2026-08-30T22:31:15Z","symbol":"","side":"","quantity":"1680","price":"1",
      "realized_gain":"1334.65"}
   Every equity/option/crypto trade carries a ticker, so "no symbol" is the tell. (`lossesFromTrades`
   already skips these for the wash-sale ledger — it drops blank symbols AND gains — which is why the
   wash ledger was never affected by this.)

   THE WINDOW IS THE STEP, NOT THE SPAN. The producer fetches a 3-month history every run, but the
   inference differences ONE step, so only settlements between the prior snapshot and this one belong
   here. `since` is the prior snapshot's `asOf` (exclusive) and `until` is this one's (inclusive), so
   consecutive runs telescope and nothing is subtracted twice.

   WITHOUT A `since` IT ABSTAINS. Returning 0 leaves today's behaviour exactly; subtracting an
   unbounded three months in a single step would be far worse than the bug it is fixing.

   A buy in an EARLIER window leaves a residual equal to the cost basis (the cash left then, the
   payout arrives now), which is correct double-entry across the two steps: that earlier step saw the
   cost as its own small unexplained move. Only the P&L — the part that is genuinely the account's
   return — is removed from THIS step. */
export function derivativesRealized(raw, { since, until } = {}) {
  const t0 = since ? Date.parse(since) : NaN;
  if (!Number.isFinite(t0)) return 0;
  const t1 = until ? Date.parse(until) : NaN;
  const trades = (() => { const r = unwrapPnl(raw); return Array.isArray(r.trades) ? r.trades : []; })();
  let sum = 0;
  for (const t of trades) {
    if (!t) continue;
    if (!isDerivativeTrade(t)) continue;              // has a ticker ⇒ already modelled by the trade term
    const ts = Date.parse(String(t.timestamp || ''));
    if (!Number.isFinite(ts) || ts <= t0) continue;
    if (Number.isFinite(t1) && ts > t1) continue;
    const g = num(t.realized_gain);
    if (g == null) continue;
    sum += g;
  }
  return +sum.toFixed(2);
}

export const QTY_EPS = 1e-9;

/* PRIMARY flow inference (2026-08-30): `flow = Δcash + Σ(Δqty × px) − extraPnl`.

   Derivation. `total_value = equity_value + options_value + cash`, so
     flow = ΔTotal − stockPnL − optionPnL − extraPnl
   and `stockPnL = Δequity_value − netPurchases`, `optionPnL = Δoptions_value − netOptionPurchases`.
   Substituting, Δequity_value and Δoptions_value cancel out entirely and what survives is
   `Δcash + netPurchases − extraPnl`. Every mark-to-market term disappears — which is the whole point,
   because the marks were the part being sampled on the wrong clock.

   `netPurchases` is approximated as `Σ(Δqty × px)` at the current mark. That is the ONLY place a
   price enters, and it is multiplied by a quantity CHANGE, so it is exactly zero on any run where
   nothing traded — the overwhelming majority. On a run that did trade, the error is bounded by
   (execution − mark) × traded quantity, i.e. minutes of drift on the traded name. Compare the old
   formula, whose error was bounded by the price move of the ENTIRE BOOK whenever quotes went stale:
   ±$1,300/day on the live account, versus a book value of $22.8k.

   Returns `null` — meaning "I cannot tell, use the fallback" — rather than guessing when cash is
   missing on either side, or when a traded symbol cannot be priced at all. Never returns a value it
   had to invent an input for.

   KNOWN RESIDUAL, deliberately not modelled: option premium is a cash flow this does not net out
   (selling a call for $300 credit reads as +$300). The OLD formula had exactly the same blind spot —
   `Δoptions_value` cancels the mark but not the trade — so this is unchanged, not a regression, and
   it sits far below the noise floor for this book. Dividends and margin interest are the same shape
   and the same size. Modelling them needs an option-order and cash-activity feed we do not fetch. */
export function inferCashFlow({ priorCash, cash, priorPositions, positions, extraPnl } = {}) {
  if (typeof priorCash !== 'number' || typeof cash !== 'number') return null;
  if (!Number.isFinite(priorCash) || !Number.isFinite(cash)) return null;
  if (!Array.isArray(priorPositions) || !Array.isArray(positions)) return null;
  const idx = (arr) => new Map(arr.filter((p) => p && p.symbol).map((p) => [p.symbol, p]));
  const before = idx(priorPositions), after = idx(positions);
  let traded = 0;
  for (const sym of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(sym), b = after.get(sym);
    const dq = (num(b && b.qty) || 0) - (num(a && a.qty) || 0);
    if (!Number.isFinite(dq) || Math.abs(dq) < QTY_EPS) continue;
    const px = (b && b.px > 0) ? b.px : ((a && a.px > 0) ? a.px : 0);
    if (!(px > 0)) return null;          // a trade we cannot price ⇒ abstain, don't guess
    traded += dq * px;
  }
  const extra = (typeof extraPnl === 'number' && Number.isFinite(extraPnl)) ? extraPnl : 0;
  // Rounded like inferFlow's return: these are dollar figures, and leaving raw float residue
  // (a settlement cancelling to 6.8e-13 rather than 0) makes an exactly-cancelled trade look
  // like a flow to any caller that tests for truthiness rather than against the noise floor.
  return +(((cash - priorCash) + traded - extra).toFixed(2));
}

/* LEGACY / FALLBACK inference — used only when a snapshot carries no recorded `cash` (pre-v119).
   `inferCashFlow` above is the primary; this one is quote-priced and therefore vulnerable to the
   stale-quote skew described in the module header. Kept because falling back to the previous
   behaviour cannot itself be a regression.

   Net external cash flow (deposits − withdrawals) between two snapshots of the same account.
   Returns 0 when it can't tell, or when the move is inside the noise floor.

   `optionsValue`/`priorOptionsValue` are optional and matter only on the self-directed book, which
   is the one that trades options: `total_value = equity_value + options_value + cash`, so a short
   call's mark moving is P&L that the SHARE price-move sum cannot see. Left unsubtracted, a $300
   swing on a few contracts looks exactly like a $300 deposit. (Robinhood reports a short book's
   options_value as negative — it's a liability — which is handled for free by differencing.)

   `extraPnl` is P&L this account earned OUTSIDE every bucket the two terms above can see — today
   that is `derivativesRealized` (prediction markets / futures). It lands in `total_value` as cash
   with no position to explain it, so without this term it reads as a transfer. */
export function inferFlow(priorEquity, priorPositions, equity, positions, optionsValue, priorOptionsValue, extraPnl) {
  if (typeof priorEquity !== 'number' || typeof equity !== 'number') return 0;
  if (!Array.isArray(priorPositions)) return 0;
  const nowPx = Object.fromEntries((positions || []).map((p) => [p.symbol, p.px]));
  let priceMove = 0;
  for (const pp of priorPositions) {
    if (!pp || !pp.symbol || !(pp.qty > 0) || typeof pp.px !== 'number') continue;
    const np = nowPx[pp.symbol];
    const px1 = (typeof np === 'number' && np > 0) ? np : pp.px;
    priceMove += pp.qty * (px1 - pp.px);
  }
  const optMove = (typeof optionsValue === 'number' && typeof priorOptionsValue === 'number')
    ? (optionsValue - priorOptionsValue) : 0;
  const extra = (typeof extraPnl === 'number' && Number.isFinite(extraPnl)) ? extraPnl : 0;
  const flow = (equity - priorEquity) - priceMove - optMove - extra;
  return Math.abs(flow) >= flowThreshold(priorEquity) ? +flow.toFixed(2) : 0;
}

/* Append today's point. One point per UTC day, LATEST WINS (an intraday re-run overwrites rather
   than appending, so a 13-run day doesn't become 13 points). `cumFlow` carries forward from the last
   point that has one; points recorded before the field existed simply have none, and the consumer's
   implausible-jump fallback covers those.
   Returns { history, flow, cumFlow } — `flow` is this step's inferred transfer (0 = none detected),
   for logging. */
export function appendEquityPoint({ prev, day, equity, positions, priorEquity, priorPositions,
                                    optionsValue, priorOptionsValue, extraPnl, cash, priorCash,
                                    sleeveValue, preserveFrom }) {
  const eq = num(equity);
  const history = (Array.isArray(prev) ? prev : []).filter((e) => e && e.t);
  // Keep the existing rolling tail for every caller. Only the self-directed
  // history also pins its measurement window, at one recorded point per day.
  const retain = rows => preserveFrom
    ? rows.filter((e,i) => i >= rows.length - HISTORY_CAP || e.t >= preserveFrom)
    : rows.slice(-HISTORY_CAP);
  if (!(eq > 0) || !day) return { history: retain(history), flow: 0, cumFlow: null };
  const last = history.length ? history[history.length - 1] : null;
  const priorCum = (last && typeof last.cumFlow === 'number') ? last.cumFlow : 0;
  // Primary: the cash-based inference (immune to stale quotes). Falls back to the legacy quote-priced
  // formula only when this snapshot pair has no recorded cash, and to 0 when there is no prior point
  // at all — a first point can never be a transfer.
  let flow;
  const byCash = (typeof priorEquity === 'number')
    ? inferCashFlow({ priorCash, cash, priorPositions, positions, extraPnl }) : null;
  if (byCash != null) {
    flow = Math.abs(byCash) >= cashFlowThreshold({ priorEquity, priorCash, cash, optionsValue, priorOptionsValue,
                                         sleeveValue, priorSleeveValue: last ? last.sleeveValue : undefined })
      ? +byCash.toFixed(2) : 0;
  } else {
    flow = inferFlow(priorEquity, priorPositions, eq, positions, optionsValue, priorOptionsValue, extraPnl);
  }
  /* BASIS SHIFT (2026-09-10) — the one step where the perimeter itself moved. Points recorded before
     `brokerageEquity` carried `total_value`, which on this broker INCLUDES the derivatives sleeves;
     points after it carry the brokerage book alone. Differencing across that boundary would read the
     carve-out as a loss — $288.75 on a $27.0k book is −1.07%, permanently compounded into a series
     whose entire purpose is a deposit-immune return.

     It is booked as a FLOW, not smoothed away, because that is what it actually is: money that is
     still the owner's but has left the perimeter we measure — the same treatment a withdrawal gets,
     which is exactly how the settlement half of `derivativesRealized` already reasons. It is NOT
     subject to the noise floor: the floor exists to keep INFERRED transfers from firing on ordinary
     P&L, and this figure is read off the payload, not inferred.

     Self-disabling by construction: the trigger is the prior point lacking `sleeveValue`, and every
     point written from here on carries it (including a 0, so an account that later starts trading
     event contracts never re-fires — it was already on the brokerage basis). Known and accepted
     edge: if the sleeve settled to 0 between the last old-basis run and this one, the shift records
     0 while the true boundary was the prior mark. One-time, bounded by one position's value, and
     the alternative — carrying a per-account migration constant — is worse. `basisShift` is stamped
     on the point so the consumer's contributions strip does not list a perimeter change as a
     transfer the owner made. */
  let basisShift = 0;
  if (last && typeof sleeveValue === 'number' && Number.isFinite(sleeveValue)
      && typeof last.sleeveValue !== 'number' && Math.abs(sleeveValue) > 0.5) {
    basisShift = -(+sleeveValue.toFixed(2));
    flow = +(flow + basisShift).toFixed(2);
  }
  const cumFlow = flow ? +(priorCum + flow).toFixed(2) : priorCum;
  // The producer runs ~13x/day and each run REPLACES the day's point, so anything stamped on it has
  // to survive that replacement or it exists only until the next fire. `basisShift` is stamped when
  // the shift fires, but its cumFlow persists — so a replacement that dropped the flag would leave
  // the consumer listing the perimeter change as a transfer the owner made, from the second hourly
  // run onward. Carry it forward off the point being replaced.
  const sameDay = history.find((e) => e.t === day) || null;
  const out = history.filter((e) => e.t !== day);
  const point = { t: day, equity: +eq.toFixed(2), cumFlow };
  // Recorded so the NEXT run can difference it (raw/ is wiped every run — the snapshot is the only
  // place this can live). Omitted entirely on an account with no options book.
  if (typeof optionsValue === 'number') point.optionsValue = +optionsValue.toFixed(2);
  // Recorded on EVERY point from here on — its presence is what tells the next run the series is
  // already on the brokerage basis, so the shift above can never fire twice.
  if (typeof sleeveValue === 'number' && Number.isFinite(sleeveValue)) point.sleeveValue = +sleeveValue.toFixed(2);
  if (basisShift || (sameDay && sameDay.basisShift)) point.basisShift = true;
  out.push(point);
  out.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  return { history: retain(out), flow, cumFlow, basisShift: !!basisShift };
}
