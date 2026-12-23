/* Read-only holdings explorer. All marks belong to the currently loaded snapshot. */
(function (w) {
  'use strict';
  const accounts = {both:'Both accounts',main:'Apex',agentic:'Agentic'};
  const modes = {value:'Value',impact:'Impact',total:'Total'};
  const icons = {
    bubble:'<circle cx="8" cy="8" r="6"/><circle cx="17" cy="16" r="4.5"/><circle cx="6" cy="19" r="2.5"/>',
    tile:'<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M11 3v18m0-8h10"/>',
    list:'<path d="M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5"/>'
  };
  const memory = new Map(), mounts = new WeakMap();
  const usd = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
  const qty = new Intl.NumberFormat('en-US',{maximumFractionDigits:6});
  const px = n => Number.isFinite(n) ? usd.format(n) : '—';
  const change = n => (n > 0 ? '+' : '') + px(n);
  const pct = n => Number.isFinite(n) ? (n>0?'+':'') + n.toFixed(2)+'%' : '—';
  const ratio = (value, total) => value>0 && total>0 ? (100*value/total).toFixed(1)+'%' : '—';
  const tone = n => n>0?'gain':n<0?'loss':'flat';
  const sum = values => values.length && values.every(Number.isFinite) ? values.reduce((a,b)=>a+b,0) : null;
  const ticker = s => typeof s==='string' && /^[A-Z][A-Z0-9.-]{0,14}$/.test(s);
  function setting(key,allowed,fallback) {
    try {
      const val = localStorage.getItem('pf-atlas-'+key);
      if (Object.hasOwn(allowed,val)) return val;
    } catch (_) {}
    return fallback;
  }
  function remember(key,val) {
    try { localStorage.setItem('pf-atlas-'+key,val); } catch (_) {}
  }

  // Circle areas are proportional to weights. Keep the best collision-free
  // size across a few deterministic layouts, preferring a central focal point.
  function pack(weights,w,h,gap=6) {
    const n=weights.length, total=weights.reduce((s,v)=>s+v,0);
    if (!n || !(w>0 && h>0 && total>0)) return [];
    if (n===1) return [{x:w/2,y:h/2,r:Math.min(w,h)/2}];
    const ids=weights.map((_,i)=>i).sort((i,j)=>weights[j]-weights[i]);
    const r=ids.map(i=>Math.sqrt((weights[i]/total)*w*h/Math.PI));
    const x=new Float64Array(n), y=new Float64Array(n);
    const ans=weights.map(()=>({x:0,y:0,r:0}));
    const cap=Math.min(.94, Math.min(w,h)/(2*r[0]));
    let best=-1;
    // Spiral starts use different angles and mirrored orientations so the
    // collision relaxation can discover several distinct arrangements.
    for(let trial=0;trial<(n>18?4:10);trial++){
      for(let i=0;i<n;i++){
        const angle=trial*1.37+i*(2.39996+(trial%5-2)*.17);
        const rad=.47*Math.sqrt(i/n);
        x[i]=w*(.5+rad*Math.cos(angle));
        y[i]=h*(.5+rad*Math.sin(angle));
      }
      let size=cap*.82, step=cap*.12;
      for(let iter=0;iter<100;iter++){
        let fit=cap;
        for(let i=0;i<n;i++){
          for(let j=0;j<i;j++){
            const dx=x[i]-x[j],dy=y[i]-y[j],sum=r[i]+r[j];
            const d2=dx*dx+dy*dy,need=sum*size+gap;
            if(d2<need*need){
              const d=Math.sqrt(d2)||.000001;
              const f=(need-d)*.54/d;
              x[i]+=dx*f; y[i]+=dy*f;
              x[j]-=dx*f; y[j]-=dy*f;
            }
          }
        }
        for(let i=0;i<n;i++){
          const a=r[i]*size;
          x[i]=Math.min(w-a,Math.max(a,x[i]));
          y[i]=Math.min(h-a,Math.max(a,y[i]));
        }
        if(iter%5!==4) continue;
        // Check all constraints again after projection. Shrink all radii by
        // the same factor to remove any residual overlap exactly.
        for(let i=1;i<n;i++) for(let j=0;j<i;j++){
          const dx=x[i]-x[j],dy=y[i]-y[j];
          fit=Math.min(fit,(Math.sqrt(dx*dx+dy*dy)-gap)/(r[i]+r[j]));
        }
        fit=Math.min(fit,size);
        const score=fit-.09*Math.hypot(x[0]/w-.5,y[0]/h-.5);
        if(fit>0 && score>best){
          best=score;
          let l=w,t=h,b=h,rt=w;
          for(let i=0;i<n;i++){
            const p=ans[ids[i]],a=p.r=fit*r[i];
            p.x=x[i]; p.y=y[i];
            l=Math.min(l,x[i]-a); rt=Math.min(rt,w-x[i]-a);
            t=Math.min(t,y[i]-a); b=Math.min(b,h-y[i]-a);
          }
          for(const p of ans){p.x+=(rt-l)/2; p.y+=(b-t)/2;}
        }
        step*=.84;
        size=Math.min(cap,fit+step);
        if(fit>=cap-.00001) break;
      }
    }
    return ans;
  }

  // Preserve the account attached to each lot even for tickers in both accounts.
  // A missing cost, quote or account must not create a zero or a spurious return.
  function model(scope) {
    const M=w.PFExperienceModel, data=w.__DATA, snap=w.__SNAP;
    const brief=M.dailyBrief(data,snap);
    const held = {main:Array.isArray(snap?.enriched)?snap.enriched:[],agentic:M.agenticPositionRows(data)};
    const books=new Map(), positions=new Map(), gaps=[];
    for (const a of brief.accounts) {
      if (!a.available || !a.positionsKnown) {
        if (scope==='both'||a.account===scope) gaps.push(accounts[a.account]+' unavailable');
        books.set(a.account,null);
        continue;
      }
      if (data?.[a.account]?.positionsCarried && (scope==='both'||a.account===scope))
        gaps.push(accounts[a.account]+' positions carried forward');
      books.set(a.account,a.positions.length ? sum(a.positions.map(p=>p.value)) : 0);
      if (scope!=='both' && scope!==a.account) continue;
      for (const p of a.positions) {
        const name=String(p.symbol||'').trim().toUpperCase();
        if (!ticker(name)) continue;
        const line=held[a.account].find(r=>r?.symbol===name && M.number(r.qty)===p.qty);
        const cost=M.number(line?.cost), quote=data?.quotes?.[name];
        const lot={...p,symbol:name,account:a.account, cost:cost>0?cost:null,
          day:p.px>0 && !quote?.stale ? p.day : null};
        if (!positions.has(name)) positions.set(name,[]);
        positions.get(name).push(lot);
      }
    }
    const rows=[];
    for (const [symbol,sources] of positions) {
      const value=sum(sources.map(s=>s.value)), day=sum(sources.map(s=>s.day));
      const cost=sum(sources.map(s=>s.cost));
      const gain=value>0 && cost>0 ? value-cost : null;
      const label=sources.length>1 ? 'Both accounts' : accounts[sources[0].account];
      rows.push({symbol,sources,label,value,day,gain,total:gain===null?null:gain/cost*100});
    }
    const all=sum([...books.values()]);
    return {rows:w.PFTodayModel.holdings({positions:rows}),books,all,gaps};
  }

  function history(symbol) {
    const bars=w.__DATA?.hist?.day?.[symbol];
    if (!Array.isArray(bars)) return '';
    const closes=new Map();
    for (const bar of bars) {
      if (!bar || bar.interpolated || bar.live || (bar.symbol && bar.symbol!==symbol)) continue;
      if (bar.session && !['reg','regular'].includes(bar.session)) continue;
      const t=bar.begins_at??bar.t, n=w.PFExperienceModel.number(bar.close_price??bar.c);
      if (typeof t!=='string'||!Number.isFinite(Date.parse(t))||!(n>0)) continue;
      const day=t.slice(0,10);
      if (!/^\d{4}-\d\d-\d\d$/.test(day)) continue;
      closes.set(day,closes.has(day)&&closes.get(day)!==n?null:n);
    }
    const dates=[...closes.keys()].filter(t=>closes.get(t)>0).sort().slice(-30);
    if (dates.length<2) return '';
    const prices=dates.map(t=>closes.get(t)), min=Math.min(...prices), max=Math.max(...prices);
    const points=prices.map((v,i)=>(300*i/(prices.length-1)).toFixed(2)+','+(min===max?32:59-54*(v-min)/(max-min)).toFixed(2)).join(' ');
    const caption=`${dates.length} closes · ${dates[0]} – ${dates.at(-1)}`;
    return `<div class="pa-history ${tone(prices.at(-1)-prices[0])}"><svg role="img" aria-label="${symbol}, ${caption}" viewBox="0 0 300 64" preserveAspectRatio="none">
      <polygon fill="currentColor" opacity=".07" points="0,64 ${points} 300,64"/>
      <polyline fill="none" points="${points}" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
      </svg><small>${caption}</small></div>`;
  }

  // The tile layout uses the existing Today treemap. Bound the packing work on
  // dense universes, where a tiny circle would not fit even a ticker.
  function geometry(rows,bubbles,width,height) {
    if (bubbles && rows.length<=42) {
      const circles=pack(rows.map(p=>p.area),width,height,Math.min(8,width*.021));
      if (circles.length && circles.every(c=>c.r>0)) return circles.map(({x,y,r},i)=>
        ({row:rows[i],bubble:true,x:x-r,y:y-r,w:r*2,h:r*2}));
    }
    return w.PFTodayModel.treemap(rows.map(row=>({value:row.area,row})),width,height)
      .map(o=>({row:o.row,x:o.x*width/100+1.5,y:o.y*height/100+1.5,w:o.w*width/100-3,h:o.h*height/100-3}));
  }
  function draw(grid,rows,view,metric,selected) {
    const area=grid.clientWidth, height=grid.clientHeight;
    if (!area||!height) return;
    const cells=geometry(rows,view==='bubble',area,height);
    grid.innerHTML=cells.filter(c=>c.w>0&&c.h>0).map(c=>{
      const {row:r,w:width,h}=c;
      const label=metric==='impact'?change(r.day):pct(r.ret);
      const title=r.symbol;
      const size=Math.min(22,h*.19,width/(title.length*.79+1));
      const valueSize=Math.min(15,size*.8,width/(label.length*.66+1.4));
      const show=size>=11, showLabel=show&&valueSize>=10;
      const owner=Math.min(width,h)>=96 && showLabel ? `<small>${r.sources.length>1?'Both':r.label}</small>` : '';
      const heat=Math.min(1,Math.abs(r.ret)/(metric==='total'?20:4));
      return `<button class="pa-cell ${c.bubble?'pa-bubble':''} ${tone(r.ret)}" type="button"
        data-atlas-symbol="${title}" aria-pressed="${r.symbol===selected}" aria-label="${title}, ${r.label}, ${metric==='total'?'return on cost':'day move'} ${pct(r.ret)}"
        style="width:${width}px;height:${h}px;left:${c.x}px;top:${c.y}px;--pa-ink-pct:${(14+heat*49).toFixed(1)}%">
        ${owner}${show?`<b style="font-size:${size}px">${title}</b>`:''}
        ${showLabel?`<span style="font-size:${valueSize}px">${label}</span>`:''}
      </button>`;
    }).join('');
  }
  function list(rows,metric) {
    return rows.map(r=>`<button type="button" class="pa-row" data-atlas-symbol="${r.symbol}">
      <span><b>${r.symbol}</b><small>${r.label}</small></span>
      <b class="${tone(r.ret)}">${pct(r.ret)}</b>
      <b>${metric==='impact'?change(r.day):metric==='total'?change(r.gain):px(r.value)}</b>
    </button>`).join('');
  }
  function detail(r,model,index,n) {
    const unique=r.sources.length===1;
    const amount=(label,figure,style='')=>`<div><small>${label}</small><b class="${style}">${figure}</b></div>`;
    const quote=w.__DATA?.quotes?.[r.symbol];
    const stamp=w.PFExperienceModel.stamp(quote?._fetchedAt)?.text||'unknown';
    return `<div class="pa-track">
        <button type="button" data-atlas-step="-1" aria-label="Previous stock" ${n===1?'disabled':''}>‹</button>
        <strong>${r.symbol} <small>${index+1} of ${n}</small></strong>
        <button type="button" data-atlas-step="1" aria-label="Next stock" ${n===1?'disabled':''}>›</button>
        <button type="button" data-atlas-close aria-label="Close stock details">×</button>
      </div>
      <div class="pa-quote"><span data-priv="market">${unique&&r.sources[0].px>0?px(r.sources[0].px):r.label}</span>
        <b class="${tone(r.changePct)}">${pct(r.changePct)}</b><small>vs. prior close</small>
      </div>
      <small>Quote updated ${stamp}${quote?.stale?' · stale':''}</small>
      ${history(r.symbol)}
      <div class="pa-figures">${amount('Market value',px(r.value))}${amount('Day impact',change(r.day),tone(r.day))}
        ${amount('Open gain',change(r.gain),tone(r.gain))}${amount('Return on cost',pct(r.total),tone(r.total))}</div>
      ${r.sources.map(s=>`<div class="pa-owner">
        <div class="pa-lot"><b>${accounts[s.account]}</b><span data-priv="val">${qty.format(s.qty)}</span> shares<span>${px(s.value)}</span></div>
        <div class="pa-share">${ratio(s.value,model.books.get(s.account))} of ${accounts[s.account]} stocks${!unique&&s.px>0?`<span data-priv="market">${px(s.px)} per share</span>`:''}</div>
        <div class="pa-links">
          <button type="button" data-atlas-action="position" data-owner="${s.account}">${accounts[s.account]} position</button>
          <button type="button" data-atlas-action="analyze" data-owner="${s.account}">Analyze${unique?'':' · '+accounts[s.account]}</button>
        </div>
      </div>`).join('')}
      <small>${model.all>0?ratio(r.value,model.all)+' of stock value across both accounts. ':''}Stock weights exclude cash and options.</small>`;
  }


  function explore(host,{account='both'}={}) {
    if (!host || !Object.hasOwn(accounts,account)) return;
    const state=memory.get(account)||{
      view:setting('view',icons,'bubble'),metric:setting('metric',modes,'value'),
      scope:account,selected:null,expanded:false,listTop:0
    };
    memory.set(account,state);
    state.observer?.disconnect();
    const data=model(state.scope);
    if (account!=='both') data.all=null;
    mounts.set(host,account);
    const {metric,view}=state;
    const rows=data.rows.map(r=>({...r,
      ret:metric==='total'?r.total:r.changePct,
      area:metric==='impact'?(r.day===null?null:Math.abs(r.day)):r.value
    })).sort((a,b)=>(b.area??-1)-(a.area??-1));
    const plotted=rows.filter(r=>r.area>0);
    const first=rows.find(r=>r.symbol===state.selected)||rows[0];
    if (state.selected!==first?.symbol) state.expanded=false;
    state.selected=first?.symbol;
    const views={bubble:'Bubbles',tile:'Tiles',list:'List'};
    const group=(key,options)=>`<div role="group" class="pa-group" aria-label="${key==='view'?'Map style':'Map measure'}">
      ${Object.entries(options).map(([k,label])=>`<button type="button" data-atlas-${key}="${k}" aria-pressed="${state[key]===k}" aria-label="${label}" title="${label}">${key==='view'?`<svg viewBox="0 0 24 24" aria-hidden="true">${icons[k]}</svg>`:label}</button>`).join('')}
    </div>`;
    const empty=!rows.length?(data.gaps.length?'Positions unavailable':'No open stock positions'):
      metric==='impact'?'No nonzero day moves to plot':'No priced holdings to plot';
    const legend=metric==='value'?'Size by value · Day change':metric==='impact'?'Size by daily gain or loss':'Size by value · Return on cost';
    // Keep the picker independent of plot geometry and order. Even an unpriced
    // or flat holding can be opened without changing the account or measure.
    const symbols=rows.map(r=>r.symbol).sort();
    const picker=symbols.length?`<select data-atlas-pick aria-label="Find a holding by ticker" aria-description="Use the arrow keys to browse, Enter to open, or Escape to cancel.">
      <option value="" disabled selected>Find holding</option>
      ${symbols.map(sym=>`<option value="${sym}">${sym}</option>`).join('')}
    </select>`:'';
    const root=document.createElement('section');
    root.className='pf-atlas';
    root.setAttribute('data-priv','on');
    root.setAttribute('aria-label','Holdings map');
    root.innerHTML=`<div class="pa-head">
      <div><h2>Holdings map</h2><small data-refresh-feed="${account==='both'?'snapshot':'account'}"></small></div>
      ${account==='both'?`<select data-atlas-account aria-label="Holdings map account">
        ${Object.entries(accounts).map(([key,label])=>`<option value="${key}" ${key===state.scope?'selected':''}>${label}</option>`).join('')}
      </select>`:`<b>${accounts[account]}</b>`}
    </div>
    ${data.gaps.length?`<p class="pa-warning">${data.gaps.join(' · ')}</p>`:''}
    <div class="pa-body">
      <div class="pa-main">
        <div class="pa-tools">${group('metric',modes)}${group('view',views)}</div>
        <div class="pa-field ${view==='list'?'pa-list':''}">
        ${view==='list'&&rows.length?list(rows,metric):plotted.length?'<div class="pa-grid"></div>':`<p>${empty}.</p>`}
        </div>
        <div class="pa-legend"><div><span>${view==='list'?(metric==='total'?'Return on cost · Open gain':metric==='impact'?'Day change · Day impact':'Day change · Value'):legend}</span>
          <span>${view==='list'?rows.length+' stocks':plotted.length+' / '+rows.length+' shown'}</span></div>${picker}
        </div>
        ${view!=='list'&&rows.length&&plotted.length<rows.length?'<button type="button" class="pa-all" data-atlas-all>See all positions in List</button>':''}
        ${rows.length&&rows.some(r=>r.ret===null)?`<small class="pa-note">— indicates missing ${metric==='total'?'cost or value':'day quotes'}.</small>`:''}
      </div>
      <div class="pa-selected" aria-live="polite"></div>
    </div>`;
    host.replaceChildren(root);
    // The List scrolls inside its own box. Keep the place when Today redraws each minute.
    const field=root.querySelector('.pa-list');
    if (field) {
      field.scrollTop=state.listTop;
      field.addEventListener('scroll',()=>{state.listTop=field.scrollTop;},{passive:true});
    }
    const grid=root.querySelector('.pa-grid');
    const selected=root.querySelector('.pa-selected');

    function show(symbol) {
      const index=rows.findIndex(r=>r.symbol===symbol);
      if (index<0) return;
      const r=rows[index];
      state.selected=symbol;
      root.querySelectorAll('[data-atlas-symbol]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.atlasSymbol===symbol)));
      root.classList.toggle('pa-open',state.expanded);
      selected.innerHTML=state.expanded?detail(r,data,index,rows.length):
        `<button type="button" class="pa-peek" data-atlas-expand aria-expanded="false">
          <span><b>${symbol}</b><small>${r.label}</small></span>
          <span><b class="${tone(r.ret)}">${change(metric==='total'?r.gain:r.day)}</b>
          <small>${metric==='total'?'Open gain':'Day impact'}</small></span>
          <span aria-hidden="true">›</span>
        </button>`;
      w.__privScan?.();
    }

    if (grid) {
      let previous='';
      function resize() {
        if (!grid.isConnected||!grid.clientWidth) return;
        const dims=grid.clientWidth+'x'+grid.clientHeight;
        if (previous===dims) return;
        previous=dims;
        draw(grid,plotted,view,metric,state.selected);
      }
      state.observer=new ResizeObserver(resize);
      state.observer.observe(grid);
      resize();
    }
    if (first) show(first.symbol);

    function update(key,value) {
      state[key]=value;
      state.listTop=0;
      if (key==='scope') {
        state.selected=null;
        state.expanded=false;
      } else remember(key,value);
      explore(host,{account});
      host.querySelector(key==='scope'?'[data-atlas-account]':`[data-atlas-${key}="${value}"]`)?.focus({preventScroll:true});
    }
    const finder=root.querySelector('[data-atlas-pick]');
    let fromPicker=false;
    function reveal(el) {
      el.focus({preventScroll:true});
      // __pfTopOffset includes the pinned half of Folded and the active Book pane.
      // Wait for Duo to re-pin after replacing the detail card.
      w.requestAnimationFrame(()=>w.requestAnimationFrame(()=>{
        if (!el.isConnected||document.activeElement!==el) return;
        const top=(w.__pfTopOffset?.()||90)+10;
        const rect=el.getBoundingClientRect();
        if (rect.top<top || rect.bottom>w.innerHeight-85)
          w.scrollBy({top:rect.top-top,behavior:'instant'});
      }));
    }
    // Closed native selects fire change on every arrow or type-ahead match.
    // Leave focus on the select until Enter. A tap still opens immediately.
    let browsing=false;
    function openPicked() {
      const symbol=finder.value;
      browsing=false;
      finder.value='';
      if (!symbols.includes(symbol)) return;
      state.expanded=true;
      fromPicker=true;
      show(symbol);
      reveal(selected.querySelector('[data-atlas-close]'));
    }
    function cancelBrowse() {
      if (browsing) finder.value='';
      browsing=false;
    }
    finder?.addEventListener('keydown',e=>{
      if (e.key==='Escape' || e.key==='Tab') return cancelBrowse();
      if (e.key==='Enter' && finder.value && !e.isComposing) {
        e.preventDefault();
        openPicked();
        return;
      }
      browsing=!e.altKey && !e.metaKey && !e.ctrlKey &&
        (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'].includes(e.key) ||
         (e.key.length===1 && e.key!==' '));
    });
    finder?.addEventListener('blur',cancelBrowse);
    finder?.addEventListener('pointerdown',cancelBrowse);
    root.addEventListener('change',e=>{
      if (e.target===finder && !browsing) openPicked();
      if (e.target.matches('[data-atlas-account]') && Object.hasOwn(accounts,e.target.value)) update('scope',e.target.value);
    });
    root.addEventListener('click',e=>{
      const button=e.target.closest('button');
      if (!button) return;
      const d=button.dataset;
      if (d.atlasMetric) return update('metric',d.atlasMetric);
      if (d.atlasView||button.hasAttribute('data-atlas-all')) return update('view',d.atlasView||'list');
      if (d.atlasAction) {
        const r=rows.find(x=>x.symbol===state.selected), account=d.owner;
        if (!r?.sources.some(s=>s.account===account)) return;
        const route=d.atlasAction==='position'?'holdings':'analyze';
        const origin=route==='analyze'&&['apex','agentic'].includes(w.PFExperience.area)?account:null;
        w.PFExperience.navigate(route,{account,origin});
        if (w.PFExperience.account!==account||w.PFExperience.route!==route) return;
        if (route==='holdings') w.PFExperience.focusHolding(r.symbol);
        else {
          w.PFJourney?.select(r.symbol);
          w.runAnalysis?.(r.symbol);
        }
        return;
      }
      if (button.hasAttribute('data-atlas-close')) {
        state.expanded=false;
        show(state.selected);
        if (fromPicker) reveal(finder);
        else root.querySelector('[data-atlas-expand]')?.focus({preventScroll:true});
        fromPicker=false;
        return;
      }
      if (d.atlasStep) {
        const i=rows.findIndex(r=>r.symbol===state.selected);
        show(rows[(i+Number(d.atlasStep)+rows.length)%rows.length].symbol);
        selected.querySelector(`[data-atlas-step="${d.atlasStep}"]`)?.focus({preventScroll:true});
        return;
      }
      if (d.atlasSymbol||button.hasAttribute('data-atlas-expand')) {
        state.expanded=true;
        fromPicker=false;
        show(d.atlasSymbol||state.selected);
        const close=selected.querySelector('[data-atlas-close]');
        close?.focus({preventScroll:true});
        // Beside a scrolled map the card can start above the visible area, so move either way.
        const bounds=selected.getBoundingClientRect(), above=bounds.top-(w.__pfTopOffset?.()||90)-12;
        const offset=above<0?above:Math.max(0,Math.min(above,bounds.bottom-w.innerHeight+90));
        if (offset) w.scrollBy(0,offset);
      }
    });
  }
  function select(host,symbol,scope) {
    const key=mounts.get(host), sym=String(symbol||'').trim().toUpperCase();
    if (!key || !ticker(sym)) return false;
    const target=key==='both' && Object.hasOwn(accounts,scope) ? scope : key;
    if (!model(target).rows.some(r=>r.symbol===sym)) return false;
    const state=memory.get(key);
    state.scope=target;
    state.selected=sym;
    state.expanded=true;
    explore(host,{account:key});
    const panel=host.querySelector('.pa-selected');
    panel?.querySelector('[data-atlas-close]')?.focus({preventScroll:true});
    panel?.scrollIntoView({block:'start'});
    return !!panel;
  }

  w.PFAtlas=Object.freeze({render:explore,select});

})(window);
