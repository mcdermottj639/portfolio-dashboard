/* Place existing cards on shared grid lines at their measured edges. No
   reparenting, duplicate controls, independent scroll areas or fixed heights.
   Native layouts remain the fallback and own narrow, folded and Book views. */
(() => {
  if (!window.ResizeObserver || !CSS.supports('selector(&)')) return;
  const root = document.documentElement, wide = matchMedia('screen and (min-width:740px)');
  const today = ['td-hero','td-holdings','td-waiting','td-score','td-market','td-movers','td-monitor','td-links'];
  const grids = [
    ['.td-layout','today'], ['.ws-on[data-ws-tab="overview"] #page-portfolio','account'],
    ['#apexpaper-app .apx','paper'], ['#az-result','analysis'],
    ['#page-ex-activity .ex-grid, #page-ex-decisions .ex-grid','history'],
    ['.ws-on[data-ws-tab="research"] #plan-agentic-app','research']
  ];
  const put = (e,k,v) => { if (e.style.getPropertyValue(k)!==v) e.style.setProperty(k,v); };
  const mark = (e,k,v) => { if(e.getAttribute(k)!==v)e.setAttribute(k,v); };
  const index = e => today.findIndex(c=>e.classList.contains(c));
  function lane(e,type) {
    if(type==='today')return index(e)<0?'wide':index(e)%2?'right':'left';
    if(type==='account'){
      // In wide Standard, let each column follow its own content. Keep all
      // shortcuts in their original DOM location and under the same account.
      if(e.matches('.header,#ws-strip,#ws-selected,[data-sec="snapshot"],.pulse-account-chart'))return 'left';
      if(e.matches('#ws-actions,#ws-more,.pulse-account-map'))return 'right';
      if(e.matches('[data-sec="performance"],[data-sec="income"],[data-sec="allocation"],[data-sec="heatmap"],[data-sec="risk"],[data-sec="technicals"],[data-sec="fundamentals"],[data-sec="flow"]'))return 'auto';
      return 'wide';
    }
    if(type==='paper')return e.matches('[data-apx-sec="sectors"],[data-apx-sec="funnel"],[data-apx-sec="results"],[data-apx-sec="history"],[data-apx-sec="cohorts"],[data-apx-sec="compare"]')?'auto':'wide';
    if(type==='analysis')return e.matches('.card:not(:first-child):not(:nth-child(2)):not(.lab-az-models)')?'auto':'wide';
    if(type==='research')return e.matches('.card')?'auto':'wide';
    return e.matches('.ex-card:not(.ex-wide)')?'auto':'wide';
  }
  let frame=0, observed=new Set(), active=new Set();
  function schedule(){if(!frame)frame=requestAnimationFrame(layout);}
  const sizes=new ResizeObserver(schedule);
  function layout(){
    frame=0;
    const next=new Set(), watch=new Set();
    if(wide.matches && root.classList.contains('experience-on') && root.dataset.duoSplit!=='on'){
      for(const [selector,type] of grids)for(const g of document.querySelectorAll(selector)){
        if(!g.offsetWidth || (type!=='account' && getComputedStyle(g).display!=='grid'))continue;
        next.add(g);watch.add(g);
        mark(g,'data-stack-grid',type);
        const children=[...g.children].flatMap(e=>getComputedStyle(e).display==='contents'?[...e.children]:[e]);
        // Keep the quick figures whenever My View hides their original tiles.
        const summary=children.find(e=>e.dataset.sec==='snapshot' && e.querySelector('.snap-grid')?.offsetHeight);
        // A previously hidden card can return through an inline visibility change.
        for(const e of children)watch.add(e);
        g.toggleAttribute('data-stack-summary',type==='account' && !!summary);
        const cards=children.filter(e=>e.getClientRects().length && !['absolute','fixed'].includes(getComputedStyle(e).position));
        // Long action lists use both columns. Keep the account metrics together.
        const busy=type==='account' && cards.some(e=>e.id==='ws-actions' && e.querySelector('.ws-acts:not([hidden])>.ws-act:nth-child(4)'));
        g.toggleAttribute('data-stack-busy',busy);
        const order=e=>type==='today'?index(e):busy && e.id==='ws-more'?15:Number(getComputedStyle(e).order);
        cards.sort((a,b)=>order(a)-order(b));
        const actions=cards.find(e=>e.id==='ws-actions');
        const bar=actions && cards.find(e=>e.classList.contains('pf-foldbar'));
        // Width only depends on whether an item spans both columns. Set all
        // widths first, then read heights in one pass, including expanded text.
        const lanes=cards.map(e=>e===bar?'right':lane(e,type));
        if(busy){
          const more=cards.find(e=>e.id==='ws-more');
          lanes[cards.indexOf(actions)]='wide';
          if(more)lanes[cards.indexOf(more)]='right';
          else cards.forEach((e,i)=>{if(e.matches('.header,#ws-strip,#ws-selected,[data-sec="snapshot"]'))lanes[i]='wide';});
        }
        // v312 (Jack, Dec 9: "how the loop runs could be vertical card on the right"): the loop explainer stays a column card, so it
        // fills the shorter column beside Guardrails instead of spanning the page under it.
        if(type==='research' && lanes.filter(l=>l==='auto').length%2){const i=lanes.lastIndexOf('auto');if(!cards[i].matches('[data-sec="agp-loop"]'))lanes[i]='wide';}
        cards.forEach((e,i)=>{
          const full=lanes[i]==='wide';
          mark(e,'data-stack-col',full?'full':'half');
          if(full)put(e,'--stack-col','1 / -1');
          else if(lanes[i]==='right')put(e,'--stack-col','2');
          else if(lanes[i]==='left'||e.style.getPropertyValue('--stack-col')!=='2')put(e,'--stack-col','1');
        });
        const heights=cards.map(e=>Math.ceil(e.getBoundingClientRect().height));
        let left=0,right=0,actionTop=0;
        const places=cards.map((e,i)=>{
          const l=lanes[i], both=l==='wide', second=l==='right'||(l==='auto'&&right<left);
          const top=e===bar?actionTop:both?Math.max(left,right):second?right:left;
          const end=top+heights[i]+12;
          if(e===actions)actionTop=top;
          if(both||!second)left=end;
          if(both||second)right=Math.max(right,end);
          return {e,top,end,col:both?'1 / -1':second?'2':'1'};
        });
        // One track per edge avoids browser limits on very long lists.
        const edges=[...new Set(places.flatMap(p=>[p.top,p.end]))].sort((a,b)=>a-b);
        const lines=new Map(edges.map((y,i)=>[y,i+1]));
        put(g,'--stack-tracks',edges.slice(1).map((y,i)=>(y-edges[i])+'px').join(' '));
        for(const {e,top,end,col} of places){
          put(e,'--stack-col',col);
          put(e,'--stack-row',lines.get(top)+' / '+lines.get(end));
        }
      }
    }
    for(const g of active)if(!next.has(g)){
      g.removeAttribute('data-stack-grid');g.removeAttribute('data-stack-summary');g.removeAttribute('data-stack-busy');
      g.style.removeProperty('--stack-tracks');
      for(const e of g.querySelectorAll('[data-stack-col]')){
        e.removeAttribute('data-stack-col');e.style.removeProperty('--stack-col');e.style.removeProperty('--stack-row');
      }
    }
    for(const e of observed)if(!watch.has(e))sizes.unobserve(e);
    for(const e of watch)if(!observed.has(e))sizes.observe(e,{box:'border-box'});
    observed=watch;active=next;
  }
  new MutationObserver(records=>{
    if(records.some(r=>r.target===root || (r.target.nodeType===1 && r.target.closest('#page-portfolio,#page-ex-today,#apexpaper-app,#az-result,#page-ex-activity,#page-ex-decisions,#plan-agentic-app'))))schedule();
  }).observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','open','class','data-ws-tab','data-duo-split']});
  // Section links measure their destination in the next animation frame.
  // Establish the new columns before that measurement, including on Back.
  document.addEventListener('pf:route',()=>{
    if(frame)cancelAnimationFrame(frame);
    layout();
  });
  for(const event of ['pf:account','pf:render','pf:duo-change'])document.addEventListener(event,schedule);
  window.addEventListener('resize',schedule);
  schedule();
})();
