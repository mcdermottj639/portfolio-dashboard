/* v326 · read-only views of the existing published snapshot. */
(function(w){
  'use strict';
  const M=w.PFExperienceModel, T=w.PFTodayModel;
  if(!M||!T)return;
  const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
  const money=v=>Number.isFinite(v)?(v>=.005?'+':'')+usd.format(v):'—';
  const tone=v=>v>=.005?'plus':v<=-.005?'minus':'flat';
  const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const recent={scope:'both',sign:'net',all:false};
  function contribution(host,brief) {
    const accept=s=>recent.scope==='both'||s.account===recent.scope;
    const positions=brief.positions.map(row=>{
      const sources=row.sources.filter(accept).map(s=>
        s.px>0&&!w.__DATA?.quotes?.[row.symbol]?.stale?s:{...s,day:null});
      const priced=sources.filter(s=>Number.isFinite(s.day));
      return {symbol:row.symbol,sources,day:priced.length?priced.reduce((n,s)=>n+s.day,0):null,partialDay:sources.length!==priced.length};
    }).filter(p=>p.sources.length);
    const rows=T.holdings({positions}).slice().sort((a,b)=>(Math.abs(b.day??0)-Math.abs(a.day??0))||a.symbol.localeCompare(b.symbol));
    const known=rows.filter(r=>Number.isFinite(r.day));
    const lots=rows.flatMap(r=>r.sources);
    const n=lots.filter(s=>Number.isFinite(s.day)).length;
    const incomplete=brief.accounts.filter(accept).some(a=>!a.available||!a.positionsKnown)||n!==lots.length;
    const sum=rs=>known.length?rs.reduce((t,r)=>t+r.day,0):null;
    const gains=known.filter(r=>r.day>0),losses=known.filter(r=>r.day<0);
    const group=recent.sign==='gain'?gains:recent.sign==='loss'?losses:rows;
    const top=Math.max(.01,...known.map(r=>Math.abs(r.day)));
    const short=recent.all?group:group.slice(0,6);
    const tags=Object.entries({both:'Both accounts',main:'Apex',agentic:'Agentic'});
    const names=Object.fromEntries(tags);
    host.innerHTML=`<div class="pv-title"><div><h2>What moved today</h2><small data-refresh-feed="snapshot"></small></div>
      <select aria-label="Account for daily movers" class="pv-scope">${tags.map(([k,l])=>`<option value="${k}"${k===recent.scope?' selected':''}>${l}</option>`).join('')}</select></div>
      <div class="pv-totals" role="group" aria-label="Filter stock moves">${[['gain','Gains',gains],['loss','Losses',losses],['net','Net',known]].map(([key,title,set])=>`<button type="button" data-pv-sign="${key}" aria-pressed="${recent.sign===key}">${title}<b class="pv-${tone(sum(set))}">${money(sum(set))}</b></button>`).join('')}</div>
      <p class="pv-hint ${incomplete?'pv-partial':''}">${!known.length?'No daily quotes available':incomplete?'Partial · '+n+' of '+lots.length+' positions priced':'All '+n+' positions priced'} · Stock moves only</p>
      <div class="pv-list">${short.map(r=>{
        const v=r.day,owner=r.sources.length===1?names[r.sources[0].account]:'Both accounts';
        return `<button type="button" data-pv-stock="${esc(r.symbol)}"><span><b>${esc(r.symbol)}</b><small>${esc(owner)}</small></span>
          <span class="pv-track" aria-hidden="true"><i class="pv-${tone(v)}" style="width:${Number.isFinite(v)?Math.abs(v)*49/top:0}%"></i></span>
          <span><b class="pv-${tone(v)}">${money(v)}</b><small>${r.partialDay&&v!==null?'Partial':Number.isFinite(r.changePct)?(r.changePct>0?'+':'')+r.changePct.toFixed(2)+'%':'No quote'}</small></span></button>`;
      }).join('')||'<p class="pv-hint">No matching stock moves.</p>'}</div>
      ${group.length>6?`<button type="button" class="pv-toggle" aria-expanded="${recent.all}">${recent.all?'Show fewer':'All '+group.length+' holdings'}</button>`:''}
      <details data-td-details="movement"><summary>How to read this</summary><p class="pv-hint">Bars rank dollar changes since the previous close using current shares. Percentages show each stock’s own move. Net includes flat names and displays unpriced holdings separately. Only available quotes contribute to totals. Cash flows, trades, options and fees are excluded.</p></details>`;
    w.__privScan?.();
    const rerender=selector=>{
      const notes=host.querySelector('details').open;
      contribution(host,brief);
      host.querySelector('details').open=notes;
      host.querySelector(selector)?.focus({preventScroll:true});
    };
    host.querySelector('select').onchange=e=>{
      recent.scope=e.target.value;
      recent.all=false;
      rerender('select');
    };
    host.onclick=e=>{
      const b=e.target.closest('button');if(!b)return;
      if(b.dataset.pvSign){
        recent.sign=b.dataset.pvSign;recent.all=false;
        rerender('[aria-pressed="true"]');
      }else if(b.classList.contains('pv-toggle')){
        recent.all=!recent.all;
        rerender('.pv-toggle');
        if(!recent.all)reveal(host);
      }else if(b.dataset.pvStock){
        const panel=host.parentElement.querySelector('.td-holdings');
        const atlas=panel.querySelector('.td-atlas');
        if(atlas.hidden)panel.querySelector('[data-td-view="atlas"]')?.click();
        if(!w.PFAtlas?.select?.(atlas,b.dataset.pvStock,recent.scope)){
          [...panel.querySelectorAll('[data-td-holding]')].find(btn=>btn.dataset.tdHolding===b.dataset.pvStock)?.click();
        }
      }
    };
  }
  function reveal(el){
    if(!el)return;
    if(el.tagName==='DETAILS')el.open=true;
    const pin=el.closest('[data-duo-pin]');
    if(!pin){
      const y=el.getBoundingClientRect().top+w.scrollY-(w.__pfTopOffset?.()||10)-8;
      w.scrollTo(0,Math.max(0,y));
    }
    const target=el.querySelector('summary, h2, [role="slider"]')||el;
    if(!target.hasAttribute('tabindex')&&target.tagName!=='SUMMARY')target.tabIndex=-1;
    target.focus({preventScroll:true});
  }
  function today(host,brief){
    const grid=host.querySelector('.td-layout'),hero=grid.querySelector('.td-hero');
    const movers=document.createElement('section');
    movers.className='td-movers td-panel';
    movers.setAttribute('data-priv','on');
    grid.querySelector('.td-score').after(movers);
    contribution(movers,brief);
    const chart=document.createElement('div');
    chart.className='pv-chart';
    const navigation=document.createElement('nav');
    navigation.className='pv-jump';
    navigation.setAttribute('aria-label','Today sections');
    const sections=[['Chart','.pv-chart'],['Map','.td-holdings'],['Movers','.td-movers'],['Picks','.td-score'],['Dates','[data-td-details="calendar"]']];
    const count=grid.querySelector('.td-waiting .td-count')?.textContent;
    if(count)sections.splice(1,0,['Review · '+count,'.td-waiting']);
    for(const [text,selector] of sections){
      const btn=document.createElement('button');
      btn.textContent=text;btn.type='button';
      btn.onclick=()=>reveal(grid.querySelector(selector));
      navigation.appendChild(btn);
    }
    hero.after(navigation);
    const dock=()=>{
      const root=document.documentElement;
      const split=root.dataset.duoSplit==='on';
      const space=split?root.dataset.duoLayout==='book'&&innerWidth>=900&&innerHeight>=660:innerWidth>=740||(innerHeight>=730&&innerWidth>=386);
      if(space){
        if(chart.parentNode!==hero)hero.querySelector('.td-account-grid').before(chart);
      }else if(chart.parentNode!==grid)navigation.after(chart);
    };
    dock();
    if(w.PFEquityView)w.PFEquityView.render(chart,{account:'both',brief,compact:true});
    else chart.hidden=true;
    currentDock=dock;
  }
  let currentDock=null;
  const reflow=()=>{if(w.PFExperience?.route==='today')currentDock?.()};
  w.addEventListener('resize',reflow);
  document.addEventListener('pf:duo-change',reflow);
  let dataRef,snapRef,active;
  function accountView(){
    const page=document.getElementById('page-portfolio');
    if(!page)return;
    const e=w.PFExperience;
    let box=page.querySelector(':scope > .pv-account');
    if(!e||e.route!=='accounts'||!w.__DATA||!w.__SNAP||!w.PFAtlas||!w.PFEquityView){
      box?.remove();
      return;
    }
    const account=e.account;
    if(box&&dataRef===w.__DATA&&snapRef===w.__SNAP&&active===account)return;
    box?.remove();
    box=document.createElement('section');
    box.className='pv-account';
    box.dataset.pulseScope=account;
    box.setAttribute('data-priv','on');
    box.setAttribute('aria-label',(account==='main'?'Apex':'Agentic')+' balance and holdings');
    box.innerHTML='<div class="pulse-account-chart"></div><div class="pulse-account-map"></div>';
    page.appendChild(box);
    dataRef=w.__DATA;snapRef=w.__SNAP;active=account;
    w.PFEquityView.render(box.firstElementChild,{account,compact:true});
    w.PFAtlas.render(box.lastElementChild,{account});
    w.__privScan?.();
  }
  ['pf:route','pf:render','pf:account'].forEach(t=>document.addEventListener(t,accountView));
  w.PFPulse=Object.freeze({today});
})(window);
