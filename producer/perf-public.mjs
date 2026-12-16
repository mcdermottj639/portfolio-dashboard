// Public allowlist. Never pass through a broker object, name, label or identifier.
import { etDate, strictSession } from './market.mjs';
const periods = ['1W', '1M', 'YTD', '12M'];
const dayKey = d => d.toISOString().slice(0, 10);
const price = n => typeof n === 'number' || (typeof n === 'string' && /^\d+(\.\d+)?$/.test(n))
  ? (Number.isFinite(+n) && +n > 0 ? +n : null) : null;
const rounded = n => Number.isFinite(n) ? +n.toFixed(2) : null;

// Calendar boundaries match the equity view. Do not silently shorten an
// unavailable period into a since-inception return (the widget has no footnote).
function startDay(end, period) {
  const d = new Date(end + 'T12:00Z');
  if (period === '1W') d.setUTCDate(d.getUTCDate() - 7);
  else if (period === 'YTD') d.setUTCMonth(0, 1);
  else {
    const day = d.getUTCDate();
    d.setUTCMonth(d.getUTCMonth() - (period === '1M' ? 1 : 12), 1);
    d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth()+1, 0)).getUTCDate()));
  }
  // An exact weekday observation can predate the strict exchange calendar.
  for (let i = 0; i < 7; i++, d.setUTCDate(d.getUTCDate()+1)) {
    if (d.getUTCDay() % 6 && strictSession(dayKey(d)) !== null) return dayKey(d);
  }
  return null;
}

// Mirror recordedAccountReturn in index.html. A parity test runs the dashboard
// function directly. A missing valuation or flow must never become a flat day.
function accountReturn(account, start, end) {
  if (!Array.isArray(account?.equityHistory)) return null;
  const rows = account.equityHistory.filter(r => r?.t >= start && r.t <= end)
    .sort((a,b) => a.t.localeCompare(b.t));
  if (rows.length < 2 || rows[0].t !== start || rows.at(-1).t !== end ||
      rows.some(r => !Number.isFinite(r.equity) || r.equity <= 0 || !Number.isFinite(r.cumFlow))) return null;
  let nav = 100;
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i-1], b = rows[i];
    if (b.t === a.t || b.basisShift) return null;
    const factor = (b.equity - (b.cumFlow - a.cumFlow)) / a.equity;
    if (!(factor > 0) || !Number.isFinite(factor)) return null;
    nav *= factor;
  }
  return rounded(+(nav - 100).toFixed(4));
}

// Daily regular closes, plus the producer's verified regular trade in-session.
// Refuse ambiguous duplicates, carried quotes and outdated end points.
function benchmark(data, sym, today, ms, starts) {
  const map = new Map();
  const put = (day, value) => {
    const p = price(value);
    if (p !== null) map.set(day, map.has(day) && map.get(day) !== p ? null : p);
  };
  const bars = data.hist?.day?.[sym];
  for (const b of Array.isArray(bars) ? bars : []) {
    if (!b || b.interpolated || b.live || b.stale || (b.symbol && b.symbol !== sym) ||
        (b.session && !['reg','regular'].includes(b.session))) continue;
    const t = b.begins_at ?? b.t;
    if (typeof t === 'string' && Number.isFinite(Date.parse(t))) put(t.slice(0,10), b.close_price ?? b.c);
  }
  const q = data.quotes?.[sym];
  const fresh = q && !q.stale && !q.trading_halted && (!q.symbol || q.symbol === sym) && q._fetchedAt === data.generatedAt;
  if (fresh) put(q.previous_close_date, q.previous_close);
  let end = today;
  const session = strictSession(today);
  const intraday = session && ms >= session.openAt && ms < session.closeAt;
  if (!session || ms < session.openAt) {
    const d = new Date(today+'T12:00Z');
    for (let i=0; i<7; i++) {
      d.setUTCDate(d.getUTCDate()-1);
      if (strictSession(dayKey(d))) { end = dayKey(d); break; }
    }
  }
  const trade = fresh ? Date.parse(q.last_trade_at) : NaN;
  const last = intraday ? (trade >= session.openAt && trade <= ms ? price(q.last_trade_price) : null) : map.get(end);
  return { ret: returns(starts, start => start < end && map.get(start) && last
    ? rounded((last / map.get(start) - 1) * 100) : null) };
}

function returns(starts, get) {
  return Object.fromEntries(periods.map((p,i) => [p, starts[i] ? get(starts[i]) : null]));
}

export function publicPerformance(data) {
  const date = new Date(data.generatedAt);
  if (typeof data.generatedAt !== 'string' || !Number.isFinite(+date) || date.toISOString() !== data.generatedAt)
    throw Error('Invalid performance timestamp.');
  const today = etDate(date);
  const starts = periods.map(p => startDay(today, p));
  const account = (a, label, available) => ({ label, ret: returns(starts, start =>
    available && a?.asOf === data.generatedAt && !a.stale && !a.positionsCarried
      ? accountReturn(a, start, dayKey(date)) : null) });
  return { schema: 1, asOf: date.toISOString(), periods: [...periods],
    accounts: { apex: account(data.main, 'Apex ••0741', !!data.main),
      agentic: account(data.agentic, 'Agentic ••3900', data.refreshInputs?.agenticValuation === true) },
    bench: { SPY: benchmark(data, 'SPY', today, +date, starts), QQQ: benchmark(data, 'QQQ', today, +date, starts) } };
}
