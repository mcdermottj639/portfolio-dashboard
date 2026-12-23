/* Snapshot-only, per-share covered-call economics at expiration. All percentages use 0–100 units. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PFOptionMath = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const et = new Intl.DateTimeFormat('en-US', {
    timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit'
  });
  const safe = n => Number.isFinite(n) ? n : null;
  // Tiny floating-point residuals at the cap must not create a false loss or profit.
  const differenceOf = (a,b) => Math.abs(a-b) <= Number.EPSILON * Math.max(a,b) ? 0 : a-b;
  function amount(value, allowZero = false) {
    if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) value = Number(value);
    return Number.isFinite(value) && (value > 0 || (value === 0 && allowZero)) ? value : null;
  }
  function calendarDay(iso) {
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const date = new Date(iso + 'T00:00:00Z');
    return Number.isFinite(+date) && date.toISOString().slice(0,10) === iso ? +date / 86400000 : null;
  }
  function asOfDay(asOf) {
    if (typeof asOf === 'string') {
      if (asOf.length === 10) return calendarDay(asOf);
      if (calendarDay(asOf.slice(0,10)) == null ||
          !/^.{10}T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/i.test(asOf)) return null;
    } else if (!(asOf instanceof Date) && !Number.isFinite(asOf)) return null;
    const date = new Date(asOf);
    if (!Number.isFinite(+date)) return null;
    const fields = Object.fromEntries(et.formatToParts(date).map(p => [p.type,p.value]));
    return calendarDay([fields.year,fields.month,fields.day].join('-'));
  }
  function dte(expiryISO, asOf) {
    const expiry = calendarDay(expiryISO), today = asOfDay(asOf);
    return expiry == null || today == null ? null : Math.max(0, expiry - today);
  }

  // Use one observation per date. Report the actual sample, never presume a full year.
  function rank(series) {
    const observations = new Map();
    for (const row of Array.isArray(series) ? series : []) {
      const day = calendarDay(row?.d), iv = amount(row?.v);
      if (day != null && iv != null) observations.set(day, iv);
    }
    const values = [...observations].sort((a,b) => a[0] - b[0]).slice(-260).map(pair => pair[1]);
    const count = values.length, low = Math.min(...values), high = Math.max(...values);
    const value = count >= 60 && high > low ? Math.round((values[count-1] - low) / (high - low) * 100) : null;
    return {value, count};
  }

  // Standard normal CDF, Abramowitz & Stegun 26.2.17 (absolute error < 7.5e-8).
  function normal(x) {
    const t = 1 / (1 + 0.2316419 * Math.abs(x));
    const poly = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 +
      t * (-1.821255978 + t * 1.330274429))));
    const tail = Math.exp(-x*x/2) * poly / Math.sqrt(2*Math.PI);
    return x < 0 ? tail : 1 - tail;
  }

  // Price above a threshold at expiration, under a zero-rate, zero-dividend lognormal model.
  // This is neither delta nor the probability of assignment. Never infer missing quote IV.
  function covered(input = {}) {
    const spot = amount(input.spot), basis = amount(input.basis, true);
    const strike = amount(input.strike), premium = amount(input.premium, true);
    const days = amount(input.days), ivPct = amount(input.ivPct);
    const vol = ivPct && days ? safe(ivPct / 100 * Math.sqrt(days / 365)) : null;
    function above(price) {
      if (!spot || !vol || price == null) return null;
      if (price <= 0) return 100;
      return safe(100 * normal(Math.log(spot / price) / vol - vol / 2));
    }
    const crossover = strike && premium != null ? safe(strike + premium) : null;
    // P&L = min(terminal, strike) + credit - reference. A cap below the reference
    // cannot recover the loss. A credit larger than the reference has no loss region.
    function outcome(reference) {
      if (reference == null || crossover == null) return {breakEven:null, profitPct:null};
      const threshold = reference - premium;
      const cap = differenceOf(crossover, reference);
      const breakEven = cap === 0 ? strike : cap < 0 || threshold < 0 ? null : threshold;
      const profitPct = cap <= 0 && spot && vol ? 0 : above(threshold);
      return {breakEven, profitPct};
    }
    const cost = outcome(basis), forward = outcome(spot);
    const periodPct = spot && premium != null ? safe(premium / spot * 100) : null;
    return {
      breakEven:cost.breakEven, fromSpot:forward.breakEven, crossover,
      maxGain:basis != null && crossover != null ? differenceOf(crossover, basis) : null,
      maxLoss:basis != null && premium != null ? Math.max(0,basis - premium) : null,
      periodPct, annualPct:periodPct != null && days ? safe(periodPct * 365 / days) : null,
      itmPct:above(strike), profitPct:cost.profitPct, fromSpotPct:forward.profitPct, ivPct
    };
  }

  function scenario(input = {}) {
    const basis = amount(input.basis, true), terminal = amount(input.terminal, true);
    const strike = amount(input.strike), premium = amount(input.premium, true);
    const hold = basis != null && terminal != null ? terminal - basis : null;
    const proceeds = strike && premium != null && terminal != null ?
      safe(Math.min(terminal,strike) + premium) : null;
    const difference = proceeds != null ? differenceOf(proceeds,terminal) : null;
    const pnl = proceeds != null && basis != null ? differenceOf(proceeds,basis) : null;
    return {hold, covered:pnl, difference};
  }
  return {dte, rank, covered, scenario};
});
