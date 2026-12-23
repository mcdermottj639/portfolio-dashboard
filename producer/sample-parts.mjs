// Building blocks for the made-up sample snapshot (make-sample-data.mjs). No real run imports this file.
import { closeMinutes, etDate, etMinutes, isHoliday, isWeekday } from './market.mjs';

export const DAILY_BARS = 262;     // just over a trading year: enough for the 200-day average and 12-month reads
export const MONTHLY_BARS = 60;
const DAY = 864e5;
const noon = (day) => new Date(day + 'T12:00:00Z');
// market.mjs lists closures from 2026 on. The two fixed dates cover the bars that reach back past it.
const isSession = (day) => isWeekday(noon(day)) && !isHoliday(noon(day)) && !/-(12-25|01-01)$/.test(day);

// `n` sessions ending with `day`, oldest first.
export function sessionsThrough(day, n) {
  const out = [];
  for (let t = +noon(day); out.length < n; t -= DAY) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (isSession(d)) out.push(d);
  }
  return out.reverse();
}

// The newest NYSE session that has closed by `at`: 4 PM Eastern, or 1 PM on a half day.
export function lastFinishedSession(at = new Date()) {
  const today = etDate(at);
  const closed = etMinutes(at) >= closeMinutes(at);
  return closed ? sessionsThrough(today, 1)[0]
    : sessionsThrough(new Date(+noon(today) - DAY).toISOString().slice(0, 10), 1)[0];
}

// The moment that session closed. Noon UTC gives the day's own Eastern offset, so daylight saving is right.
export function closeInstant(day) {
  const d = noon(day);
  return Date.parse(day + 'T00:00:00Z') + (closeMinutes(d) + 720 - etMinutes(d)) * 60000;
}

// Seeded by the ticker, so a symbol draws the same path on every build. Never Math.random.
function seeded(text) {
  let s = 0;
  for (const c of text) s = Math.imul(s ^ c.charCodeAt(0), 2654435761) >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Daily bars that end exactly on the quote: the last close is `end`, the one before it `prev`.
export function dailyBars(symbol, { days, end, prev, drift = 0.1, vol = 0.011 }) {
  const next = seeded(symbol), last = days.length - 1, start = end / (1 + drift);
  let off = 0;
  const raw = days.map((_, i) => {
    off = off * 0.9 + (next() - 0.5) * 2 * vol;
    return (start + (end - start) * i / last) * (1 + off + Math.sin(i / 262 * Math.PI * 7) * 0.02);
  });
  const miss = end / raw[last] - 1;
  const closes = raw.map((c, i) => c * (1 + miss * i / last));
  if (prev > 0) closes[last - 1] = +prev;
  return days.map((day, i) => {
    const c = closes[i], open = closes[Math.max(0, i - 1)], reach = c * vol * (0.3 + next() * 0.5);
    return { begins_at: day + 'T00:00:00Z', close_price: c.toFixed(2),
      high_price: (Math.max(c, open) + reach).toFixed(2), low_price: (Math.min(c, open) - reach).toFixed(2),
      volume: Math.round(1e6 * (0.7 + next() * 0.6)) };
  });
}

// Month bars over the same path: each covered month closes where its daily bars close.
export function monthlyBars(daily, drift = 0.7) {
  const closes = new Map();
  for (const b of daily) closes.set(b.begins_at.slice(0, 7), +b.close_price);
  const covered = [...closes.keys()], older = MONTHLY_BARS - covered.length;
  const first = closes.get(covered[0]), start = first / (1 + drift), out = [];
  const bar = (month, c) => ({ begins_at: month + '-01T00:00:00Z', close_price: c.toFixed(2), interpolated: false });
  const [year, month] = covered[0].split('-').map(Number);
  for (let i = 0; i < older; i++) {
    const c = start + (first - start) * i / older;
    out.push(bar(new Date(Date.UTC(year, month - 1 - older + i, 1)).toISOString().slice(0, 7),
      c * (1 + Math.sin(i / older * Math.PI * 4) * 0.03)));
  }
  return out.concat(covered.map((m) => bar(m, closes.get(m))));
}
