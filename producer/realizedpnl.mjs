// producer/realizedpnl.mjs — PURE normalizers for Robinhood's realized P&L endpoints.
//
// WHY THIS EXISTS. The Income & Tax card's "Realized — YTD" tile used to read producer/realized.json,
// an OWNER-MAINTAINED figure typed in by hand from Robinhood's tax center. Two things were wrong with
// that: it went stale the moment a trade closed (it was carried forward run after run, so it froze at
// whatever was last typed), and it only ever described the MARGIN book — the agentic ••••3900 cash
// account's realized gains were nowhere in the dashboard at all.
//
// The Robinhood connector does expose the real thing (it just wasn't wired up):
//   • get_realized_pnl        → bucketed realized gain + trade counts for a window, per asset class.
//   • get_pnl_trade_history   → the individual closing trades with their realized gain/loss.
// The producer fetches both PER ACCOUNT; these helpers turn the raw payloads into the snapshot shapes.
//
// Everything here is pure (no I/O, no clock) so it can be unit-tested offline — realizedpnl.test.mjs.

import { isDeepStrictEqual } from 'node:util';
import { pnlExpiryCandidates } from './option-history.mjs';

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

// Unwrap the connector's envelope. Responses arrive as {data:{…}}, occasionally already unwrapped,
// and sometimes wrapped again by the agent's Write (a {result:…} / {structuredContent:…} shell) —
// accept all of them rather than making the fetch step's exact shape load-bearing.
export function unwrapPnl(raw) {
  let r = raw;
  for (let i = 0; i < 4 && r && typeof r === 'object'; i++) {
    if (r.data_points || r.trades) return r;
    if (r.data) { r = r.data; continue; }
    if (r.structuredContent) { r = r.structuredContent; continue; }
    if (r.result) { r = typeof r.result === 'string' ? safeParse(r.result) : r.result; continue; }
    break;
  }
  return r && typeof r === 'object' ? r : {};
}
function safeParse(s) { try { return JSON.parse(s); } catch { return {}; } }

// One get_realized_pnl response → { total, trades, window }. Buckets with a null realized_gain are
// TRANSFER-ONLY buckets (lots with no cost basis) — per the endpoint's own guidance they are "n/a",
// not $0, so they contribute nothing to either the sum or the trade count.
export function sumRealized(raw) {
  const r = unwrapPnl(raw);
  const pts = Array.isArray(r.data_points) ? r.data_points : [];
  let total = 0, trades = 0, seen = 0;
  for (const p of pts) {
    const g = num(p && p.realized_gain);
    if (g == null) continue;
    total += g; seen++;
    trades += Math.max(0, parseInt(p.number_of_trades, 10) || 0);
  }
  // total_returns is the endpoint's own window total — prefer it when present (it is authoritative and
  // avoids float drift across ~30 buckets); fall back to the bucket sum when the field is absent.
  const stated = num(r.total_returns);
  return {
    total: +(stated != null ? stated : total).toFixed(2),
    trades,
    window: r.window || null,
    buckets: seen,
  };
}

// Per-account realized, assembled from the two asset-class calls. `equity`/`options` are raw
// get_realized_pnl responses (either may be absent — an account with no options level has none).
export function accountRealized({ equity, options, label, mask } = {}) {
  const e = equity ? sumRealized(equity) : null;
  const o = options ? sumRealized(options) : null;
  const out = {
    label: label || null,
    mask: mask || null,
    equity: e ? e.total : null,
    options: o ? o.total : null,
    trades: (e ? e.trades : 0) + (o ? o.trades : 0),
  };
  out.total = +(((out.equity || 0) + (out.options || 0))).toFixed(2);
  out.window = (e && e.window) || (o && o.window) || null;
  return out;
}

