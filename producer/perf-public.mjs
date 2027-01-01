// Public widget file: data/perf-public.json. PERCENT RETURNS ONLY (owner, 2026-12-15: "Yes, % only.").
//
// The encrypted data.json is the only home for balances, positions and anything else private. This
// file carries the two accounts' deposit-adjusted returns and the SPY/QQQ benchmark returns over
// 1W / 1M / YTD / 12M, so a Home Screen widget can show them without the passphrase.
//
// THE ACCOUNT MATH IS THE DASHBOARD'S. `chainReturns` is a line-for-line port of acctPerfStats in
// index.html (time-weighted, external flows neutralized with the producer's cumFlow, the 20%
// legacy-jump fallback for untagged points), and YTD rebases exactly like acctYTDStats: from the
// last recorded point before Jan 1, or the first one of the year when there is none close enough. perf-public.test.mjs runs the real index.html function on
// the same history and asserts the two agree, so the widget can never show a different number.
//
// Missing, too short or stale history is null, never 0. Nothing here reads an IRA.

import { spyClosesFrom } from './maindecisions.mjs';

export const PERIODS = ['1W', '1M', 'YTD', '12M'];
export const STALE_DAYS = 5;        // last reading older than this vs asOf → every figure null
export const BASE_GAP_DAYS = 7;     // 1W/1M/12M need a reading within 7 days before the window start
const FLOW_JUMP = 0.20;             // acctPerfStats' legacy-jump fallback

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const dkey = t => String(t).slice(0, 10);
const dayMs = d => Date.parse(d + 'T00:00:00Z');
const daysBetween = (a, b) => Math.round((dayMs(b) - dayMs(a)) / 86400000);
const round2 = x => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);

/** Port of acctPerfStats' chaining (index.html). Returns {EH, mult} or null with < 2 points. */
export function chainReturns(equityHistory) {
  const EH = Array.isArray(equityHistory)
    ? equityHistory.slice().filter(e => e && e.equity > 0).sort((a, b) => (a.t < b.t ? -1 : 1)) : [];
  if (EH.length < 2) return null;
  const mult = [1];
  for (let i = 1; i < EH.length; i++) {
    const prev = EH[i - 1], cur = EH[i];
    const tagged = typeof cur.cumFlow === 'number' && typeof prev.cumFlow === 'number';
    const flow = tagged ? cur.cumFlow - prev.cumFlow : 0;
    let r = prev.equity > 0 ? (cur.equity - flow) / prev.equity - 1 : 0;
    if (!isFinite(r) || (!tagged && Math.abs(r) > FLOW_JUMP)) r = 0;
    mult.push(mult[i - 1] * (1 + r));
  }
  return { EH, mult };
}

/** Window start day for each period, relative to the asOf day (UTC calendar arithmetic). */
export function windowStarts(asOfDay) {
  const d = new Date(asOfDay + 'T00:00:00Z');
  const back = (months, days = 0) => {
    const x = new Date(d);
    if (months) x.setUTCMonth(x.getUTCMonth() - months);
    if (days) x.setUTCDate(x.getUTCDate() - days);
    return x.toISOString().slice(0, 10);
  };
  return { '1W': back(0, 7), '1M': back(1), 'YTD': asOfDay.slice(0, 4) + '-01-01', '12M': back(12) };
}

/**
 * Pick the base index for a period over ascending day keys.
 * YTD: the last reading before Jan 1, no more than BASE_GAP_DAYS earlier, so the year's first session
 *      counts; without one, the first reading of the year (acctYTDStats; a recording that began
 *      mid-year is a partial-year figure, and `from` says when it starts). Null until the year has a
 *      reading of its own.
 * Other periods: the last reading on/before the window start, no more than BASE_GAP_DAYS earlier.
 */
function baseIndex(days, period, start, pinned) {
  const last = days.length - 1;
  // A shared start day (see commonBases): this series must have a reading on exactly that day.
  if (pinned !== undefined && period !== 'YTD') {
    const i = pinned === null ? -1 : days.lastIndexOf(pinned);
    return i < 0 || i >= last ? -1 : i;
  }
  if (period === 'YTD') {
    const first = days.findIndex(d => d >= start);
    if (first < 0) return -1;
    const i = first > 0 && daysBetween(days[first - 1], start) <= BASE_GAP_DAYS ? first - 1 : first;
    return i >= last ? -1 : i;
  }
  let i = -1;
  for (let k = 0; k < days.length && days[k] <= start; k++) i = k;
  if (i < 0 || i >= last || daysBetween(days[i], start) > BASE_GAP_DAYS) return -1;
  return i;
}

