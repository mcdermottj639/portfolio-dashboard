/* Recorded equity, read only. The balance series includes deposits and withdrawals.
   It is deliberately separate from the performance and stock-move calculations. */
(function (w) {
  'use strict';
  const M = w.PFExperienceModel;
  if (!M) return;
  const names = {main:'Apex', agentic:'Agentic', both:'Combined'};
  const periods = ['1W','1M','3M','YTD','All'];
  const selection = new Map();
  const usd = new Intl.NumberFormat('en-US', {style:'currency',currency:'USD'});
  const day = new Intl.DateTimeFormat('en-US', {month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
  const money = n => Number.isFinite(n) ? usd.format(n) : 'Unavailable';
  const signed = n => (n >= .005 ? '+' : '') + money(Math.abs(n) < .005 ? 0 : n);
  const tone = n => n >= .005 ? 'eqv-positive' : n <= -.005 ? 'eqv-negative' : '';
  let seq = 0;

  // valueHistory and combinedHistory limit their disclosure to 30 observations.
  // For longer windows retain all daily points, joining only matching dates.
  function records(d, a, lastDay) {
    const rows = d?.[a]?.equityHistory;
    const points = new Map();
    for (const p of Array.isArray(rows) ? rows : []) {
      const t = p?.t, value = M.number(p?.equity);
      if (typeof t !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(t) || t > lastDay || value === null) continue;
      const stamp = Date.parse(t+'T00:00:00Z');
      if (Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === t) points.set(stamp, value);
    }
    return points;
  }
  function history(d, account) {
    const through = new Date().toISOString().slice(0,10); // Equity histories use UTC day keys.
    const solo = account !== 'both';
    const first = records(d,solo ? account : 'main',through);
    const second = solo ? null : records(d,'agentic',through);
    const out = [];
    for (const [stamp, equity] of first) {
      if (!solo && !second.has(stamp)) continue;
      const value = solo ? equity : equity + second.get(stamp);
      if (Number.isFinite(value)) out.push(solo ? {stamp,value} : {stamp,value,main:equity,agentic:second.get(stamp)});
    }
    return out.sort((a,b)=>a.stamp-b.stamp);
  }
  function interval(points, period) {
    if (!points.length || period === 'All') return points;
    const last = new Date(points.at(-1).stamp);
    const y = last.getUTCFullYear(), m = last.getUTCMonth(), d = last.getUTCDate();
    const offset = period === '3M' ? 3 : 1;
    const cutoff = period === '1W' ? Date.UTC(y,m,d-7) : period === 'YTD' ? Date.UTC(y,0,1)
      : Date.UTC(y,m-offset,Math.min(d, new Date(Date.UTC(y,m-offset+1,0)).getUTCDate()));
    return points.filter(p=>p.stamp>=cutoff);
  }

  // SVG coordinates are relative to the visible series, with no monetary values
  // in titles/attributes. Flat balances stay on a horizontal line.
  function geometry(points) {
    const lo = points.reduce((v,p)=>Math.min(v,p.value), Infinity);
    const hi = points.reduce((v,p)=>Math.max(v,p.value), -Infinity);
    const start = points[0].stamp, duration = points.at(-1).stamp-start;
    return points.map(p=>({
      x: (p.stamp-start)/duration*100,
      y: hi === lo ? 50 : 8 + (hi-p.value)/(hi-lo)*84
    }));
  }
  function plot(coords, mini=false) {
    const id = 'eqv-'+(++seq);
    const path = coords.map((p,i)=>(i?'L':'M') + p.x.toFixed(3)+' '+p.y.toFixed(3)).join(' ');
    const grid = [12,37,62,87].map(y=>`M0 ${y} H100`).join(' ');
    return `<svg class="eqv-series" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="${id}-fill" x1="0" y1="0" x2="0" y2="1">
          <stop stop-color="var(--eqv-end)" stop-opacity=".24"/>
          <stop offset=".95" stop-color="var(--eqv-start)" stop-opacity=".015"/>
        </linearGradient>
        <linearGradient id="${id}-line" gradientUnits="userSpaceOnUse" x1="0" x2="100">
          <stop stop-color="var(--eqv-start)"/><stop offset="1" stop-color="var(--eqv-end)"/>
        </linearGradient>
      </defs>
      ${mini ? '' : `<path d="${grid}" fill="none" stroke="var(--eqv-grid)" stroke-width="1" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>`}
      <path d="${path} L100 100 H0 Z" fill="url(#${id}-fill)"/>
      <path d="${path}" fill="none" stroke="url(#${id}-line)" stroke-width="${mini ? 1.8 : 2.8}" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }
  function move(a, mini=false) {
    const total = a.positionCount ?? a.positions.length;
    const partial = a.partialDay || a.positionsKnown === false;
    return `<span class="eqv-move"><b class="${tone(a.day)}">${Number.isFinite(a.day) ? signed(a.day) : '—'}</b>
      <span>Stock move${mini ? '' : ' today'}${partial ? ' · partial' : ''}</span>
      ${mini ? '' : `<span>${a.dayCoverage}/${total} quoted</span>`}</span>`;
  }
  function cards(brief, points) {
    return `<div class="eqv-cards">${brief.accounts.map(a=>{
      const agentic = a.account === 'agentic';
      const icon = agentic ? 'M12 2 21 7V17L12 22 3 17V7Z M3 7 12 12 21 7 M12 12V22 M7.5 4.5 16.5 9.5'
        : 'M2 20 12 3 22 20 12 15Z M12 3V15';
      const spark = points.length > 1 ? `<span class="eqv-mini-plot">${plot(geometry(points.map(p=>({stamp:p.stamp,value:p[a.account]}))),true)}</span>` : '';
      return `<button type="button" class="eqv-card eqv-${a.account}" data-ex-route="accounts" data-ex-account="${a.account}">
        <span class="eqv-card-name"><svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.7"><path d="${icon}"/></svg>${names[a.account]} <svg width="16" height="16" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19 19 5M5 5H19V19"/></svg></span>
        <span class="eqv-balance"><strong>${money(a.equity)}</strong>${spark}</span>
        ${move(a,true)}
      </button>`;
    }).join('')}</div>`;
  }

  function bind(plot, rows, coords) {
    const marker = plot.querySelector('.eqv-pin');
    const label = plot.querySelector('.eqv-tip');
    const date = label.querySelector('span'), value = label.querySelector('strong');
    let cursor = rows.length-1;
    function select(i, show=true) {
      cursor = Math.min(rows.length-1, Math.max(0,i));
      const {x,y} = coords[cursor];
      marker.style.left = x+'%';
      marker.style.top = y+'%';
      label.hidden = !show;
      label.style.left = x+'%';
      label.style.transform = `translateX(-${x}%)`;
      label.style.top = y < 48 ? 'auto' : '0';
      label.style.bottom = y < 48 ? '0' : 'auto';
      date.textContent = day.format(rows[cursor].stamp);
      value.textContent = money(rows[cursor].value);
      plot.setAttribute('aria-valuenow', cursor+1);
      plot.setAttribute('aria-valuetext', date.textContent);
    }
    const pick = e => {
      const rect = plot.getBoundingClientRect();
      const x = (e.clientX-rect.left)/rect.width*100;
      const i = coords.reduce((best,p,j)=>Math.abs(p.x-x)<Math.abs(coords[best].x-x)?j:best,0);
      if (i!==cursor || label.hidden) select(i);
    };
    const reset = () => select(rows.length-1,false);
    plot.onpointerdown = e => { plot.setPointerCapture(e.pointerId); pick(e); };
    plot.onpointermove = e => { if (e.pointerType==='mouse' || e.buttons) pick(e); };
    plot.onpointerleave = e => { if(e.pointerType==='mouse') reset(); };
    plot.onblur = plot.onpointercancel = reset;
    plot.onkeydown = e => {
      const delta = {ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,Home:-rows.length,End:rows.length};
      if (e.key==='Escape') return reset();
      if (!Object.hasOwn(delta,e.key)) return;
      e.preventDefault();
      select(cursor+delta[e.key]);
    };
    reset();
  }

  function render(host, {account='both', compact=false, cards:withCards=!compact, brief}={}) {
    if (!host) return;
    const data = w.__DATA;
    if (!data || !Object.hasOwn(names,account)) {host.replaceChildren();return;}
    brief ||= M.dailyBrief(data,w.__SNAP);
    const both = account === 'both', a = both ? brief : brief.accounts.find(x=>x.account===account);
    const points = history(data,account);
    const period = selection.get(account) || (interval(points,'1M').length < 2 ? 'All' : '1M');
    const rows = interval(points,period);
    const enough = rows.length > 1;
    const coords = enough ? geometry(rows) : [];
    const first = rows[0], last = rows.at(-1);
    const delta = enough ? last.value-first.value : null;
    const heading = compact ? '' : `<div class="eqv-equity"><span>${names[account]} net equity</span><strong>${money(a.equity)}</strong>${move(a)}</div>`;
    const title = compact ? names[account]+' balance change' : 'Balance change';
    const tipId = 'eqv-readout-'+(++seq);
    const chart = enough ? `
      <div class="eqv-plot" role="slider" tabindex="0" aria-label="${names[account]} recorded balance by date" aria-describedby="${tipId}" aria-valuemin="1" aria-valuemax="${rows.length}">
        ${plot(coords)}<i class="eqv-pin"></i>
        <div class="eqv-tip" id="${tipId}" aria-live="polite" hidden><span></span><strong></strong></div>
      </div>
      <div class="eqv-dates"><span>${day.format(first.stamp)}</span><span>${day.format(last.stamp)}</span></div>` :
      `<div class="eqv-empty">${last ? 'One record on '+day.format(last.stamp)+'.' : 'No '+(both?'matched ':'')+'observations.'} Two ${both?'matching ':''}dates are needed for a chart.</div>`;
    const controls = points.length < 2 ? '' : `<div class="eqv-ranges" role="group" aria-label="Balance history range">${periods.map(p=>
      `<button type="button" data-eqv-period="${p}" aria-pressed="${period===p}">${p}</button>`).join('')}</div>`;
    host.innerHTML = `<section class="eqv-view${compact?' eqv-compact':''}" data-priv="on" aria-label="${names[account]} equity">
      <div class="eqv-panel">
        ${heading}
        <div class="eqv-heading"><div><strong>${title}</strong><span data-refresh-feed="${both?'snapshot':'account'}"></span></div>
          <b class="eqv-delta ${tone(delta)}">${enough?signed(delta):'—'}</b></div>
        ${chart}${controls}
        <div class="eqv-caption">${rows.length} ${both?'matched ':''}daily ${rows.length===1?'record':'records'} · Includes deposits and withdrawals</div>
      </div>
      ${both && withCards ? cards(brief,rows) : ''}
    </section>`;
    if (enough) bind(host.querySelector('.eqv-plot'),rows,coords);
    for (const btn of host.querySelectorAll('[data-eqv-period]')) btn.onclick=()=>{
      if (period===btn.dataset.eqvPeriod) return;
      selection.set(account,btn.dataset.eqvPeriod);
      render(host,{account,compact,cards:withCards});
      host.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
    };
  }

  w.PFEquityView = Object.freeze({render});
})(window);