// Combine the per-account blocks into the snapshot's data.realized. The TOP-LEVEL equity/options/total
// are ALL-ACCOUNT sums — a consumer that only knows the old flat shape then shows a correct combined
// number rather than a margin-only one — and `accounts` carries the per-account split the card renders.
export function buildRealized({ accounts = {}, year, asOf } = {}) {
  const keys = Object.keys(accounts).filter((k) => accounts[k]);
  const sum = (f) => {
    const vals = keys.map((k) => accounts[k][f]).filter((v) => v != null);
    return vals.length ? +vals.reduce((s, v) => s + v, 0).toFixed(2) : null;
  };
  const equity = sum('equity'), options = sum('options');
  return {
    year: year || null,
    asOf: asOf || null,
    source: 'robinhood',
    approx: false,          // broker-reported, not an average-cost estimate — the old owner figure was
    accounts,
    equity,
    options,
    total: +(((equity || 0) + (options || 0))).toFixed(2),
  };
}

// get_pnl_trade_history → the REAL dated realized losses for the wash-sale ledger.
//
// This replaces an inference that was demonstrably wrong. Without a trade feed, build-data used to
// reconstruct losses by diffing prior→fresh agentic positions ("a holding reduced while underwater =
// a realized loss, dated today"). Any run where the agentic fetch returned the WRONG account's
// positions makes the next correct fetch look like a mass liquidation — which is exactly what
// happened: five losses were booked on 2026-08-03 (LLY/NVDA/TSM/CIFR/IREN) for an account that had
// no closing trades that week and had never held three of those names. NVDA was then wash-sale
// blocked for 30 days off a loss that never occurred. Real closing trades can't drift like that.
//
// Returns [{ sym, date, realized, exitPx, account? }] for LOSSES only (realized_gain < 0) inside the
// window, most recent first, one entry per symbol+date (the largest loss wins a same-day duplicate).
//
// `account` tags which taxable account booked the loss ('agentic' | 'main'). The IRS wash-sale window
// is PER TAXPAYER, not per account — a loss realized in the self-directed margin book is disallowed by
// an agentic rebuy just the same. The ledger therefore merges BOTH taxable accounts' losses (the 2026
// NVDA case: the owner sold 35 NVDA at a −$431.76 loss in ••••0741 on Jul 29 and the agentic executor,
// whose ledger only read ••••3900's empty trade history, bought NVDA back on Aug 11 inside the window).
//
// DE-MINIMIS FLOOR (`WASH_MIN_LOSS`, owner-set $25 on 2026-09-03). A loss under the floor does not
// enter the ledger, so it blocks nothing. This ledger is a PRE-TRADE AVOIDANCE tool, not a tax
// record — Robinhood reports within-account wash sales on the 1099-B whatever this file says — and
// the cost of ignoring a trivial one is a timing difference on pennies, because a disallowed loss is
// not lost: it is added to the replacement shares' basis. The cost of HONOURING one is a real 30-day
// block on a real allocation. Live on 2026-09-03 that was a **$1.01** VTI loss deferring a $29.25
// VTI target buy to Oct 2 — and VTI is the parking vehicle, so its own park/release round trips
// manufacture exactly these pennies (−$1.01 on 09-02, −$0.24 on 08-27) and would keep the target's
// own 5% ballast allocation permanently gated.
//
// Two things about the floor are load-bearing. (a) It is applied to the symbol's TOTAL loss for the
// day, not per trade — a day of five −$20 clips is a −$100 loss and must still block, and testing
// each fill separately would wave it through. The stored `realized` stays the largest SINGLE loss
// (the v98 shape), so only what is FILTERED changed, not what is reported. (b) It cannot reach the
// Railway inference fallback, which has no `realized` field at all — an inferred entry has no known
// size, so it keeps blocking. That is the right way round: unknown magnitude must fail safe.
export const WASH_MIN_LOSS = 25;