const empty = () => ({ ret: Object.fromEntries(PERIODS.map(p => [p, null])), from: Object.fromEntries(PERIODS.map(p => [p, null])) });

/** Deposit-adjusted account returns, in percent (6.11 = +6.11%). */
export function accountReturns(account, asOfDay, bases) {
  const out = empty();
  const ch = chainReturns(account && account.equityHistory);
  if (!ch) return out;
  const days = ch.EH.map(e => dkey(e.t));
  const last = days.length - 1;
  if (!ISO.test(days[last]) || daysBetween(days[last], asOfDay) > STALE_DAYS) return out;
  const starts = windowStarts(asOfDay);
  for (const p of PERIODS) {
    const i = baseIndex(days, p, starts[p], bases?.[p]);
    if (i < 0) continue;
    out.ret[p] = round2((ch.mult[last] / ch.mult[i] - 1) * 100);
    out.from[p] = days[i];
  }
  return out;
}

/** Close-to-close benchmark returns from daily bars, same windows as the accounts. */
export function benchReturns(bars, asOfDay, bases) {
  const out = empty();
  const closes = spyClosesFrom(Array.isArray(bars) ? bars : []);
  const days = Object.keys(closes).sort();
  if (days.length < 2) return out;
  const last = days.length - 1;
  if (daysBetween(days[last], asOfDay) > STALE_DAYS) return out;
  const starts = windowStarts(asOfDay);
  for (const p of PERIODS) {
    const i = baseIndex(days, p, starts[p], bases?.[p]);
    if (i < 0) continue;
    out.ret[p] = round2((closes[days[last]] / closes[days[i]] - 1) * 100);
    out.from[p] = days[i];
  }
  return out;
}

/**
 * One start day per period for every series that has one (Dec 30 2026). Each series used to pick
 * its own last reading before the window, so after two days with no account reading the accounts
 * started Dec 18 and SPY Dec 22, and the "1W" figures were not the same week. The shared day is
 * the latest day, on or before the window start and no more than BASE_GAP_DAYS earlier, on which
 * every such series has a reading. With none, the period is blank for all of them, never mixed.
 * YTD is not aligned: an account recorded from mid-year is a partial year, and `from` says so.
 */
export function commonBases(dayLists, asOfDay) {
  const starts = windowStarts(asOfDay), out = {};
  for (const p of PERIODS) {
    if (p === 'YTD') continue;
    // Only the series that can report this period at all take part.
    const lists = dayLists.filter(days => baseIndex(days, p, starts[p]) >= 0);
    if (!lists.length) continue;
    let target = starts[p], found = null;
    for (let n = 0; n < 16 && found === null; n++) {
      const picks = lists.map(days => { let d = null; for (const x of days) { if (x <= target) d = x; else break; } return d; });
      if (picks.some(d => d === null)) break;
      const low = picks.reduce((a, b) => (a < b ? a : b));
      if (picks.every(d => d === low)) found = low; else target = low;
    }
    out[p] = found !== null && daysBetween(found, starts[p]) <= BASE_GAP_DAYS ? found : null;
  }
  return out;
}

// Ascending day keys of a series when it is usable at all (two points, fresh), else null.
function accountDays(account, asOfDay) {
  const ch = chainReturns(account && account.equityHistory);
  if (!ch) return null;
  const days = ch.EH.map(e => dkey(e.t));
  return ISO.test(days.at(-1)) && daysBetween(days.at(-1), asOfDay) <= STALE_DAYS ? days : null;
}
function benchDays(bars, asOfDay) {
  const days = Object.keys(spyClosesFrom(Array.isArray(bars) ? bars : [])).sort();
  return days.length >= 2 && daysBetween(days.at(-1), asOfDay) <= STALE_DAYS ? days : null;
}

