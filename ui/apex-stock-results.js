// Recorded discretionary stock purchases, separate from whole-account returns,
// tax lots, broker statements and attribution to a particular recommendation.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./apex-entry.js'),require('./apex.js'));
  else root.ApexStockResults = factory(root.ApexEntry,root.Apex);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (entry,apex) {
  'use strict';
  const start = '2026-11-06';
  const dayFmt = new Intl.DateTimeFormat('en-CA', {timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const number = x => typeof x === 'number' || (typeof x === 'string' && x.trim()) ? Number(x) : NaN;
  const symbol = x => typeof x === 'string' ? x.trim().toUpperCase() : '';
  const dateOK = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) &&
    Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d;
  const stamp = s => typeof s === 'string' && dateOK(s.slice(0,10)) &&
    /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(s) ? Date.parse(s) : NaN;
  const unavailable = (reason,omittedOpen=false) => ({status:'unavailable',closed:null,open:null,total:null,cost:null,rows:[],reason,omittedOpen});
  const cents = value => Math.round(value * 100) / 100 || 0;
  function eastern(ms) {
    const p=Object.fromEntries(dayFmt.formatToParts(ms).map(x=>[x.type,x.value]));
    return {day:p.year+'-'+p.month+'-'+p.day, minute:+p.hour*60 + +p.minute};
  }

  // Accept an older trade outside regular hours only when it reaches the
  // latest completed session's closing window. Respect early closes, holidays
  // and weekends. Unknown calendar years cannot extend the freshness window.
  function recent(t,asOf,clock,regular) {
    const age=(asOf-t)/60000;
    if (!Number.isFinite(age) || age < -5) return false;
    if (age <= apex.C.PRICE_FRESH_MIN) return true;
    if (regular || age > 5*1440) return false;
    const trade=eastern(t), cursor=new Date(clock.day+'T12:00Z');
    for (let n=0;n<=5;n++,cursor.setUTCDate(cursor.getUTCDate()-1)) {
      const day=cursor.toISOString().slice(0,10), close=entry.sessionClose(day);
      if (close===undefined) return false;
      if (close===null || (!n && clock.minute<close)) continue;
      return trade.day>day || (trade.day===day && trade.minute>=close-apex.C.PRICE_FRESH_MIN);
    }
    return false;
  }
  function mark(q,sym,asOf,clock,issues) {
    // _fetchedAt dates the download only. Never use position.px (can be
    // average cost), previous closes, or a stamp belonging to another price.
    if (!q || (q.symbol && symbol(q.symbol)!==sym) || q.trading_halted || q.stale || stamp(q._fetchedAt)!==asOf) return null;
    const close=entry.sessionClose(clock.day);
    const regular=clock.minute>=570 && clock.minute<(close===undefined ? 960 : close);
    const pair=[
      [q.last_trade_price,q.last_trade_at],
      [q.last_extended_hours_trade_price,q.last_extended_hours_trade_at]
    ];
    if (!regular) pair.reverse();
    const valid=pair.filter(([px])=>Number.isFinite(number(px)) && number(px)>0);
    const timed=valid.filter(([,t])=>t!=null).sort((a,b)=>stamp(b[1])-stamp(a[1]));
    if (timed.length) {
      if (timed.some(([,t])=>!Number.isFinite(stamp(t)))) return null;
      const [px,at]=timed[0], t=stamp(at);
      if (!recent(t,asOf,clock,regular)) return null;
      if (asOf-t>apex.C.PRICE_FRESH_MIN*60000) issues.add('Includes prior-session marks.');
      if (timed.length<valid.length) issues.add('Some trade times are uncertain.');
      return number(px);
    }
    if (!valid.length || (q.updated_at!=null && !recent(stamp(q.updated_at),asOf,clock,regular))) return null;
    issues.add('Some trade times are unverified.');
    return number(valid[0][0]);
  }

  function calculate(main, quotes, generatedAt) {
    const days = main?.decisions?.decisions, asOf = stamp(generatedAt);
    if (!Array.isArray(days) || !days.length || !Array.isArray(main?.positions) || !Number.isFinite(asOf))
      return unavailable('Need dated stock fills and ending positions.');
    const clock=eastern(asOf), end=clock.day;
    const refresh = main.orderHistoryRefresh, issues = new Set();
    if (main.positionsCarried===true || (main.asOf != null && stamp(main.asOf) !== asOf))
      return unavailable('Ending positions are from another refresh.');
    if (refresh?.status !== 'fetched' || refresh.warning || refresh.historicalCoverage === 'retained-not-reconciled' ||
        !dateOK(refresh.coveredFrom) || refresh.coveredFrom > start || stamp(refresh.attemptedAt) !== asOf)
      issues.add('Full fill history unverified.');
    const positions = new Map(), bad = new Set(), books = new Map();
    for (const p of main.positions) {
      const sym = symbol(p?.symbol), qty = number(p?.qty);
      if (sym === 'IREN') continue;
      if (!sym || !Number.isFinite(qty) || qty < 0 || positions.has(sym)) {
        bad.add(sym); issues.add('Some positions are ambiguous.'); continue;
      }
      positions.set(sym,qty);
    }

    // maindecisions.mjs aggregates to a single leg per day, symbol and side,
    // sorted by dollars. Same-day opposing legs have no recoverable sequence.
    const legs = [], seen = new Set();
    for (const d of days) {
      if (!dateOK(d?.date)) { issues.add('Undated records.'); continue; }
      if (d.date < start || d.date > end) continue;
      if (!Array.isArray(d.trades) || !d.trades.length) { issues.add('Incomplete records.'); continue; }
      for (const t of d.trades) {
        const sym = symbol(t?.sym);
        if (sym === 'IREN') continue;
        const key = d.date+'|'+sym, qty = number(t?.shares), dollars = number(t?.dollars);
        // Owner overlays can replace trades. The current schema has no independent
        // proof that an annotated row retained the original broker amounts.
        if (!sym || d.source !== 'orders' || !['BUY','SELL'].includes(t?.side) || seen.has(key) ||
            !Number.isFinite(qty) || !(qty > 0) || !Number.isFinite(dollars) || !(dollars > 0)) {
          bad.add(sym); issues.add('Unverified or ambiguous fills omitted.'); continue;
        }
        seen.add(key);
        legs.push({sym,date:d.date,buy:t.side==='BUY',qty,dollars});
      }
    }
    legs.sort((a,b) => a.date.localeCompare(b.date));
    for (const leg of legs) {
      const {sym,qty,dollars} = leg;
      if (bad.has(sym)) continue;
      let b = books.get(sym);
      if (!b && !leg.buy) continue; // Legacy disposal before the first tracked purchase.
      if (!b) {
        b = {qty:0,cost:0,basis:0,closed:0,tol:0.0000005};
        books.set(sym,b);
      }
      b.tol += 0.0000005; // Every daily side is rounded to six decimal shares.
      if (leg.buy) {
        b.qty += qty; b.basis += dollars; b.cost += dollars;
      } else {
        if (qty > b.qty + b.tol) { bad.add(sym); issues.add('Some shares do not reconcile.'); continue; }
        const flat = Math.abs(qty-b.qty) <= b.tol;
        const basis = flat ? b.basis : b.basis*qty/b.qty;
        b.closed += dollars-basis;
        b.qty = flat ? 0 : b.qty-qty;
        b.basis = flat ? 0 : b.basis-basis;
      }
    }

    const rows = [];
    let missingPrices=0;
    for (const [sym,qty] of positions) {
      if (qty > 0 && !books.has(sym)) issues.add('Some holdings lack matched buys.');
    }
    for (const [sym,b] of books) {
      if (bad.has(sym)) continue;
      const qty = positions.get(sym) ?? 0;
      if (Math.abs(qty-b.qty)>b.tol || (qty===0)!==(b.qty===0)) {
        issues.add('Some shares do not reconcile.'); continue;
      }
      const px = qty ? mark(quotes?.[sym],sym,asOf,clock,issues) : 0;
      if (px == null) { missingPrices++; continue; }
      rows.push({sym,closed:cents(b.closed),open:cents(qty*px-b.basis),qty,cost:cents(b.cost)});
    }
    if (missingPrices) issues.add('Omitted '+missingPrices+' open '+(missingPrices===1?'stock':'stocks')+' with missing or stale prices.');
    const included=new Set(rows.map(r=>r.sym));
    const omittedOpen=Array.from(positions).some(([sym,qty])=>qty>0 && !included.has(sym));
    if (!rows.length) return unavailable(books.size ? Array.from(issues).join(' ') : 'No matched stock buys since Nov 6.',omittedOpen);
    const sum = key => cents(rows.reduce((a,r) => a+r[key],0));
    const closed = sum('closed'), open = sum('open');
    return {status:issues.size?'partial':'matched',closed,open,total:cents(closed+open),cost:sum('cost'),
      rows,omittedOpen,reason:Array.from(issues).join(' ')};
  }
  return {calculate};
});
