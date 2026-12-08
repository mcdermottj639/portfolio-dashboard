// Read-only. Build close-to-close windows locally from the frozen sim-1 paths.
// No account values are published, persisted, or passed into the paper research engine.
(function(root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./apex-paper.js'), require('./apex-performance.js'));
  else root.PaperComparison = factory(root.ApexPaper, root.ApexPerformance);
})(globalThis, function(paper, performance) {
  'use strict';
  const positive = x => Number.isFinite(x) && x > 0;
  const list = x => Array.isArray(x) ? x : [];
  const early = new Set(['2026-11-27','2026-12-24','2027-11-26']);
  const day = t => performance.day(t);
  const session = d => day(d) === d && typeof d === 'string' && d.length === 10 &&
    d >= '2026-01-01' && d <= '2027-12-31' &&
    paper.addSessions(new Date(Date.parse(d)-86400000).toISOString().slice(0,10),1) === d;
  function cutoff(t) {
    if (!day(t) || !/T.*(Z|[+-]\d\d:\d\d)$/.test(t)) return '';
    const p = paper.etParts(Date.parse(t));
    const d = [p.year,String(p.month).padStart(2,'0'),String(p.day).padStart(2,'0')].join('-');
    return p.hour >= (early.has(d) ? 13 : 16) ? d :
      new Date(Date.parse(d)-86400000).toISOString().slice(0,10);
  }
  function bars(rows, through) {
    const map = new Map();
    let last = '';
    for (const r of list(rows)) {
      if (!Array.isArray(r) || r.length !== 4 || !session(r[0]) || r[0] <= last ||
          r[0] > through || !r.slice(1).every(positive) || r[2] > Math.min(r[1],r[3])) return null;
      map.set(last = r[0], r);
    }
    return map;
  }

  // Value $100 at each close, reserving the same 20 bp round trip as sim-1
  // once per entered allocation. A stopped name stays cash at its exit value.
  function curve(group, paths, through) {
    const points = [], stop = reason => ({points,reason});
    const picks = list(group.picks).filter(p => p?.status !== 'dropped');
    if (!picks.length) return stop('No entries recorded');
    if (picks.some(p => p?.status !== 'entered')) return stop('Waiting for confirmed paper entries');
    const seen = new Set(), positions = [];
    let total = 0;
    for (const p of picks) {
      if (!/^[A-Z0-9][A-Z0-9.-]*$/.test(p.sym || '') || seen.has(p.sym) ||
          !positive(p.w) || !positive(p.entryPx) || !session(p.entryDate) ||
          p.entryDate <= day(group.asOf) || !positive(p.stop) || p.stop >= p.entryPx)
        return stop('Check frozen entries, weights or stops');
      seen.add(p.sym);
      total += p.w;
      const prices = bars(paths?.[p.sym],through);
      if (!prices || prices.get(p.entryDate)?.[1] !== p.entryPx)
        return stop('Missing or conflicting paper entry prices');
      positions.push({...p,prices,value:p.w,closed:false,age:0});
    }
    if (total > 100) return stop('Check paper weights');
    const spy = bars(paths?.SPY,through);
    if (!spy) return stop('Check SPY prices');
    let d = picks.map(p => p.entryDate).sort()[0];
    while (d <= through && session(d)) {
      const quote = spy.get(d);
      if (!quote) return stop('Missing SPY close on '+d);
      let nav = 100-total;
      for (const p of positions) {
        if (!p.closed && d >= p.entryDate) {
          const row = p.prices.get(d);
          if (!row) return stop('Missing paper price on '+d);
          const hit = row[2] <= p.stop;
          const exit = hit ? Math.min(row[1],p.stop) : row[3];
          p.value = p.w * (exit/p.entryPx - 0.002);
          p.closed = hit || p.age === 30;
          p.age++;
        }
        nav += p.value;
      }
      if (!positive(nav)) return stop('Check simulated value');
      points.push({d,nav,spy:quote[3]});
      if (positions.every(p => p.closed)) return stop('Simulation ended');
      d = paper.addSessions(d,1);
    }
    return stop(d <= through ? 'Calendar coverage ended' : 'In progress');
  }

  function account(history, start, end) {
    if (!history.days.has(start) || !history.days.has(end)) return null;
    const rows = history.rows.filter(r => r.t >= start && r.t <= end);
    if (day(rows[0]?.t) !== start || day(rows.at(-1)?.t) !== end) return null;
    // Same chained, inferred-flow calculation and basis-change checks as live Apex.
    return performance.period(rows)?.ret ?? null;
  }
  function windowAt(points,i,j,data) {
    const a = points[i], b = points[j];
    return {start:a.d,end:b.d,n:j-i,paper:100*(b.nav/a.nav-1),spy:100*(b.spy/a.spy-1),
      apex:account(data.main,a.d,b.d),
      agentic:account(data.agentic,a.d,b.d)};
  }
  const matched = w => Number.isFinite(w.apex) && Number.isFinite(w.agentic);
  function history(rows) {
    const sorted = list(rows).map(r => ({t:day(r?.t),equity:r?.equity,cumFlow:r?.cumFlow,basisShift:r?.basisShift}))
      .filter(r => r.t).sort((a,b) => a.t.localeCompare(b.t));
    return {rows:sorted,days:new Set(sorted.map(r => r.t))};
  }
  function compare(doc,accounts) {
    const data = {main:history(accounts?.main?.equityHistory),agentic:history(accounts?.agentic?.equityHistory)};
    const through = cutoff(doc?.lastSuccessAsOf || doc?.asOf);
    const groups = list(doc?.cohorts).filter(c => day(c?.asOf));
    return groups.map(c => {
      const date = day(c.asOf), windows = [];
      if (groups.filter(x => day(x.asOf) === date).length !== 1 || !through)
        return {date,windows,reason:'Check duplicate weeks or report date'};
      const {points,reason} = curve(c,doc.paths?.[c.asOf],through);
      if (points.length < 2) return {date,windows,reason:reason === 'In progress' ? 'Waiting for two closes' : reason};
      const end = points.length-1, full = windowAt(points,0,end,data);
      // Prefer the latest common end, then the longest valid interval to that end.
      // Never move just one comparator to a different date.
      let common = null;
      outer: for (let j=end;j>0;j--) for (let i=0;i<j;i++) {
        if (![points[i].d,points[j].d].every(d => data.main.days.has(d) && data.agentic.days.has(d))) continue;
        const w = windowAt(points,i,j,data);
        if (matched(w)) { common=w; break outer; }
      }
      if (common) windows.push({...common,label:'Matched dates'});
      if (!common || common.start !== full.start || common.end !== full.end)
        windows.push({...full,label:'Available history'});
      for (const n of [5,10,20,30]) if (n<=end && !windows.some(w => w.start===full.start && w.n===n))
        windows.push({...windowAt(points,0,n,data),label:n+' sessions'});
      return {date,windows,reason};
    }).sort((a,b) => b.date.localeCompare(a.date));
  }

  const fmt = x => (x >= 0.005 ? '+' : '') + (Math.abs(x)<0.005 ? 0 : x).toFixed(2);
  const dateText = d => new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
  function table(w) {
    const row = (name,x,base=false) => {
      const ok = Number.isFinite(x), diff = w.paper-x;
      return '<tr><th scope="row">'+name+'</th><td>'+(ok ? fmt(x)+'%' : 'Unavailable')+
        '</td><td class="'+(!base && ok ? (diff>=0.005?'apx-up':diff<=-0.005?'apx-dn':'') : '')+'">'+
        (base || !ok ? '—' : fmt(diff)+' pp')+'</td></tr>';
    };
    return '<p><b>'+dateText(w.start)+' – '+dateText(w.end)+'</b> · '+w.n+' trading '+(w.n===1?'day':'days')+'</p>'+
      '<table aria-label="Returns for the same dates"><thead><tr><th>Portfolio</th><th>Return</th><th>Paper lead</th></tr></thead><tbody>'+
      row('v2.9 paper',w.paper,true)+row('Live Apex',w.apex)+row('Agentic',w.agentic)+row('SPY',w.spy)+'</tbody></table>'+
      (!matched(w)?'<p class="apx-muted">Unavailable means the account lacks matching valuations or a reliable cash-flow adjustment.</p>':'');
  }
  function html(doc,data) {
    if (doc?.paper !== true || doc.schema !== 1) return '';
    const groups = compare(doc,data);
    const first = groups.find(g => g.windows.some(matched)) || groups.find(g => g.windows.length);
    const body = groups.map(g => {
      const w = g.windows[0];
      if (!w) return '<p class="apx-muted">Week of '+dateText(g.date)+' · '+g.reason+'</p>';
      const extra = g.windows.slice(1).map(v => '<details data-apx-key="period-'+g.date+'-'+v.n+'-'+v.start+'"><summary>'+v.label+' through '+dateText(v.end)+'</summary>'+table(v)+'</details>').join('');
      return '<details data-apx-key="week-'+g.date+'" '+(g===first?'open':'')+'><summary>Week of '+dateText(g.date)+' · '+w.label+'</summary>'+
        table(w)+'<p class="apx-muted">'+g.reason+'</p>'+extra+'</details>';
    }).join('');
    return '<section class="card apx-card pc-match" data-priv="on"><h2>Paper vs live accounts</h2>'+
      '<p class="pc-hidden">Account comparisons are hidden in privacy mode.</p><div class="pc-visible">'+
      '<p>Each week stands alone. A positive lead means paper beat that row. A negative lead means it trailed. Gaps are in percentage points (pp).</p>'+
      (body || '<p>Waiting for the first paper week.</p>')+
      '<details data-apx-key="match-method"><summary>How the dates and returns work</summary>'+
      '<p>The matched view uses the latest shared end date and earliest usable start for that end. Other windows start at the first paper close. Entry-day moves are excluded. Expand a week for available 5, 10, 20 and 30 trading-day results. Overlapping weeks cannot be added.</p>'+
      '<p>Paper uses frozen weights, cash, stops and a 0.20% round-trip cost reserved at entry. Returns measure the change in that net value between closes. No margin interest is modeled. SPY uses closing prices without dividends.</p>'+
      '<p>Live Apex and Agentic use separate whole-account histories adjusted for estimated deposits and withdrawals. Recorded times, dividends, risk and holdings can differ. These are date-matched estimates. The stock-pick research below uses a different starting price.</p></details></div></section>';
  }
  return {compare,curve,cutoff,html};
});
