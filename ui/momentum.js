// Display-only. The caller supplies the same account-specific arrays and research
// maps as the two original cards. The two sections retain their own navigation,
// pins, headings, disclosure controls and clocks. No network or persisted figures.
(function (w, create) {
  'use strict';
  if(typeof module==='object' && module.exports)module.exports=create(w);
  else w.PFMomentum=create(w);
})(globalThis,function(w){
  'use strict';
  const finite=Number.isFinite;
  const num=v=>(typeof v==='number'||(typeof v==='string'&&v.trim()))&&finite(+v)?+v:null;
  const pct=v=>num(v)===null?null:100*Number(v);
  const label=v=>v===null?null:v>=75?'Overbought':v>=60?'Bullish':v>=40?'Neutral':v>=25?'Bearish':'Oversold';
  function derive(positions,min,{rsi={},sma={},ov={}}){
    return positions.filter(p=>p&&p.symbol&&p.val>=min).sort((a,b)=>b.val-a.val).map(p=>{
      const sym=String(p.symbol),f=ov[sym]||{},score=num(rsi[sym]),avg=num(sma[sym]);
      const rs=score!==null&&score>=0&&score<=100?score:null;
      return {sym,weight:num(p.pct),rsi:rs,signal:label(rs),avg,
        delta:avg>0&&p.px>0?(p.px-avg)/avg*100:null,pnl:p.cost>0&&p.val>0?num(p.pnlP):null,
        pe:num(f.PERatio),forward:num(f.ForwardPE),growth:pct(f.QuarterlyRevenueGrowthYOY),
        eps:num(f.EPS),yield:pct(f.DividendYield),cap:num(f.MarketCapitalization)};
    });
  }
  function ordered(rows,key,dir){
    return rows.slice().sort((a,b)=>{
      const x=a[key],y=b[key];
      return x===y?0:x===null?1:y===null?-1:dir*(x<y?-1:1);
    });
  }
  function points(rows){
    const shown=rows.filter(m=>finite(m.delta)&&finite(m.rsi)&&m.weight>0);
    const span=Math.max(5,...shown.map(m=>Math.abs(m.delta)));
    const unit=10**Math.floor(Math.log10(span/2));
    const step=[1,2,2.5,5,10].find(n=>n*unit>=span/2)*unit;
    const scale=25/Math.sqrt(Math.max(1,...shown.map(m=>m.weight)));
    const marks=shown.map(m=>({sym:m.sym,radius:scale*Math.sqrt(m.weight),
      x:279+(m.delta/step)*99,y:224-1.78*m.rsi}));
    return {step,marks};
  }
  const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const fmt=(v,n=2)=>v.toLocaleString('en-US',{minimumFractionDigits:n,maximumFractionDigits:n});
  const pctText=v=>(v>0?'+':'')+fmt(v)+'%';
  const money=v=>(v<0?'−$':'$')+fmt(Math.abs(v));
  const columns={sym:'Symbol',weight:'% Port',rsi:'RSI (14d)',signal:'Signal',delta:'vs 50-DMA',pnl:'P&L',
    pe:'P/E',forward:'Fwd P/E',growth:'Rev growth',eps:'EPS',yield:'Div yield',cap:'Mkt cap'};
  const signals=['sym','weight','rsi','signal','delta','pnl'];
  const facts=['sym','pe','forward','growth','eps','yield','cap'];
  function display(row,key){
    const v=row[key];
    if(v===null)return '—';
    if(key==='sym'||key==='signal')return esc(v);
    if(key==='eps')return money(v);
    if(key==='cap')return v>=1e12?'$'+fmt(v/1e12,1)+'T':v>=1e9?'$'+fmt(v/1e9,1)+'B':'$'+fmt(v/1e6,1)+'M';
    if(key==='delta'||key==='pnl'||key==='growth')return pctText(v);
    if(key==='weight'||key==='yield')return fmt(v)+'%';
    if(key==='forward'&&row.pe>0&&v>0)return fmt(v,1)+(v<row.pe*.9?' ↓':v>row.pe*1.1?' ↑':'');
    return fmt(v,key==='rsi'?0:1);
  }
  function tone(r,key){
    return ['delta','pnl','growth'].includes(key)?r[key]>0?'mm-up':r[key]<0?'mm-down':'':'';
  }
  function graph(rows,selected){
    const {step,marks}=points(rows);
    if(!marks.length)return '<p class="mm-note">No holdings have both a valid RSI and a 50-day average yet. The table keeps every covered holding.</p>';
    let s='<svg viewBox="0 0 550 282" role="group" aria-label="RSI by distance from the 50-day average. Bubble area shows position weight.">'+
      '<rect x="50" y="16" width="460" height="232" rx="12" fill="var(--mm-wash)"/>'+
      '<path d="M279 16H510V117H279Z" fill="var(--mm-high)"/><path d="M50 153H279V248H50Z" fill="var(--mm-low)"/>';
    for(const n of [0,25,50,75,100]){
      const y=224-1.78*n;
      s+='<path class="mm-line" d="M50 '+y+'H510"/><text x="39" y="'+(y+5)+'" text-anchor="end">'+n+'</text>';
    }
    for(const n of [-2,-1,0,1,2]){
      const x=279+n*99;
      s+='<path class="mm-line'+(n?'':' mm-zero')+'" d="M'+x+' 16V248"/><text x="'+x+'" y="269" text-anchor="middle">'+(n>0?'+':'')+n*step+'%</text>';
    }
    // Paint the current selection last. A native selector reaches coincident marks.
    const order=marks.map((m,i)=>i).sort((a,b)=>Number(marks[a].sym===selected)-Number(marks[b].sym===selected));
    for(const i of order){
      const m=marks[i],on=m.sym===selected,id=rows.findIndex(r=>r.sym===m.sym);
      s+='<g class="mm-bubble mm-c'+(id%6)+'" role="button" tabindex="0" aria-label="Show '+esc(m.sym)+'" aria-pressed="'+on+'" data-mark="'+id+'" transform="translate('+m.x+' '+m.y+')">'+
      '<circle r="'+Math.max(m.radius,22)+'" fill="transparent"/><circle class="mm-ring" fill="none" r="'+(m.radius+4)+'"/>'+
      '<circle r="'+m.radius+'" fill="currentColor" stroke="var(--mm-card)" stroke-width="2"/>'+
      (m.radius>=m.sym.length*3.8+3?'<text text-anchor="middle" y="4">'+esc(m.sym)+'</text>':'')+'</g>';
    }
    const legend=marks.map(m=>{
      const i=rows.findIndex(r=>r.sym===m.sym);
      return '<button type="button" data-legend="'+i+'" aria-pressed="'+(m.sym===selected)+'"><i class="mm-c'+i%6+'"></i>'+esc(m.sym)+'</button>';
    }).join('');
    return s+'</svg><p class="mm-note mm-axis">Distance from 50-day average · '+marks.length+' of '+rows.length+' plotted</p><div class="mm-key">'+legend+'</div>';
  }
  function focusPanel(r){
    const metrics=keys=>'<dl>'+keys.map(k=>'<div><dt>'+columns[k]+'</dt><dd class="'+tone(r,k)+'">'+display(r,k)+'</dd></div>').join('')+'</dl>';
    return '<div class="mm-bar"><strong>'+esc(r.sym)+'</strong><span>'+display(r,'weight')+' weight</span><b class="mm-pill">'+display(r,'signal')+'</b></div>'+
      metrics(['pnl','rsi','delta'])+
      '<div class="mm-bar mm-rule">Fundamentals <span data-refresh-feed="fund"></span></div>'+metrics(facts.slice(1))+
      '<p class="mm-note">50-day average '+(r.avg>0?money(r.avg):'—')+'</p>';
  }
  function table(rows,ui){
    const keys=ui.fund?facts:signals;
    const body=ordered(rows,ui.sort,ui.dir).map(r=>{
      const i=rows.indexOf(r),on=r.sym===ui.selected;
      return '<tr data-row="'+i+'" class="'+(on?'mm-sel':'')+'">'+keys.map(k=>{
        const v=display(r,k);
        const content=k==='sym'?'<button type="button" aria-pressed="'+on+'">'+v+'</button>':
          k==='signal'?'<span class="mm-pill">'+v+'</span>':v;
        return '<td class="'+tone(r,k)+'">'+content+'</td>';
      }).join('')+'</tr>';
    }).join('');
    return '<table><thead><tr>'+keys.map(k=>{
      const sort=ui.sort===k?(ui.dir===1?'ascending':'descending'):'none';
      return '<th aria-sort="'+sort+'"><button type="button" data-order="'+k+'">'+columns[k]+(sort==='none'?'':ui.dir===1?' ↑':' ↓')+'</button></th>';
    }).join('')+'</tr></thead><tbody>'+body+'</tbody></table>';
  }
  const choices=new Map(), active=new WeakMap();
  function begin(positions,sfx,min){
    const chart=w.document.getElementById('tech-content'+sfx),grid=w.document.getElementById('fund-content'+sfx);
    if(!chart||!grid)return null;
    const ui=choices.get(sfx)||{selected:'',sort:'weight',dir:-1,fund:true};
    choices.set(sfx,ui);
    const feed={}; let rows=[];
    active.set(chart,feed);
    function paint(){
      if(!chart.isConnected||!grid.isConnected||active.get(chart)!==feed)return;
      rows=derive(positions,min,feed);
      if(!rows.length){
        chart.innerHTML=grid.innerHTML='<p class="mm-note">No holdings meet this account’s display threshold.</p>';return;
      }
      if(!rows.some(r=>r.sym===ui.selected))ui.selected=rows.find(r=>r.rsi!==null&&r.delta!==null)?.sym||rows[0].sym;
      chart.innerHTML='<div class="mm"><div class="mm-bar"><h3>Momentum &amp; valuation</h3>'+
        '<select aria-label="Select holding">'+rows.map((r,i)=>'<option value="'+i+'">'+esc(r.sym)+'</option>').join('')+'</select></div>'+
        '<div class="mm-pair"><div><div class="mm-bar mm-note"><b>RSI · 14 days</b><span>Bubble area = weight</span></div><div class="mm-plot"></div></div>'+
        '<section aria-live="polite" class="mm-facts"></section></div>'+
        '<p class="mm-note">Daily closes, about 15 min delayed. Above the 50-day average indicates an uptrend. Check thesis and size before acting on a signal.</p></div>';
      grid.innerHTML='<div class="mm no-stack"><div class="mm-bar"><h3>Holdings · '+rows.length+'</h3><div class="mm-toggle">'+
        '<button type="button" data-view="signals">Signals</button><button type="button" data-view="facts">Fundamentals</button></div></div>'+
        '<div class="mm-bar mm-note"><span class="mm-coverage"></span><span class="mm-sort" aria-live="polite"></span><span class="mm-clock"></span></div>'+
        '<div class="mm-scroll" tabindex="0" role="region" aria-label="Sortable holdings comparison"></div>'+
        '<p class="mm-note">Latest quarter revenue growth vs. a year ago. A lower forward P/E can indicate expected earnings growth. Robinhood fundamentals and SEC filings, cached daily. Dashes mean unavailable.</p></div>';
      chart.querySelector('select').onchange=e=>select(+e.target.value);
      chart.onclick=e=>{const node=e.target.closest('[data-mark],[data-legend]');if(node)select(+(node.dataset.mark??node.dataset.legend),node.hasAttribute('data-mark')?'data-mark':'data-legend');};
      chart.onkeydown=e=>{if(e.target.matches('[data-mark]')&&['Enter',' '].includes(e.key)){e.preventDefault();select(+e.target.dataset.mark,'data-mark');}};
      grid.onclick=e=>{
        const btn=e.target.closest('button'),row=e.target.closest('[data-row]');
        if(row){select(+row.dataset.row);return;}
        if(!btn)return;
        if(btn.dataset.view){ui.fund=btn.dataset.view==='facts';paintTable();}
        if(btn.dataset.order){
          const key=btn.dataset.order;
          ui.dir=key===ui.sort?-ui.dir:key==='sym'||key==='signal'?1:-1;ui.sort=key;
          paintTable();grid.querySelector('[data-order="'+key+'"]').focus({preventScroll:true});
        }
      };
      paintTable();select(rows.findIndex(r=>r.sym===ui.selected));
    }
    function paintTable(){
      grid.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String((b.dataset.view==='facts')===ui.fund)));
      const clock=grid.querySelector('.mm-clock');clock.removeAttribute('data-card-updated');clock.dataset.refreshFeed=ui.fund?'fund':'technical';
      grid.querySelector('.mm-coverage').textContent=(ui.fund?'Fundamentals':'Signals')+' · '+rows.filter(r=>ui.fund?facts.slice(1).some(k=>r[k]!==null):r.rsi!==null).length+' of '+rows.length+' covered';
      grid.querySelector('.mm-sort').textContent='Sorted by '+columns[ui.sort]+(ui.dir===1?' ↑':' ↓');
      grid.querySelector('.mm-scroll').innerHTML=table(rows,ui);
      w.__privScan?.();
    }
    function select(i,focus){
      const r=rows[i];if(!r)return;
      ui.selected=r.sym;
      chart.querySelector('select').value=String(i);
      chart.querySelector('.mm-plot').innerHTML=graph(rows,ui.selected);
      chart.querySelector('.mm-facts').innerHTML=focusPanel(r);
      grid.querySelectorAll('[data-row]').forEach(tr=>{
        const on=+tr.dataset.row===i;tr.classList.toggle('mm-sel',on);
        tr.querySelector('button').setAttribute('aria-pressed',String(on));
      });
      w.__privScan?.();
      if(focus)chart.querySelector('['+focus+'="'+i+'"]')?.focus({preventScroll:true});
    }
    return part=>{Object.assign(feed,part);paint();};
  }
  return {begin,derive,ordered,points};
});
