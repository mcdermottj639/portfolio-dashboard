// Exposure-matched price comparison for the exact reconciled Apex stock rows.
// This is a daily-close estimate. It cannot establish execution-time returns,
// trade intent, financing, dividends or returns on uninvested cash.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./apex-entry.js'));
  else root.ApexBenchmark = factory(root.ApexEntry);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (entry) {
  'use strict';
  const start = '2026-11-06'; // Same purchase window as ApexStockResults.
  const timing = 'SPY uses closes on recorded trade dates. Fill times and dates may differ. Gross price changes only.';
  const incomplete = 'The recorded trades do not reconcile with the selected stock results.';
  const missing = 'A required dated close is missing or ambiguous. The comparison needs every included stock.';
  const unavailable = reason => ({status:'unavailable',asOf:null,stock:null,spy:null,difference:null,cost:null,reason});
  const symbol = s => typeof s === 'string' ? s.trim().toUpperCase() : '';
  const number = x => typeof x === 'number' || (typeof x === 'string' && /^\d+(?:\.\d+)?$/.test(x)) ? Number(x) : NaN;
  const positive = x => Number.isFinite(x) && x>0;
  const cents = x => Math.round(x*100);
  const dayOK = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) &&
    Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
  const instant = t => typeof t === 'string' && dayOK(t.slice(0,10)) &&
    /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(t) ? Date.parse(t) : NaN;
  const eastern = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

  function latest(ms) {
    if (!Number.isFinite(ms) || !entry?.sessionClose) return null;
    const p=Object.fromEntries(eastern.formatToParts(ms).map(x=>[x.type,x.value]));
    const date=new Date(p.year+'-'+p.month+'-'+p.day+'T12:00Z');
    for (let i=0;i<8;i++,date.setUTCDate(date.getUTCDate()-1)) {
      const day=date.toISOString().slice(0,10), close=entry.sessionClose(day);
      if (close===undefined) break;
      if (close!==null && (i>0 || 60*Number(p.hour)+Number(p.minute)>=close)) return day;
    }
    return null;
  }

  // Robinhood daily timestamps are session labels (often midnight UTC).
  // Converting those to Eastern can shift a trade to the previous day.
  // Never substitute the ledger's spyAt, which may carry an earlier close.
  function prices(data,sym,ms) {
    const map=new Map(), bars=data.hist?.day?.[sym];
    function put(date,px) {
      if (!positive(px)) return;
      map.set(date,map.has(date) && map.get(date)!==px ? null : px);
    }
    for (const b of Array.isArray(bars)?bars:[]) {
      if (!b || b.interpolated || b.live || (b.symbol && symbol(b.symbol)!==sym) ||
          (b.session && b.session!=='reg' && b.session!=='regular')) continue;
      const t=b.begins_at ?? b.t;
      if (!dayOK(t) && !Number.isFinite(instant(t))) continue;
      put(t.slice(0,10),number(b.close_price ?? b.c));
    }
    // The snapshot can have the official prior close before the history
    // refresh lands. Accept only its own dated field from this same fetch.
    const q=data.quotes?.[sym];
    if (q && !q.stale && (!q.symbol || symbol(q.symbol)===sym) &&
        instant(q._fetchedAt)===ms && dayOK(q.previous_close_date))
      put(q.previous_close_date,number(q.previous_close));
    return map;
  }

  function calculate(data,result) {
    const days=data?.main?.decisions?.decisions;
    if (!['matched','partial'].includes(result?.status) || !Array.isArray(result.rows) ||
        !result.rows.length || !Array.isArray(days)) return unavailable('Need reconciled stock purchases.');
    const ms=instant(data.generatedAt), completed=latest(ms);
    if (!completed) return unavailable('Need a dated snapshot and a supported market calendar.');
    const books=new Map(), spyClose=prices(data,'SPY',ms);
    for (const row of result.rows) {
      const sym=symbol(row?.sym);
      if (!sym || sym==='IREN' || books.has(sym) || !Number.isFinite(row.qty) || row.qty<0 || !positive(row.cost))
        return unavailable(incomplete);
      books.set(sym,{row,qty:0,units:0,spent:0,sales:0,tol:0.0000005});
    }
    const legs=[];
    for (const d of days) {
      if (!Array.isArray(d?.trades)) continue;
      for (const trade of d.trades) {
        const book=books.get(symbol(trade?.sym));
        if (!book) continue;
        if (!dayOK(d.date)) return unavailable(incomplete);
        if (d.date<start) continue;
        if (d.source!=='orders') return unavailable(incomplete);
        legs.push({book,trade,date:d.date});
      }
    }
    let spyValue=0;
    for (const {book:b,trade:t,date} of legs.sort((a,b)=>a.date.localeCompare(b.date))) {
      const qty=number(t.shares), dollars=number(t.dollars), cash=cents(dollars);
      if (!positive(qty) || !Number.isSafeInteger(cash) || cash<=0 || cash/100!==dollars ||
          !['BUY','SELL'].includes(t.side) || b.last===date) return unavailable(incomplete);
      b.last=date;
      if (!b.spent && t.side==='SELL') continue; // Legacy disposal outside the tracked purchases.
      if (!Number.isFinite(entry.sessionClose(date))) return unavailable('A recorded trade has no verified market session.');
      if (date>completed) return unavailable('Waiting for a completed close on every recorded trade date.');
      const px=spyClose.get(date);
      if (!positive(px)) return unavailable(`Need an unambiguous SPY close on ${date}.`);
      b.tol+=0.0000005; // Match the daily six-decimal rounding allowance in ApexStockResults.
      if (t.side==='BUY') {
        b.qty+=qty;
        b.spent+=cash;
        b.units+=dollars/px;
      } else {
        if (qty>b.qty+b.tol || !b.qty) return unavailable(incomplete);
        // Match the fraction of the stock position sold, independently for
        // each symbol. Never fund a sale from another symbol's SPY units.
        const flat=Math.abs(b.qty-qty)<=b.tol, units=flat?b.units:b.units*qty/b.qty;
        spyValue+=units*px;
        b.units-=units;
        b.qty=flat?0:b.qty-qty;
        b.sales+=cash;
      }
    }
    const open=[];
    let spent=0, stockValue=0;
    for (const [sym,b] of books) {
      if (!b.spent || b.spent/100!==b.row.cost || Math.abs(b.qty-b.row.qty)>b.tol ||
          (b.qty===0)!==(b.row.qty===0)) return unavailable(incomplete);
      spent+=b.spent;
      stockValue+=b.sales;
      if (b.qty) open.push({book:b,closes:prices(data,sym,ms)});
    }
    // A late history refresh may miss the newest session. Move every open
    // mark together by at most one trading session, never across a trade.
    // Conflicting marks are ambiguous even if an older value is available.
    let asOf=completed;
    const series=open.length ? [spyClose,...open.map(o=>o.closes)] : [];
    if (series.some(map=>map.get(asOf)===null)) return unavailable(missing);
    if (series.some(map=>!map.has(asOf))) {
      // Noon UTC precedes the US close, including on a half day.
      asOf=latest(Date.parse(completed+'T12:00Z'));
      if (!asOf || legs.at(-1).date>asOf || series.some(map=>!positive(map.get(asOf)))) return unavailable(missing);
    }
    for (const {book:b,closes} of open) {
      stockValue+=cents(b.row.qty*closes.get(asOf));
      spyValue+=b.units*spyClose.get(asOf);
    }
    const stock=stockValue-spent, spy=cents(spyValue)-spent, diff=stock-spy;
    if (spent/100!==result.cost || ![spent,stockValue,stock,spy,diff].every(Number.isSafeInteger))
      return unavailable(incomplete);
    const fallback=asOf!==completed, reasons=[];
    if (fallback) reasons.push('Latest common close unavailable. Using the preceding session.');
    if (result.status==='partial') reasons.push(result.reason || 'Partial stock records.');
    return {status:reasons.length?'partial':'matched',asOf,stock:stock/100,spy:spy/100,difference:diff/100,cost:spent/100,
      ...(fallback?{fallback:true}:{}),reason:[...reasons,timing].join(' ')};
  }
  // Reuse the same dated, conflict-checked closes for account comparisons.
  function spyCloses(data) {
    const ms=instant(data?.generatedAt);
    return Number.isFinite(ms) ? prices(data,'SPY',ms) : new Map();
  }
  return {calculate,spyCloses};
});
