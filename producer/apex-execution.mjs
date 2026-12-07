// Offline, aggregate-only research. See APEX-EXECUTION.md for evidence requirements.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { etDate } from './market.mjs';

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}
const label = v => typeof v === 'string' && v.trim().length > 0;
const quantity = v => Number.isSafeInteger(v) && v > 0;
function instant(v) {
  const n = Date.parse(v);
  check(Number.isFinite(n) && new Date(n).toISOString() === v, 'Use canonical UTC timestamps with milliseconds');
  return n;
}

// A complete date range makes a missing day distinguishable from an explicit closure.
// Supplied NYSE calendar supports early closes, DST and exceptional closures across years.
function sessionEnds(calendar) {
  check(label(calendar.source) && calendar.days.length, 'Calendar evidence required');
  let previous;
  const closes = [];
  for (const { date, close } of calendar.days) {
    const day = instant(date + 'T00:00:00.000Z');
    check(previous === undefined || day === previous + 86400000, 'Calendar gap or duplicate');
    previous = day;
    if (close === null) continue;
    const t = instant(close);
    check(etDate(new Date(t)) === date && ![0, 6].includes(new Date(day).getUTCDay()), 'Invalid session date');
    closes.push(t);
  }
  return closes;
}

export function scoreExecution({ schema, book, mode, asOf, calendar, events }) {
  check(schema === 1 && book === 'Apex' && ['broker', 'simulation'].includes(mode), 'Unsupported ledger');
  const cutoff = instant(asOf), ends = sessionEnds(calendar);
  check(Array.isArray(events), 'Events required');
  const ids = new Set(), recommendations = new Map(), orders = new Map();
  let previous = -Infinity;
  for (const e of events) {
    const t = instant(e.at), known = instant(e.knownAt);
    check(t >= previous && t <= known && known <= cutoff, 'Events must be chronological and known by cutoff');
    previous = t;
    check(e.mode === mode && label(e.id) && !ids.has(e.id) && label(e.source), 'Mixed, duplicate or unsourced event');
    ids.add(e.id);
    if (e.type === 'recommend') {
      check(label(e.rules) && label(e.method), 'Missing frozen recommendation provenance');
      recommendations.set(e.id, { known, submitted: false });
    } else if (e.type === 'submit') {
      const rec = recommendations.get(e.recommendation);
      check(rec && rec.known <= t && quantity(e.units), 'Invalid submission or late recommendation');
      rec.submitted = true;
      orders.set(e.id, { start: t, units: e.units, filled: 0, through: -Infinity, first: Infinity, full: Infinity });
    } else {
      const o = orders.get(e.order);
      check(o && !o.closed, 'Unknown or already closed order');
      switch (e.type) {
        case 'fill':
          check(quantity(e.units) && e.units <= o.units - o.filled, 'Invalid incremental fill');
          o.filled += e.units;
          o.first = Math.min(o.first, t);
          if (o.filled === o.units) {
            o.full = t;
            o.closed = 'filled';
          }
          break;
        case 'covered': // Affirmed complete execution history from submission through t.
          o.through = t;
          break;
        case 'cancelled': case 'expired': case 'rejected':
          check(e.reconciled === true, 'Final order history required');
          check(e.type !== 'rejected' || !o.filled, 'Rejected after fill');
          o.closed = e.type; // Requires reconciled final history, including partial fills.
          break;
        default: throw new Error('Unsupported event');
      }
    }
  }
  const states = { filled: 0, cancelled: 0, expired: 0, rejected: 0, unresolved: 0 };
  const horizons = [1, 5, 10].map(sessions => ({
    sessions, observed: 0, immature: 0, unknown: 0, any: 0, full: 0
  }));
  let partialToDate = 0;
  for (const o of orders.values()) {
    states[o.closed || 'unresolved']++;
    if (o.filled && o.filled < o.units) partialToDate++;
    check(calendar.days[0].date <= etDate(new Date(o.start)), 'Calendar starts too late');
    const first = ends.findIndex(close => close > o.start);
    check(first >= 0 && ends[first + 9] !== undefined, 'Supply ten sessions after each submission');
    for (const h of horizons) {
      const end = ends[first + h.sessions - 1];
      // Even early winners wait for maturity. Without reconciled coverage an apparent miss is unknown.
      if (end > cutoff) h.immature++;
      else if (!o.closed && o.through < end) h.unknown++;
      else {
        h.observed++;
        if (o.first <= end) h.any++;
        if (o.full <= end) h.full++;
      }
    }
  }
  for (const h of horizons) {
    h.anyRate = h.observed ? h.any / h.observed : null;
    h.fullRate = h.observed ? h.full / h.observed : null;
  }
  return {
    schema, mode, asOf, recommendations: recommendations.size,
    withoutDocumentedSubmission: [...recommendations.values()].filter(r => !r.submitted).length,
    submissions: orders.size, states, partialToDate, horizons
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(scoreExecution(JSON.parse(readFileSync(0, 'utf8'))), null, 2));
  } catch {
    // Never echo private JSON, source references, IDs or parser excerpts.
    console.error('Invalid execution ledger. Check producer/APEX-EXECUTION.md.');
    process.exitCode = 1;
  }
}