// Both the evidence gate and the loss ledger consume exactly the same trade rows.
// A missing, incomplete or ambiguous object cannot certify a clean history.
export function readTradeHistory(raw, depth = 0) {
  if (depth >= 8 || raw == null || typeof raw !== 'object') return null;
  const x = Array.isArray(raw) ? {content:raw} : raw;
  const partial = p => p && (p.next || p.next_cursor || p.next_page_token || p.has_more || p.truncated);
  if (x.isError || x.error || [x,x.pagination,x.page_info].some(partial)) return null;
  const parts = [];
  for (const key of ['payload','structuredContent','data','result']) {
    if (x[key] == null) continue;
    const body = typeof x[key] === 'string' ? safeParse(x[key]) : x[key];
    parts.push(readTradeHistory(body, depth + 1));
  }
  if (x.content != null) {
    if (!Array.isArray(x.content) || x.content.length !== 1 || x.content[0]?.type !== 'text' ||
        typeof x.content[0]?.text !== 'string') return null;
    parts.push(readTradeHistory(safeParse(x.content[0].text), depth + 1));
  }
  if (Object.hasOwn(x,'trades')) return !parts.length && Array.isArray(x.trades) ? x : null;
  const first = parts[0];
  if (!first || !parts.every(v => isDeepStrictEqual(v, first))) return null;
  if (['account_number','span'].some(k => x[k] != null && x[k] !== first[k])) return null;
  return first;
}

// Only a complete rolling window can replace verified history or clear the entry check.
// A January YTD reply cannot disprove a December loss. Dates use the ledger's UTC cutoff.
export function coveredTradeHistory(raw, suffix, asOf) {
  const r = readTradeHistory(raw);
  if (!r || typeof r.account_number !== 'string' || !/^\d+$/.test(r.account_number) ||
      !r.account_number.endsWith(suffix) || !Number.isFinite(Date.parse(asOf))) return null;
  if (r.span !== '3month') return null;
  for (const t of r.trades) {
    if (!t || (t.account_number != null && t.account_number !== r.account_number) ||
        typeof t.symbol !== 'string' || (t.symbol === '' ? t.side !== '' : !/^[A-Za-z0-9.-]+$/.test(t.symbol)) ||
        typeof t.timestamp !== 'string' || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(t.timestamp) ||
        !(Date.parse(t.timestamp) <= Date.parse(asOf)) ||
        shiftDays(t.timestamp.slice(0,10),0) !== t.timestamp.slice(0,10) ||
        !['string','number'].includes(typeof t.realized_gain) ||
        !/^-?\d+(?:\.\d+)?$/.test(String(t.realized_gain)) || !Number.isFinite(Number(t.realized_gain))) return null;
  }
  return r;
}

