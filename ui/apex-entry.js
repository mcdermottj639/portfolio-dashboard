// Display and review timing only. No trade eligibility, ranking or execution state.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ApexEntry = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // NYSE regular equities calendar, https://www.nyse.com/trade/hours-calendars
  // Extend annually with producer/market.mjs and record exceptional closures.
  // Outside verified years, report unknown instead of silently counting weekdays.
  const calendar = {
    2026: { closed:'01-01 01-19 02-16 04-03 05-25 06-19 07-03 09-07 11-26 12-25', short:'11-27 12-24' },
    2027: { closed:'01-01 01-18 02-15 03-26 05-31 06-18 07-05 09-06 11-25 12-24', short:'11-26' },
    2028: { closed:'01-17 02-21 04-14 05-29 06-19 07-04 09-04 11-23 12-25', short:'07-03 11-24' },
  };
  const eastern = new Intl.DateTimeFormat('en-US', {
    timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', hourCycle:'h23',
  });
  function easternTime(value) {
    if (typeof value === 'string') {
      // A zone-less scan can fall on another session in the viewer's time zone.
      if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
      const day = new Date(value.slice(0,10));
      if (!Number.isFinite(+day) || day.toISOString().slice(0,10) !== value.slice(0,10)) return null;
    } else if (!(value instanceof Date) && !Number.isFinite(value)) return null;
    const instant = new Date(value);
    if (!Number.isFinite(+instant)) return null;
    const p = Object.fromEntries(eastern.formatToParts(instant).map(x => [x.type,x.value]));
    return { day:p.year+'-'+p.month+'-'+p.day, minute:Number(p.hour)*60+Number(p.minute) };
  }

  // Noon UTC avoids calendar drift while stepping across US daylight changes.
  // Return undefined for an unsupported year, null for a verified closure.
  function sessionClose(day) {
    const year = calendar[day.slice(0,4)];
    if (!year) return undefined;
    const weekday = new Date(day+'T12:00Z').getUTCDay();
    const md = day.slice(5);
    if (weekday === 0 || weekday === 6 || year.closed.split(' ').includes(md)) return null;
    return year.short.split(' ').includes(md) ? 13*60 : 16*60;
  }
  function review(asOf, now) {
    const start = easternTime(asOf), current = easternTime(now);
    const missing = { reviewDate:null, reviewDue:null, calendarUnavailable:false };
    if (!start) return missing;
    const cursor = new Date(start.day+'T12:00Z');
    for (let sessions=0; sessions<5; cursor.setUTCDate(cursor.getUTCDate()+1)) {
      const day = cursor.toISOString().slice(0,10);
      const close = sessionClose(day);
      if (close === undefined) return { ...missing, calendarUnavailable:true };
      if (close === null || (day === start.day && start.minute >= close)) continue;
      if (++sessions === 5) {
        const due = current && (current.day > day || (current.day === day && current.minute >= close));
        return { reviewDate:day, reviewDue:due, calendarUnavailable:false };
      }
    }
  }

  const positive = v => Number.isFinite(v) && v > 0;
  function distance(limit, price) {
    if (!positive(limit) || !positive(price)) return null;
    const gap = 100 * (price-limit) / price;
    return Number.isFinite(gap) ? gap : null;
  }
  // Allow only machine precision at exact decimal boundaries (e.g. 2.97 vs 3.30).
  const deep = (limit, price) => limit <= price * (.9 + Number.EPSILON);
  // Callers must supply a verified prior close and their existing quote freshness verdict.
  // Positive means a decline is required. Neither a touch nor a setup label proves a fill.
  function classify({ limit, quote, priorClose, fresh, orderType, target, asOf, now=Date.now() } = {}) {
    const observed = fresh === true && positive(quote);
    const gapPct = observed ? distance(limit,quote) : null;
    const priorGapPct = distance(limit,priorClose);
    const targetReached = observed && positive(target) ? quote >= target : null;
    let kind = 'unknown';
    if (positive(limit) && (orderType === 'stop_limit' || orderType === 'stop-limit')) kind = 'conditional';
    else if (orderType === 'limit' && gapPct !== null) {
      // Compare prices directly to avoid classifying a rounded display value.
      if (quote <= limit) kind = 'near';
      else if (deep(limit,quote) || (priorGapPct !== null && deep(limit,priorClose))) kind = 'deep';
      else kind = 'waiting';
    }
    return { kind, gapPct, priorGapPct, targetReached, ...review(asOf,now) };
  }
  function sameOpenSession(trade, now) {
    const a=easternTime(trade), b=easternTime(now);
    if (!a || !b || a.day!==b.day || +new Date(trade)>+new Date(now)) return false;
    const close=sessionClose(a.day);
    return a.minute>=570 && b.minute<close;
  }
  // A five-minute check near the bell must expire at the bell, including
  // shortened sessions. The Eastern UTC offset is constant during trading.
  function openUntil(now) {
    const local=easternTime(now);
    const close=local && sessionClose(local.day);
    if (!close || local.minute<570 || local.minute>=close) return null;
    return (Math.floor(+new Date(now)/60000)+close-local.minute)*60000;
  }
  // Include today and count forward by open sessions, even across holidays.
  function withinSessions(date, now, count) {
    const today=easternTime(now)?.day;
    if (!today || !date || date<today) return false;
    const cursor=new Date(today+'T12:00Z');
    for (let left=count; left>=0;) {
      const day=cursor.toISOString().slice(0,10);
      if (day>=date) return true;
      cursor.setUTCDate(cursor.getUTCDate()+1);
      const close=sessionClose(cursor.toISOString().slice(0,10));
      if (close===undefined) return true;
      if (close) left--;
    }
    return false;
  }
  return { classify, sessionClose, sameOpenSession, openUntil, withinSessions };
});
