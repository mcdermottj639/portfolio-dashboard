'use strict';

// Offline, one hypothetical standard call against 100 shares. USD cents throughout.
// The caller must verify the archived Robinhood receipts against their digests,
// including actual sessions, event coverage and the preselected contract. This
// helper checks consistency only. A historical bid is a simulation, never a fill.
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit'
});
// Reserve safe-integer headroom for the full 100-share P&L and differences.
const cents = n => Number.isSafeInteger(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER / 500;
function requireEvidence(ok, reason) {
  if (!ok) throw new RangeError(reason);
}
function instant(s) {
  const t = typeof s === 'string' ? Date.parse(s) : NaN;
  requireEvidence(Number.isFinite(t) && new Date(t).toISOString() === s, 'Expected canonical UTC timestamp');
  return t;
}
function receipt(q, kind) {
  requireEvidence(q?.source === 'robinhood' && q.kind === kind && q.verified === true &&
    q.estimated === false && typeof q.sha256 === 'string' && /^[a-f0-9]{64}$/.test(q.sha256),
    'Missing verified ' + kind);
  const t = instant(q.at);
  const day = new Date(t).getUTCDay();
  const time = clock.format(t);
  requireEvidence(day >= 1 && day <= 5 && (kind === 'close'
    ? time === '16:00:00' && t % 1000 === 0 : time >= '09:30:00' && time < '16:00:00'),
    'Only regular full sessions are supported');
  return t;
}

// Reject the entire sample on gaps or overlaps. Never silently drop a losing row.
function replay(rows, asOf) {
  requireEvidence(Array.isArray(rows) && rows.length > 0, 'No evidence');
  const cutoff = instant(asOf);
  const windows = new Map();
  const results = [];
  for (const row of rows) {
    const {call, stock, close, extraCostsCents, eventReview} = row || {};
    const start = receipt(call, 'call-bid');
    const end = receipt(close, 'close');
    requireEvidence(start === receipt(stock, 'stock') && start < end && end <= cutoff &&
      call.expiry === close.at.slice(0, 10) && call.at.slice(0, 10) < call.expiry, 'Unmatched dates');
    requireEvidence(typeof call.symbol === 'string' && /^[A-Z][A-Z.]{0,9}$/.test(call.symbol) &&
      call.symbol === stock.symbol && call.symbol === close.symbol && call.multiplier === 100 &&
      call.standard === true, 'Unmatched or adjusted contract');
    // Clear = reviewed for early exercise, dividends, splits and other special events.
    requireEvidence(eventReview === 'clear' && cents(extraCostsCents), 'Unknown costs or unsupported event');
    const {strikeCents: strike, bidCents: bid} = call;
    const spot = stock.priceCents, last = close.priceCents;
    requireEvidence([strike, bid, spot, last].every(cents) && strike > 0 && bid > 0 &&
      bid < spot, 'Invalid or missing prices');
    const intervals = windows.get(call.symbol) || [];
    requireEvidence(!intervals.some(([a, b]) => start <= b && end >= a), 'Duplicate or overlapping exposure');
    intervals.push([start, end]);
    windows.set(call.symbol, intervals);

    const hold = (last - spot) * 100;
    const capped = (Math.min(last, strike) - spot + bid) * 100;
    const covered = capped - extraCostsCents;
    const difference = covered - hold;
    requireEvidence([hold, capped, covered, difference].every(Number.isSafeInteger), 'Unsafe arithmetic');
    results.push({hold, covered, difference});
  }
  return {simulated: true, unit: 'USD cents per 100 shares', results};
}
module.exports = {replay};