export function lossesFromTrades(raw, { asOf, days = 31, account, minLoss = WASH_MIN_LOSS, optionHistory } = {}) {
  // Keep the legacy partial-history calculation for display. The Apex gate
  // independently requires complete, readable coverage from readTradeHistory.
  const r = readTradeHistory(raw) ?? unwrapPnl(raw);
  const trades = Array.isArray(r.trades) ? r.trades : [];
  const cutoff = asOf ? shiftDays(asOf.slice(0, 10), -days) : null;
  const floor = Math.max(0, num(minLoss) ?? 0);
  const byKey = new Map();
  const dayTotal = new Map();
  // Only contract-reconciled broker evidence can remove a row from the STOCK
  // rebuy guard. Blank side/zero price alone is ambiguous and must keep guarding.
  // This is not an option wash-sale determination; option P&L remains in its ledger.
  const expirations = new Map((optionHistory?.events || []).filter(e =>
    e.source === 'robinhood_pnl_trade_history' && e.type === 'expiration' &&
    e.state === 'confirmed' && e.option_id && Number(e.total_cash_amount) === 0 &&
    Array.isArray(e.equity_components) && !e.equity_components.length
  ).map(e => [e.id, e]));
  for (const t of trades) {
    const g = num(t && t.realized_gain);
    if (g == null || g >= 0) continue;                       // gains aren't wash-sale relevant
    const candidate = pnlExpiryCandidates([t])[0];
    const expiry = candidate && expirations.get(candidate.id);
    if (expiry && expiry.date === t.timestamp && Number(expiry.quantity) === Number(t.quantity) &&
        Number(expiry.realized_gain) === g) continue;
    const sym = String(t.symbol || '').toUpperCase();
    const date = String(t.timestamp || '').slice(0, 10);
    if (!sym || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (cutoff && date < cutoff) continue;
    const key = sym + '|' + date;
    dayTotal.set(key, (dayTotal.get(key) || 0) + g);
    const entry = { sym, date, realized: +g.toFixed(2), exitPx: num(t.price) != null ? +num(t.price).toFixed(4) : null };
    if (account) entry.account = account;
    const prev = byKey.get(key);
    if (!prev || entry.realized < prev.realized) byKey.set(key, entry);
  }
  return [...byKey.entries()]
    .filter(([key]) => Math.abs(dayTotal.get(key) || 0) >= floor)
    .map(([, e]) => e)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

function shiftDays(day, delta) {
  const d = new Date(day + 'T00:00:00Z');
  if (isNaN(d)) return day;
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/* ── Prediction markets (event contracts) ─────────────────────────────────────────────────────────
   Robinhood settles these through Robinhood Derivatives, LLC, and they are invisible to
   `get_realized_pnl`, which is per ASSET CLASS (equity/option) — so a winning bet shows up in no
   realized figure anywhere on the dashboard. `get_pnl_trade_history` DOES report them, mixed in with
   equity trades and identified only by an EMPTY `symbol` and `side`:
     {"timestamp":"2026-08-30T22:31:15Z","symbol":"","side":"","quantity":"1245","price":"1",
      "realized_gain":"1008.45"}

   `isDerivativeTrade` is the ONE definition of that shape. `equityseries.mjs` imports it too, so the
   flow inference and this ledger can never disagree about what counts as a settlement. */
export function isDerivativeTrade(t) {
  return !!t && typeof t === 'object' && !String(t.symbol || '').trim();
}

export const EVENT_RETAIN_YEARS = 3;
export const EVENT_CAP = 500;

/* Accumulate the settlement ledger IN THE SNAPSHOT. The producer fetches a rolling 3-month window
   every run and `raw/` is wiped on every scheduled run, so a YTD figure cannot be read off one
   payload once the year is older than the window — it has to be accumulated, exactly like
   `options.ivHistory` and the congressional `polEvents` ledger.

   De-duped on `timestamp|quantity|realized` because the same settlement is re-delivered on every run
   for three months; counting it once per run would multiply a $1,008 win into five figures by
   November. Retention is TIME-based (`EVENT_RETAIN_YEARS`), with `EVENT_CAP` only as a runaway
   backstop — the `maindecisions.mjs` lesson that a flat count silently starts discarding real
   history the moment the account gets busier than the cap assumed.

   `ytd` sums only the CURRENT calendar year, so it rolls over on Jan 1 while the trade list keeps the
   prior years for context. A malformed or absent payload contributes nothing and the prior ledger is
   returned untouched — never rebuilt-from-empty, which would silently zero the year. */
export function mergeEventTrades(prior, raw, { asOf } = {}) {
  const stamp = asOf || new Date().toISOString();
  const year = new Date(stamp).getUTCFullYear();
  const keep = new Map();
  // ROUND FIRST, THEN KEY. The key has to be built from the SAME value that is stored, or a prior
  // entry and the raw row it was derived from hash differently and the ledger keeps BOTH. Robinhood
  // returns sub-cent precision on some settlements — a live 2026-06-26 row came back
  // `realized_gain: "127.542"` — so run 1 stored 127.54 under key `...|127.542`, run 2 re-added the
  // stored 127.54 under key `...|127.54`, and that $127.54 win was counted TWICE for as long as the
  // raw row stayed inside the rolling 3-month fetch window. Measured on the live 2026-09-10
  // snapshot: prediction-market YTD read $223.05 against a true $95.51. Keying on the rounded value
  // also RETIRES the damage — the two stored rows collapse onto one key on the next run — which is
  // why no migration is needed here, unlike the cumFlow repair.
  const add = (t, qty, realized) => {
    if (!t || !Number.isFinite(realized)) return;
    const r = +realized.toFixed(2);
    keep.set(`${t}|${qty}|${r}`, { t, qty, realized: r });
  };
  for (const e of (prior && Array.isArray(prior.trades)) ? prior.trades : []) {
    if (e) add(String(e.t || ''), num(e.qty) ?? 0, num(e.realized));
  }
  const r = unwrapPnl(raw);
  for (const t of (Array.isArray(r.trades) ? r.trades : [])) {
    if (!isDerivativeTrade(t)) continue;
    const ts = String(t.timestamp || '');
    if (!Date.parse(ts)) continue;
    add(ts, num(t.quantity) ?? 0, num(t.realized_gain));
  }
  const cutoff = year - EVENT_RETAIN_YEARS;
  const trades = [...keep.values()]
    .filter((e) => new Date(e.t).getUTCFullYear() > cutoff)
    .sort((a, b) => (a.t < b.t ? 1 : a.t > b.t ? -1 : 0))
    .slice(0, EVENT_CAP);
  const inYear = trades.filter((e) => new Date(e.t).getUTCFullYear() === year);
  return {
    asOf: stamp,
    year: `${year} YTD`,
    ytd: +inYear.reduce((a, e) => a + e.realized, 0).toFixed(2),
    count: inYear.length,
    trades,
  };
}

// Incomplete evidence can add a known loss, never clear one or certify coverage.
// Combine pages before applying the daily floor. Mirror envelopes cannot inflate
// the total, even if the same page appears in several representations. Never import rows explicitly attributed to another book.
export function retainObservedLosses(prior, raw, options) {
  const suffix = options.account === 'main' ? '0741' : '3900';
  const ledger = new Map(prior.map(e => [e.sym+'|'+e.date, e]));
  const observed = new Map();
  const nextDay = Date.parse(shiftDays(options.asOf.slice(0,10),1) + 'T00:00:00Z');
  const belongs = id => id == null || (/^\d+$/.test(String(id)) && String(id).endsWith(suffix));
  function matches(row, parent) {
    const id = parent ?? row.account_number ?? row.accountNumber;
    return belongs(id) && [row.account_number, row.accountNumber].every(v => v == null || String(v) === String(id));
  }
  function visit(x, depth = 0, id) {
    if (depth >= 8 || !x || typeof x !== 'object' || !matches(x,id)) return;
    id ??= x.account_number ?? x.accountNumber;
    if (Array.isArray(x.trades)) {
      const trades = x.trades.filter(t => t && typeof t.symbol === 'string' &&
        /^[A-Za-z0-9.-]+$/.test(t.symbol) && matches(t,id) &&
        typeof t.timestamp === 'string' && Date.parse(t.timestamp) < nextDay &&
        shiftDays(t.timestamp.slice(0,10),0) === t.timestamp.slice(0,10) &&
        ['number','string'].includes(typeof t.realized_gain) && Number.isFinite(Number(t.realized_gain)));
      // Preserve repeated id-less fills within one page, taking the largest
      // observed multiplicity across mirrors. Never sum the same id twice.
      const counts = new Map();
      for (const t of trades) {
        const id = t.trade_id ?? t.id;
        const key = id != null ? 'id:'+id : JSON.stringify(Object.keys(t).sort().map(k=>[k,t[k]]));
        const count = id != null ? 1 : (counts.get(key) ?? 0) + 1;
        counts.set(key,count);
        const prev = observed.get(key);
        if (!prev || count > prev.count || +t.realized_gain < +prev.row.realized_gain)
          observed.set(key,{count,row:t});
      }
    }
    if (Array.isArray(x.pages)) for (const page of x.pages) visit(page, depth+1, id);
    if (Array.isArray(x)) for (const page of x) if (page?.type !== 'text') visit(page,depth+1,id);
    for (const part of [x.data,x.result,x.payload,x.structuredContent]) {
      if (part) visit(typeof part === 'string' ? safeParse(part) : part, depth+1, id);
    }
    const content = Array.isArray(x) ? x : x.content;
    if (Array.isArray(content)) for (const c of content)
      if (typeof c?.text === 'string') visit(safeParse(c.text), depth+1, id);
  }
  visit(raw);
  const trades = [...observed.values()].flatMap(({row,count})=>Array(count).fill(row));
  for (const e of lossesFromTrades({trades}, options)) {
    const key = e.sym+'|'+e.date, old = ledger.get(key);
    if (old?.realized == null || e.realized < old.realized) ledger.set(key, e);
  }
  return [...ledger.values()];
}