/** Build the public document from the plaintext snapshot (never written anywhere private). */
export function buildPerfPublic(data) {
  const asOf = data && data.generatedAt;
  if (!Number.isFinite(Date.parse(asOf))) throw new Error('perf-public: snapshot has no generatedAt');
  const asOfDay = new Date(asOf).toISOString().slice(0, 10);
  const day = (data.hist && data.hist.day) || {};
  const bases = commonBases([accountDays(data.main, asOfDay), accountDays(data.agentic, asOfDay),
    benchDays(day.SPY, asOfDay), benchDays(day.QQQ, asOfDay)].filter(Boolean), asOfDay);
  const doc = {
    schema: 1, asOf, periods: PERIODS.slice(),
    accounts: {
      apex: { label: 'Apex ••0741', ...accountReturns(data.main, asOfDay, bases) },
      agentic: { label: 'Agentic ••3900', ...accountReturns(data.agentic, asOfDay, bases) },
    },
    bench: { SPY: benchReturns(day.SPY, asOfDay, bases), QQQ: benchReturns(day.QQQ, asOfDay, bases) },
  };
  validatePerfPublic(doc);
  return doc;
}

// ── Publication gate (mirrored in scripts/validate-data.py) ────────────────────────────────────
// A strict whitelist: only these keys exist, every figure is a finite number or null, and no key
// anywhere may look like money or a holding.
export const MONEY_KEY = /\$|balance|equity|value|qty|quant|share|cash|buying|power|position|holding|amount|cost|pnl|price|margin|loan|deposit|flow|ira/i;

export function validatePerfPublic(doc) {
  const fail = m => { throw new Error('perf-public: ' + m); };
  const walk = (v, path) => {
    if (v && typeof v === 'object') for (const k of Object.keys(v)) {
      if (!Array.isArray(v) && MONEY_KEY.test(k)) fail('money-like key at ' + path + '.' + k);
      walk(v[k], path + '.' + k);
    }
  };
  walk(doc, '$');
  const exact = (o, keys, where) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) fail(where + ' must be an object');
    const have = Object.keys(o).sort().join(','), want = keys.slice().sort().join(',');
    if (have !== want) fail(where + ' keys must be ' + want);
  };
  exact(doc, ['schema', 'asOf', 'periods', 'accounts', 'bench'], '$');
  if (doc.schema !== 1) fail('schema must be 1');
  if (typeof doc.asOf !== 'string' || !Number.isFinite(Date.parse(doc.asOf))) fail('asOf must be an ISO time');
  if (JSON.stringify(doc.periods) !== JSON.stringify(PERIODS)) fail('periods must be ' + PERIODS.join(','));
  const series = (o, where) => {
    for (const part of ['ret', 'from']) {
      exact(o[part], PERIODS, where + '.' + part);
      for (const p of PERIODS) {
        const v = o[part][p];
        if (part === 'ret' && v !== null && !(typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1000)) fail(where + '.ret.' + p + ' must be a percent or null');
        if (part === 'from' && v !== null && !(typeof v === 'string' && ISO.test(v))) fail(where + '.from.' + p + ' must be a date or null');
        if ((o.ret[p] === null) !== (o.from[p] === null)) fail(where + ' ' + p + ': ret and from must both be set or both null');
      }
    }
  };
  exact(doc.accounts, ['apex', 'agentic'], '$.accounts');
  for (const [k, label] of [['apex', 'Apex ••0741'], ['agentic', 'Agentic ••3900']]) {
    exact(doc.accounts[k], ['label', 'ret', 'from'], '$.accounts.' + k);
    if (doc.accounts[k].label !== label) fail('$.accounts.' + k + '.label must be ' + label);
    series(doc.accounts[k], '$.accounts.' + k);
  }
  exact(doc.bench, ['SPY', 'QQQ'], '$.bench');
  for (const s of ['SPY', 'QQQ']) { exact(doc.bench[s], ['ret', 'from'], '$.bench.' + s); series(doc.bench[s], '$.bench.' + s); }
  // No full account number may appear anywhere, in any string.
  if (/\d{5,}/.test(JSON.stringify(doc).replace(/"asOf":"[^"]*"|\d{4}-\d{2}-\d{2}/g, ''))) fail('long digit run (possible account number)');
  return doc;
}
