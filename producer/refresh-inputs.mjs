import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { mergeBars } from './histbars.mjs';
import { readPositionEvidence } from './broker-pages.mjs';
export function unwrap(raw) {
  for (let i = 0; i < 8; i++) {
    if (Array.isArray(raw) && raw[0]?.type === 'text') raw = {content:raw};
    if (raw?.isError || raw?.error || raw?.success === false || raw?.stale) throw new Error('Broker input contains an error.');
    if (raw?.structuredContent) raw = raw.structuredContent;
    else if (raw?.content?.[0]?.text) raw = JSON.parse(raw.content[0].text);
    else if (raw?.data) raw = raw.data;
    else return raw;
  }
  throw new Error('Unrecognized broker envelope.');
}
// Share the exact equity position set across planning, scoring and the encrypted
// build. The evidence reader owns cursor validation for both accounts. A broken
// continuation must never turn into a shorter list of holdings.
export function equityPositions(dir, name = 'positions.json') {
  const value = unwrap(readPositionEvidence(dir, name).json);
  const rows = Array.isArray(value) ? value : value?.positions;
  if (!Array.isArray(rows)) throw new Error('Invalid equity positions response.');
  return rows;
}

export function loadInputs(dir, prior = {}) {
  const files = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.json')).sort() : [];
  const read = f => unwrap(JSON.parse(readFileSync(join(dir, f), 'utf8')));
  // Only optional research files are isolated. Never silence a bad account read.
  const unreadable = [];
  function batch(file) {
    try {
      const r = read(file), rows = Array.isArray(r) ? r : r?.results;
      if (Array.isArray(rows) && rows.every(o=>o && typeof o==='object')) return rows;
    } catch { /* collect bounded source names only */ }
    unreadable.push(file);
    return [];
  }
  const quotes = {}, funds = {}, rsi = {}, bars = { ...prior?.hist?.day };
  for (const file of files) {
    if (/^quotes.*\.json$/.test(file)) for (const r of batch(file)) {
      const q = r.quote || r; if (q.symbol) quotes[q.symbol] = q;
    }
    if (/^(picks-screen-fund|holdings-fund)(-\d+)?\.json$/.test(file))
      for (const r of batch(file)) if (r.symbol) funds[r.symbol] = r;
    if (/^hist-day.*\.json$/.test(file)) for (const r of batch(file))
      if (r.symbol && Array.isArray(r.bars)) bars[r.symbol] = mergeBars(bars[r.symbol], r.bars);
    // Daily RSI(14) from get_equity_technical_indicators (picks-local fallback, ≤10 symbols/call).
    if (/^picks-screen-rsi(-\d+)?\.json$/.test(file)) for (const r of batch(file)) {
      const ind = (Array.isArray(r.indicators) ? r.indicators : []).find(i => i.type === 'rsi' && (i.params?.period ?? 14) === 14);
      if (r.symbol && r.interval === 'day' && Array.isArray(ind?.series)) rsi[r.symbol] = ind.series;
    }
  }
  // Compact screen rows (2026-11-30): {t,last,prev,rsi,rsiDate,cap} per name, so a run saves only the
  // fields the Daily Picks screen reads instead of retyping full broker replies. Full replies win.
  for (const file of files.filter(f => /^picks-screen-compact(-\d+)?\.json$/.test(f))) for (const r of batch(file)) {
    const t = typeof r?.t === 'string' ? r.t.toUpperCase() : null; if (!t) continue;
    const num = v => (v === null || v === undefined || v === '' ? NaN : Number(v));
    if (!quotes[t] && (num(r.last) > 0 || num(r.prev) > 0))
      quotes[t] = { symbol: t, last_trade_price: num(r.last) > 0 ? String(r.last) : undefined, previous_close: num(r.prev) > 0 ? String(r.prev) : undefined };
    if (!rsi[t] && Number.isFinite(num(r.rsi)) && /^\d{4}-\d{2}-\d{2}$/.test(String(r.rsiDate || '')))
      rsi[t] = [{ begins_at: `${r.rsiDate}T00:00:00Z`, value: num(r.rsi) }];
    if (!funds[t] && num(r.cap) > 0) funds[t] = { symbol: t, market_cap: String(r.cap) };
  }
  const positions = ['positions.json', 'agentic-positions.json'].flatMap(f => {
    if (!files.includes(f)) return [];
    return equityPositions(dir, f);
  });
  return { quotes, funds, rsi, bars, positions, files, unreadable };
}
export function topHoldings({ positions, quotes }, n = 14) {
  const values = new Map();
  for (const p of positions) {
    const sym = p.symbol, q = quotes[sym];
    const price = Number(q?.last_trade_price ?? q?.previous_close);
    const value = Number(p.quantity) * price;
    if (sym && value > 0) values.set(sym, (values.get(sym) || 0) + value);
  }
  return [...values].sort((a,b) => b[1]-a[1]).slice(0,n).map(([s]) => s);
}
