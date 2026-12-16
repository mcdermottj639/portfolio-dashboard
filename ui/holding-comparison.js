(function () {
  'use strict';
  // Read-only Actions summary. The account and research renderers own the source
  // records. A missing held plan never falls through to new-entry or order prices.
  const $ = id => document.getElementById(id);
  const M = window.PFExperienceModel;
  const applied = new WeakMap();
  const esc = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
  const num = n => (n>0?'+':n<0?'−':'')+Math.abs(n).toFixed(2);
  const price = n => n>0 ? money.format(n) : '—';
  const chart = (sym, summary, info) => `<details class="hc-row" data-hc-symbol="${esc(sym)}">
    <summary><strong>${esc(sym)}</strong>${summary}<span class="hc-arrow" aria-hidden="true"></span></summary>
    <div class="hc-detail"><span>${info}</span><button type="button" data-pj-go="analyze" data-pj-sym="${esc(sym)}">Analyze ${esc(sym)}</button></div>
  </details>`;
  const note = (message, warning=false) => `<p class="hc-note${warning?' hc-warn':''}">${esc(message)}</p>`;
  const clock = iso => M.age(iso)===null ? 'unknown' : M.stamp(iso)?.text || 'unknown';

  function apex(data, snap, positions) {
    const book = window.__PF_APEX_REVIEW, held = window.__APEX_TGT?.heldLevels;
    if (!book?.cfg?.exitLevels || book.sourceData!==data || book.sourceSnap!==snap ||
        book.generatedAt!==data.generatedAt || !Array.isArray(held)) return note('Held research unavailable.');
    const fresh = iso => window.Apex.priceIsFresh({snapAgeMin:M.age(iso)});
    const owners=[], missing=[], unpriced=[], rows=[];
    for (const {symbol,px} of positions) {
      if (symbol===book.cfg.core || window.sdOwnerHold?.(symbol)) { owners.push(symbol); continue; }
      const record=held.find(r=>r?.sym===symbol);
      const {stop,tp1}=window.Apex.exitLevelsFor(book.cfg,symbol)||{};
      if (!record || !(stop>0 && tp1>stop) || stop!==M.number(record.stop) || tp1!==M.number(record.tp1)) {
        missing.push(symbol); continue;
      }
      if (!(px>0)) { unpriced.push(symbol); continue; }
      const quote=data.quotes?.[symbol]?._fetchedAt;
      const approx=!fresh(data.generatedAt)||!fresh(quote);
      const distance=(px-stop)/px*100, frac=Math.min(1,Math.max(0,(px-stop)/(tp1-stop)));
      const label=px<stop?'Below stop':px===stop?'At stop':px>tp1?'Above target':px===tp1?'At target':null;
      const value=(approx?'≈':'')+price(px);
      const summary=`<span class="hc-range">
        <span class="hc-track" aria-hidden="true"><i style="--hc-progress:${frac}"></i></span>
        <span class="hc-prices"><span>${price(stop)}</span><b>${value}</b><span>${price(tp1)}</span></span>
      </span><span class="hc-number">${label?`<b>${label}</b>`:`<b>${distance.toFixed(1)}%</b><small>to stop</small>`}</span>`;
      const info=`Stop ${price(stop)} · Quote ${value} · Target ${price(tp1)}<br>
        Quote time ${esc(clock(quote))} · ${esc(M.heldStamp(record))}${record.carriedForward?' · Carried forward':''}`;
      rows.push({distance,approx,html:chart(symbol,summary,info)});
    }
    rows.sort((a,b)=>a.distance-b.distance);
    return (rows.length?`<div class="hc-key"><span>Stop</span><span>Snapshot price</span><span>Target</span></div>
      <div class="hc-list">${rows.map(r=>r.html).join('')}</div>`+
      note('Sorted by the decline to the research stop. Levels are separate from broker orders.')+
      (rows.some(r=>r.approx)?note('≈ Older quote or unconfirmed quote time.',true):''):'')+
      (missing.length?note('Range unavailable · '+missing.join(', ')):'')+
      (unpriced.length?note('Price unavailable · '+unpriced.join(', ')):'')+
      (owners.length?note('Managed by you · '+owners.join(', ')):'');
  }

  function agentic(data, positions) {
    const model=window.__pfAgenticAllocation?.(), account=data.agentic;
    if (!model?.rows?.length) return note('Allocation plan unavailable.');
    // The canonical model may estimate equity from cash and reported values.
    // Do not show that fallback if any part of its denominator is missing.
    if (!(M.number(account.equity)>0) && (M.number(account.cash)===null ||
        account.positions.some(p=>M.number(p?.qty)>0 && !(M.number(p.value)>0))))
      return note('Incomplete account value. Weight comparisons are paused.',true);
    const missing=[], outside=[], rows=[];
    let parked='';
    for (const {symbol} of positions) {
      const t=model.rows.find(x=>x.sym===symbol);
      if (!t && symbol===model.parked) { parked=symbol; continue; }
      if (!t) { outside.push(symbol); continue; }
      if (![t.drift,t.cur,t.tgt].every(Number.isFinite)) { missing.push(symbol); continue; }
      rows.push(t);
    }
    rows.sort((a,b)=>Math.abs(b.drift)-Math.abs(a.drift));
    const scale=Math.max(1,...rows.map(t=>Math.abs(t.drift)));
    const charts=rows.map(t=>{
      const size=50*Math.abs(t.drift)/scale;
      const summary=`<span class="hc-drift" aria-hidden="true"><i class="${t.drift<0?'hc-below':'hc-above'}" style="width:${size}%"></i></span>
        <span class="hc-number"><b>${num(t.drift)} pp</b>${t.phaseOut?'<small>Phasing out</small>':''}</span>`;
      const info=`Held ${t.cur.toFixed(2)}% · Target ${t.tgt.toFixed(2)}%<br>${esc(t.status)}`;
      return chart(t.sym,summary,info);
    }).join('');
    const stamp=M.freshnessStamps(data,'agentic').find(s=>s.key==='research');
    const warning=!stamp||(stamp.dateOnly&&stamp.iso>M.easternDay())||clock(model.asOf)==='unknown' ? note('Research date unknown.',true) :
      note('Target · '+stamp.text+(stamp.state==='stale'?' · stale':''),stamp.state==='stale');
    return warning+(charts?`<div class="hc-key"><span>Below target</span><span>Above target</span></div>
      <div class="hc-list">${charts}</div>`+note('Held weight minus target in percentage points. Monitoring only.'):'')+
      (missing.length?note('Allocation unavailable · '+missing.join(', ')):'')+
      (outside.length?note('Outside the allocation · '+outside.join(', ')):'')+
      (parked?note('Temporary parking · '+parked):'');
  }

  function render(account) {
    const main=account==='main', data=window.__DATA, snap=window.__SNAP;
    const source=data?.[account], raw=main?snap?.enriched:source?.positions;
    if (!source||!Array.isArray(raw)) return note('Holdings unavailable.');
    if (source.positionsCarried) return note('Positions were carried forward. Comparisons are paused.',true);
    const {positions}=M.snapshot(data,snap,account);
    if (!positions.length) return note(raw.length?'Position details unavailable.':'No open holdings.');
    return main?apex(data,snap,positions):agentic(data,positions);
  }

  // Called by the existing account workspace on navigation and source changes.
  // Keep expanded rows and avoid writing again after the privacy walker runs.
  function refresh() {
    const view=window.PFExperience, account=view?.account, main=account==='main';
    const anchor=main?document.querySelector('#picks-app > [data-apex-rules-card]'):$('b-agp-park')?.closest('.card');
    let el=$('hc-comparison');
    if (view?.route!=='plan'||!anchor||!document.documentElement.classList.contains('ws-on')) {
      el?.remove(); return;
    }
    if (el?.dataset.hcAccount!==account) { el?.remove(); el=null; }
    if (!el) {
      el=document.createElement('section');
      el.id='hc-comparison';
      el.className='ws-block hc-panel';
      el.dataset.hcAccount=account;
      el.dataset.ws='actions';
      el.dataset.priv='on';
      el.setAttribute('aria-labelledby','hc-heading');
    }
    let content;
    try { content=render(account); }
    catch (_) { content=note('Holding comparisons unavailable.'); }
    if (applied.get(el)!==content) {
      const open=new Set([...el.querySelectorAll('details[open]')].map(x=>x.dataset.hcSymbol));
      el.innerHTML=`<div class="hc-header"><div>
        <h2 id="hc-heading">${main?'Price vs. research levels':'Weight drift'}</h2>
        <div data-refresh-feed="${main?'held':'account'}"></div></div>
        <button type="button" data-ex-route="acctresearch">Research</button></div>${content}`;
      for (const d of el.querySelectorAll('details')) if (open.has(d.dataset.hcSymbol)) d.open=true;
      applied.set(el,content);
    }
    if (anchor.nextElementSibling!==el) anchor.after(el);
  }
  window.PFHoldingComparison=Object.freeze({refresh});
  const recheckAge=()=>{if (!document.hidden && $('hc-comparison')) refresh();};
  document.addEventListener('visibilitychange',recheckAge);
  setInterval(recheckAge,60000);
  refresh();
})();
