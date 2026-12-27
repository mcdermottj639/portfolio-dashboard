/* Analyze — eight separate answers (shipped from the Analyze lab, Jack Dec 9 2026: "ship the safe pieces").
   PRODUCTION BUILD: Experimental Paper Buys stay in the lab (data/analyze-evidence.json carries no paper block, and
   the paper code paths below return early without it). Research figures: data/analyze-evidence.json (lab results, aggregates only).
   Runs after the production renderer (one hook at the end of runAnalysis) and re-arranges the page:
   header -> eight answers (each with its own status, evidence level and detail) -> remaining context cards.
   Rules this file keeps:
   - Missing data is "Unknown", never a favourable status. "Cannot analyze" is not "negative".
   - Calls rule (Jack, Dec 2 2026): show a PAPER Buy or Sell only when a validated rule triggers for this ticker and horizon.
     Otherwise say why there is no call and what, if anything, would change that. None has validated yet (analyze-lab/results/*). Item 7 (Dec 3 2026): 0 robust passes. Owner instruction Dec 3 2026 3:44 AM ET: the strongest-10 rule IS shown, as a clearly labelled Experimental Paper Buy, in weekly locked cohorts (scripts/paper-log.mjs).
   - The fundamentals statuses are rules of thumb on TODAY's numbers and are labelled untested.
   - Research figures come from analyze-lab/evidence.json; if it does not load the page says so.
   - Owner-managed names (IREN) never get a sell or trim line. Apex and Agentic rules are not read or changed. */
(function(){
  'use strict';
  var EV=null, EV_STATE='loading';
  var COV=null; if(false)try{ fetch('analyze-lab/results/coverage-latest.json',{cache:'no-store'}).then(function(r){ return r.ok?r.json():null; }).then(function(j){ if(j&&j.levels){ COV=j; try{ redraw(); }catch(e){} } }).catch(function(){}); }catch(e){}
  function covHtml(){ if(!COV)return ''; var L=COV.levels, mx=Math.max.apply(null,L.concat([1]));
    return '<div class="azl-cov"><div class="azl-cov-h"><b>Research coverage</b> · '+COV.eligible+' companies ('+COV.funds+' funds excluded: not applicable) · '+esc(COV.date)+'</div>'+
      L.map(function(n,i){ return '<div class="azl-cov-r"><span>'+i+'/8</span><i style="width:'+Math.max(n?3:0,Math.round(n/mx*100))+'%"></i><b>'+n+'</b></div>'; }).join('')+
      '<p class="azl-note">Answers with a real status, out of 8, per company. Fundamentals fields now: '+esc(COV.fieldLine||'')+'. '+esc(COV.note||'')+'</p></div>'; }
  var esc=function(v){ return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); };
  var num=function(v){ if(v==null||v===''||v==='None'||v==='-'||v==='—')return null; var n=parseFloat(v); return isFinite(n)?n:null; };
  var sg=function(v,d){ var t=Math.abs(+v).toFixed(d==null?1:d); return (+t===0?'':(v>=0?'+':'\u2212'))+t; };
  var dayCount=function(n){ return n+(n===1?' day':' days'); };
  var pp=function(v){ return (v>=0?'+':'−')+Math.abs(v).toFixed(2)+' pp'; };
  var rng=function(r){ return (r&&r.length===2)?(r[0]<0?'−':'+')+Math.abs(r[0]).toFixed(2)+' to '+(r[1]<0?'−':'+')+Math.abs(r[1]).toFixed(2):'not measured'; };
  var G=function(n){ try{ return window[n]; }catch(e){ return undefined; } };
  var STATE={ 'Buy Opportunity':'Uptrend, not stretched', 'Extended — Wait for Pullback':'Uptrend, stretched', 'Oversold Bounce':'Washed out',
    'Hold / Watch':'No clear trend', 'Caution — Downtrend':'Downtrend', 'Accumulate / Hold':'Uptrend, weak score', 'Stale History':'Stale history' };
  var GL={good:'▲',mixed:'■',weak:'▼',unknown:'?',plain:'●'};

  function loadEvidence(){
    if(EV_STATE!=='loading'||loadEvidence.started)return; loadEvidence.started=true;
    try{ fetch('data/analyze-evidence.json',{cache:'no-store'}).then(function(r){ if(!r.ok)throw new Error('http '+r.status); return r.json(); })
      .then(function(j){ if(!j||!j.states)throw new Error('shape'); EV=j; EV_STATE='ok'; redraw(); try{ paperLanding(); }catch(e){} })
      .catch(function(){ EV_STATE='missing'; redraw(); }); }catch(e){ EV_STATE='missing'; }
  }
  /* ── company numbers (Jack, Dec 25 2026) ────────────────────────────────────────────────
     data/company-numbers.json: SEC filings only, with the reported dollars beside each ratio (producer/company-numbers.mjs).
     The snapshot still carries margins, growth, PEG, forward P/E and targets from services Jack dropped on Dec 2. They are never
     rated or shown here. The made-up sample keeps its own figures. */
  var CN=null, CN_STATE='loading', CN_FRESH=150; // a quarter, the time to file the next one, and some slack
  function loadNumbers(){
    if(loadNumbers.started)return; loadNumbers.started=true;
    try{ fetch('data/company-numbers.json',{cache:'no-store'}).then(function(r){ if(!r.ok)throw new Error('http '+r.status); return r.json(); })
      .then(function(j){ if(!j||!j.tickers)throw new Error('shape'); CN=j; CN_STATE='ok'; redraw(); try{ G('azBrowsePaint')(); }catch(e){} })
      .catch(function(){ CN_STATE='missing'; redraw(); }); }catch(e){ CN_STATE='missing'; }
  }
  function isSample(){ return !!(window.__pfSample&&window.__pfSample(window.__DATA)); }
  // A P/E counts only when Robinhood supplied it. An overview with forward or growth fields came from a dropped service unless a later refresh stamped it.
  function snapPE(ov){ var old=('ForwardPE' in ov)||('EPS' in ov)||('QuarterlyRevenueGrowthYOY' in ov); return !old||ov._rhAsOf?{v:num(ov.PERatio),asOf:ov._rhAsOf||null}:null; }
  function numbersFor(sym,ov){
    if(isSample())return null;
    var F=function(v,state,why){ return {v:v==null?null:v,state:state,why:why||null}; }, KEYS=['pm','om','roe','rg','eg'], f={}, out={f:f,cls:'general'};
    var ind=String(ov.Industry||''); if(/^investment trusts|mutual funds/i.test(ind)||/ETF|FUND/i.test(String(ov.AssetType||''))){ out.cls='fund'; KEYS.concat('pe').forEach(function(k){ f[k]=F(null,'na','a fund has no company numbers'); }); return out; }
    var t=CN&&CN.tickers[String(sym).replace('-','.')], none=CN_STATE==='loading'?'loading':CN_STATE!=='ok'?'the company numbers did not load':!t?'not collected for this ticker yet':t.none||null;
    if(none)KEYS.forEach(function(k){ f[k]=F(null,CN_STATE==='missing'?'failed':'unavailable',none); });
    else { out.cls=/real estate investment trusts/i.test(ind)?'reit':t.cls; out.end=t.end; out.filing=t.filing; out.caution=t.caution; out.notes=t.notes||[]; out.dollars=t;
      var age=ageDays(t.end), old=age!=null&&age>CN_FRESH;
      KEYS.forEach(function(k){ var w=(t.why||{})[k]||''; f[k]=t[k]!=null?F(t[k],old?'stale':'ok',old?'the quarter ended '+pDay(t.end)+' and a newer report should be out':null):F(null,/^na:/.test(w)?'na':'unavailable',w.replace(/^na:/,'')); }); }
    var pe=snapPE(ov); f.pe=pe&&pe.v!=null?F(pe.v,'ok'):F(null,'unavailable',pe?'Robinhood shows none, usually because the company lost money':'the saved one came from a service you dropped; the next refresh replaces it'); if(pe)f.pe.asOf=pe.asOf;
    return out;
  }
  function ratable(sym,ov){ var n=numbersFor(sym,ov||{}); return n?n.cls!=='reit'&&n.cls!=='fund'&&['pm','om','roe'].filter(function(k){ return n.f[k].state==='ok'; }).length>=2:null; }
  // The made-up sample carries its own record, for test copies without the data folder. A live snapshot has none.
  function sampleRecord(){ var d=window.__DATA, s=window.__pfSample&&window.__pfSample(d)&&d.sampleFeeds?d.sampleFeeds.research:null;
    if(EV_STATE==='missing'&&s){ EV=s; EV_STATE='ok'; } else if(EV&&EV.sample&&!s){ EV=null; EV_STATE='missing'; } }
  function redraw(){ try{ var el=document.getElementById('az-result'); if(el&&el.querySelector('.azl-wrap')&&el.__azlA)build(el.__azlA,el,true); }catch(e){} }

  /* ── inputs the page does not already compute ─────────────────────────────────────────── */
  function monthly(sym){ try{ var m=(G('azSeriesMonthly')||function(){return [];})(sym)||[]; return m; }catch(e){ return []; } }
  function daily(sym){ try{ return (G('azSeries')||function(){return [];})(sym)||[]; }catch(e){ return []; } }
  function ageDays(t){ if(!t)return null; var d=new Date(String(t).slice(0,10)+'T12:00:00Z'), g=new Date((window.__DATA&&window.__DATA.generatedAt)||Date.now());
    if(window.__pfSample&&window.__pfSample(window.__DATA)&&window.__DATA.sampleDay)g=new Date(window.__DATA.sampleDay+'T12:00:00Z'); // sample file only
    return isNaN(d)?null:Math.round((g-d)/864e5); }
  // return over the last k months (monthly bars) or k*21 sessions (daily bars); null when history is short or stale
  function ret(sym,months,skip){ skip=skip||0;
    var d=daily(sym).filter(function(b){return b&&b.c>0;}), need=months*21+skip*21;
    if(d.length>need&&ageDays(d[d.length-1].t)!=null&&ageDays(d[d.length-1].t)<=10){ var e=d[d.length-1-skip*21].c, s=d[d.length-1-need].c; return s>0?{v:(e/s-1)*100,src:'daily'}:null; }
    var m=monthly(sym); if(m.length>months+skip&&ageDays(m[m.length-1].t)!=null&&ageDays(m[m.length-1].t)<=62){ var e2=m[m.length-1-skip].c, s2=m[m.length-1-skip-months].c; return s2>0?{v:(e2/s2-1)*100,src:'monthly'}:null; }
    return null; }
  function longAvg(sym,price){ var d=daily(sym).filter(function(b){return b&&b.c>0;});
    if(d.length>=200&&ageDays(d[d.length-1].t)<=10){ var s=0; for(var i=d.length-200;i<d.length;i++)s+=d[i].c; return {avg:s/200,name:'200-day average'}; }
    var m=monthly(sym); if(m.length>=10&&ageDays(m[m.length-1].t)!=null&&ageDays(m[m.length-1].t)<=62){ var t=0; for(var k=m.length-10;k<m.length;k++)t+=m[k].c; return {avg:t/10,name:'10-month average'}; }
    return null; }
  var _rankMemo={gen:null,rows:null};
  function strengthTable(){ var gen=(window.__DATA&&window.__DATA.generatedAt)||''; if(_rankMemo.gen===gen&&_rankMemo.rows)return _rankMemo.rows;
    var H=(window.__DATA&&window.__DATA.hist)||{}, set={}, rows=[]; Object.keys(H.day||{}).concat(Object.keys(H.month||{})).forEach(function(s){ set[s]=1; });
    var spy=ret('SPY',6); Object.keys(set).forEach(function(s){ if(s==='SPY')return; var r=ret(s,6); if(r&&spy)rows.push({sym:s,v:r.v-spy.v}); });
    rows.sort(function(a,b){ return b.v-a.v; }); _rankMemo={gen:gen,rows:rows}; return rows; }
  function market(){ var q=null; try{ var h=G('azHist')('SPY'); q=h&&h.price!=null?h.price:null; }catch(e){} var d=daily('SPY'); if(q==null&&d.length)q=d[d.length-1].c; if(!(q>0))return null;
    var la=longAvg('SPY',q); if(!la)return null; return {above:q>=la.avg,name:la.name,pct:(q/la.avg-1)*100}; }

  /* ── the eight answers ────────────────────────────────────────────────────────────────── */
  function answers(a,x,ctx){
    sampleRecord(); var ov={}; try{ ov=G('azOverview')(a.sym)||{}; }catch(e){}
    var isFund=/ETF|FUND/i.test(String(ov.AssetType||''));
    var out=[], row=function(l,v,n){ return '<div class="azl-kv"><span>'+l+'</span><b>'+v+'</b>'+(n?'<small>'+n+'</small>':'')+'</div>'; };
    var untested='<p class="azl-note">Rule of thumb on today’s numbers. Not tested: past fundamentals as they were known at the time are not in the data.</p>';

    // Every answer is computed on its own: if one throws, that row says so and the others still show.
    var safe=function(key,name,fn){ try{ fn(); }catch(e){ try{ console.error('[analyze] '+key,e); }catch(_){}
      out=out.filter(function(o){ return o.key!==key; });
      out.push({key:key,name:name,status:'Could not be read',tone:'unknown',line:'This answer failed to compute. The others are not affected.',proof:'Error',body:'<p class="azl-note">'+esc(String((e&&e.message)||e))+'</p>'}); } };

    // Real tickers: filing numbers with a state per field. Only "ok" rates. Stale, missing and not-applicable say so and never rate.
    var LF=numbersFor(a.sym,ov), Ff=LF?LF.f:{}; if(LF&&LF.cls==='fund')isFund=true;
    var SW={ok:'',stale:'Old',unavailable:'Not available',failed:'Did not load',na:'Not applicable'};
    var okv=function(k){ var x=Ff[k]; return x&&x.state==='ok'&&x.v!=null?x.v:null; };
    var prow=function(label,k,fmt){ var x=Ff[k]; if(!x)return ''; return row(label,esc(x.v!=null?fmt(x.v)+(x.state==='stale'?' (old)':''):SW[x.state]),x.why?esc(x.why):''); };
    var miss=function(pairs){ return pairs.filter(function(p){ var x=Ff[p[1]]; return x&&x.state!=='ok'&&x.state!=='na'; }).map(function(p){ return p[0]; }); };
    var pc=function(v){ return (v*100).toFixed(1)+'%'; }, pcs=function(v){ return sg(v*100,1)+'%'; }, big=function(v){ var x=Math.abs(v); return (v<0?'−':'')+'$'+(x>=1e12?(x/1e12).toFixed(2)+'T':x>=1e9?(x/1e9).toFixed(1)+'B':(x/1e6).toFixed(0)+'M'); };
    var D=LF&&LF.dollars||null, filed=LF&&LF.filing?'<a href="https://www.sec.gov/Archives/edgar/data/'+encodeURIComponent(LF.filing.cik)+'/'+esc(String(LF.filing.acc).replace(/-/g,''))+'/" target="_blank" rel="noopener">'+esc(LF.filing.form)+' filed '+esc(pDay(LF.filing.filed))+'</a>':'';
    var srcNote=!LF||isFund?'':'<p class="azl-note">'+(filed?'From the company’s SEC filings, through the quarter ended '+esc(pDay(LF.end))+' ('+filed+').':CN_STATE==='ok'?'No filing numbers for this ticker yet.':'')+((LF.notes||[]).length?' Note: '+esc(LF.notes.join('; '))+'.':'')+(LF.caution?' <b>Filing warning:</b> '+esc(LF.caution):'')+'</p>';
    var waiting=LF&&!isFund&&CN_STATE==='loading';

    // 1 Business quality
    safe('business','Business quality',function(){ var mg=LF?okv('pm'):num(ov.ProfitMargin), om=LF?okv('om'):num(ov.OperatingMarginTTM), roe=LF?okv('roe'):num(ov.ReturnOnEquityTTM); if(mg!=null)mg*=100; if(om!=null)om*=100; if(roe!=null)roe*=100;
      var have=[mg,om,roe].filter(function(v){return v!=null;}).length, st, tone, line, M=LF?miss([['profit margin','pm'],['operating margin','om'],['return on equity','roe']]):[], why=(Ff.pm&&Ff.pm.why)||(Ff.roe&&Ff.roe.why)||(Ff.om&&Ff.om.why)||'';
      if(isFund){ st='Not applicable'; tone='unknown'; line='A fund has no margins or returns of its own.'; }
      else if(waiting){ st='Loading'; tone='unknown'; line='Company numbers are loading.'; }
      else if(LF&&LF.cls==='reit'){ st='Not rated'; tone='unknown'; line='A property trust is judged on funds from operations, which its reports do not give as a standard line.'; }
      else if(have<2){ st='Unknown'; tone='unknown'; line=(have?'Only '+have+' of 3 inputs'+(LF?'':' in this snapshot')+(mg!=null?' (profit margin '+mg.toFixed(0)+'%)':'')+'. ':'')+(LF&&why?why.charAt(0).toUpperCase()+why.slice(1)+'. ':have?'':'No company numbers in this snapshot. ')+'Not rated.'; }
      else { var m=mg!=null?mg:om; if((m!=null&&m>=20)&&(roe==null||roe>=15)){ st='Strong'; tone='good'; } else if((m!=null&&m<5)||(roe!=null&&roe<5)){ st='Weak'; tone='weak'; } else { st='Mixed'; tone='mixed'; }
        line=[mg!=null?'Profit margin '+mg.toFixed(0)+'%':null,om!=null?(mg!=null?'operating ':'Operating margin ')+om.toFixed(0)+'%':null,roe!=null?'return on equity '+roe.toFixed(0)+'%':null].filter(Boolean).join(', ')+'.'+(M.length?' Missing: '+M.join(', ')+'.':''); }
      out.push({key:'business',name:'Business quality',status:st,tone:tone,line:line,proof:'Rule of thumb',
        body:(LF&&!isFund?prow('Profit margin (12 months)','pm',pc)+prow('Operating margin (12 months)','om',pc)+prow('Return on equity (12 months)','roe',pc)+
            (D?'<p class="azl-note">'+[D.rev!=null?'Sales '+big(D.rev):null,D.oi!=null?'operating profit '+big(D.oi):null,D.ni!=null?'net profit '+big(D.ni):null].filter(Boolean).concat(D.eq!=null?['equity '+big(D.eq)+' at quarter end']:[]).join(' · ')+'</p>':'')
          :row('Profit margin',mg!=null?mg.toFixed(1)+'%':'—')+row('Operating margin',om!=null?om.toFixed(1)+'%':'—')+row('Return on equity',roe!=null?roe.toFixed(1)+'%':'—'))+
          '<p class="azl-note">Strong = margin 20%+ and return on equity 15%+ (when known). Weak = either under 5%. Fewer than 2 inputs = not rated.</p>'+srcNote+untested}); });

    // 2 Growth
    safe('growth','Growth',function(){ var rg=LF?(okv('rg')!=null?okv('rg')*100:null):(a.revGrowth!=null&&isFinite(a.revGrowth)?a.revGrowth:null), eg=LF?okv('eg'):num(ov.QuarterlyEarningsGrowthYOY); if(eg!=null)eg*=100; var st,tone,line, X=Ff.rg;
      if(isFund){ st='Not applicable'; tone='unknown'; line='A fund has no sales growth of its own.'; }
      else if(waiting){ st='Loading'; tone='unknown'; line='Company numbers are loading.'; }
      else if(rg==null){ st='Unknown'; tone='unknown'; line=X?(X.v!=null?'Sales '+pcs(X.v)+' vs a year ago, but it is old: ':'No sales growth: ')+(X.why||'')+'. Not rated.':'No sales growth figure in this snapshot. Not rated.'; }
      else { if(rg>=20){st='Fast';tone='good';} else if(rg>=5){st='Moderate';tone='mixed';} else if(rg>=0){st='Slow';tone='mixed';} else {st='Shrinking';tone='weak';}
        // A profit swing above 100% usually says more about a weak year-ago quarter than about growth, so it stays in the detail.
        line='Sales '+sg(rg,0)+'% vs a year ago'+(eg!=null&&Math.abs(eg)<=100?', '+(LF?'net profit':'earnings')+' '+sg(eg,0)+'%':'')+'.'; }
      out.push({key:'growth',name:'Growth',status:st,tone:tone,line:line,proof:'Rule of thumb',
        body:(LF&&!isFund?prow('Sales, latest quarter vs a year ago','rg',pcs)+prow('Net profit, same basis','eg',pcs)+(D&&D.q&&D.q.rev!=null&&D.q.revAgo!=null?'<p class="azl-note">Sales '+big(D.q.revAgo)+' → '+big(D.q.rev)+(D.q.ni!=null&&D.q.niAgo!=null?' · net profit '+big(D.q.niAgo)+' → '+big(D.q.ni):'')+(eg!=null&&Math.abs(eg)>100?'. A profit swing this large often reflects an unusual quarter a year ago':'')+'.</p>':'')
          :row('Sales growth, latest quarter vs a year ago',rg!=null?sg(rg,1)+'%':'—')+row('Earnings growth, same basis',eg!=null?sg(eg,1)+'%':'—'))+
          '<p class="azl-note">Fast = sales up 20%+. Moderate 5–20%. Slow 0–5%. One quarter can mislead.</p>'+srcNote+untested}); });

    // 3 Valuation. Real tickers: a fact, not a rating. The lab tested seven valuation measures on past filings (Dec 7 2026) and none ranked later
    // returns, and the price/earnings-to-growth figure behind "Cheap for its growth" came from a dropped service.
    safe('valuation','Valuation',function(){ var pe=LF?okv('pe'):num(a.pe), fp=!LF&&a.fwdPE!=null?num(a.fwdPE):null, peg=!LF&&x&&x.peg!=null?num(x.peg):null, up=!LF&&x&&x.targetUpside!=null?x.targetUpside:null, VT=(EV&&EV.valuationTest)||null, st,tone,line,proof='Rule of thumb';
      if(isFund){ st='Not applicable'; tone='unknown'; line='Earnings multiples do not apply to a fund.'; }
      else if(LF){ proof='Fact, not a rating';
        if(pe!=null&&pe>0){ st='P/E '+pe.toFixed(pe>=100?0:1); tone='plain'; line=pe.toFixed(pe>=100?0:1)+' times yearly profit. Not rated: no valuation rule we tested held up.'; }
        else { st='No P/E yet'; tone='unknown'; line='No price/earnings figure: '+((Ff.pe&&Ff.pe.why)||'')+'.'; } }
      else if(peg!=null&&peg>0&&peg<10){ if(peg<=1){st='Cheap for its growth';tone='good';} else if(peg<=2){st='Fair for its growth';tone='mixed';} else {st='Rich for its growth';tone='weak';}
        line='Price/earnings-to-growth '+peg.toFixed(2)+(fp!=null?', '+(a.fwdPEBasis==='ttm'?'trailing':'forward')+' P/E '+fp.toFixed(1):'')+'.'; }
      else if(pe!=null||fp!=null){ st='Unknown'; tone='unknown'; line='P/E '+(fp!=null?fp.toFixed(1):pe.toFixed(1))+' is known, but not the growth it is paying for. Not rated.'; }
      else { st='Unknown'; tone='unknown'; line='No valuation figures in this snapshot. Not rated.'; }
      out.push({key:'valuation',name:'Valuation',status:st,tone:tone,line:line,proof:proof,slots:[/Valuation/],
        body:(LF&&!isFund?row('P/E (last 12 months)',pe!=null?pe.toFixed(1):'—',pe!=null?'Robinhood'+(Ff.pe.asOf?', '+esc(pDay(Ff.pe.asOf)):''):'')+
            (VT?'<div class="azl-tblwrap"><table class="azl-tbl"><thead><tr><th>Measure tested</th><th>Cheap minus dear</th><th>t</th></tr></thead><tbody>'+VT.measures.map(function(m){ return '<tr><td>'+esc(m.name)+'</td><td>'+pp(m.pp)+'</td><td>'+sg(m.t,1)+'</td></tr>'; }).join('')+'</tbody></table></div>'+
              '<p class="azl-note"><b>Why no Cheap or Rich.</b> Tested '+esc(pDay(VT.date))+' on '+VT.companies+' companies and '+VT.filings+' annual filings, '+VT.horizon+' sessions ahead. A lead needed t of '+VT.leadT.toFixed(1)+' or more and none of the '+VT.measures.length+' got there. Limits: '+esc((VT.limits||[]).join('; '))+'.</p>':'')
          :row('P/E',pe!=null?pe.toFixed(1):'—')+row(a.fwdPEBasis==='ttm'?'P/E (trailing)':'Forward P/E',fp!=null?fp.toFixed(1):'—')+row('P/E to growth (PEG)',peg!=null?peg.toFixed(2):'—')+
          row('Analysts’ average target',up!=null?'$'+x.targetPrice.toFixed(0)+' ('+sg(up,0)+'%)':'—','an opinion, not a forecast')+
          '<p class="azl-note">Cheap = PEG 1 or less. Fair 1–2. Rich above 2. Without PEG there is no rating.</p>'+untested)}); });

    // 4 Swing (2-6 weeks)
    var stName=a.hasTA?(STATE[a.label]||a.label):(a.stale?'Stale history':'Limited data');
    var evS=(EV&&a.hasTA&&EV.states&&EV.states[a.label])||null;
    safe('swing','Swing entry',function(){ var st,tone,line,body='';
      if(!a.hasTA){ st='Unknown'; tone='unknown'; line=a.stale?'Price history is '+(a.dataAge!=null?a.dataAge+' days':'too')+' old. No swing read.':'Not enough price history for a swing read.'; }
      else { st='No proven edge'; tone='mixed';
        line=stName+'. '+(evS&&evS.n>0?'This state made '+pp(evS.vsSame)+' vs the same stocks over 20 sessions (range '+rng(evS.range)+').':EV_STATE==='loading'?'Record loading…':'Its record is not available.');
        body+=row('State now',esc(stName),'Model label: '+esc(a.label))+row('Why',esc((a.drivers||[]).slice(0,3).join('; ')||'—'))+
          row('Horizon','2–6 weeks')+
          '<p class="azl-note">No Buy or Sell call yet. A paper call appears only when a tested rule beats simply holding for this ticker and horizon. So far none has (100 Nasdaq-100 names, 2017–2026), and the setup score did not rank results. The detail below is the model’s working, kept for reference.</p>'+
          (EV&&EV.earnCall?'<p class="azl-note"><b>Tested '+esc(EV.earnCall.date)+':</b> '+EV.earnCall.sellBeatHolding+' of '+EV.earnCall.sellTested+' Sell tests beat holding. The strongest-10 Buy rule leaned on '+EV.earnCall.lead60.top5.length+' names. Not proven, so no call.</p>':''); }
      if(a.pick)body+=row('Daily Picks screen',a.pick.isFinal?'On today’s list'+(a.pick.rank?' · rank #'+esc(a.pick.rank):''):'Screen candidate','a separate screen with its own rules');
      out.push({key:'swing',name:'Swing entry',sub:'2–6 weeks',status:st,tone:tone,line:line,proof:a.hasTA?'Tested: no edge':'No read',body:body,
        slots:[/Chart read/,/Swing plan/,/Setup breakdown/,/Indicators/,/Levels (&|&amp;) Scenarios/,/Options Play/]}); });

    // 5 Long-term (6-24 months)
    var lead=null;
    safe('long','Long-term',function(){ var T=strengthTable(), i=-1; for(var k=0;k<T.length;k++)if(T[k].sym===a.sym){i=k;break;}
      var m121=ret(a.sym,11,1), la=longAvg(a.sym,a.price), st,tone,line;
      if(i<0){ st='Unknown'; tone='unknown'; line='Needs 6 months of fresh history for this name and SPY. Not available.'; }
      else { var r=T[i], third=(i+1)/T.length; lead={rank:i+1,of:T.length,v:r.v,cls:third<=1/3?'leader':third>2/3?'laggard':'middle'};
        st=lead.cls==='leader'?'Leader':lead.cls==='laggard'?'Laggard':'Middle'; tone='plain';
        line='6-month strength '+sg(r.v,1)+' pp vs SPY: '+lead.rank+' of '+lead.of+' in this snapshot'+(la?'. Price is '+(a.price>=la.avg?'above':'below')+' its '+la.name:'')+'.'; }
      var L=EV&&EV.leadership;
      out.push({key:'long',name:'Long-term',sub:'6–24 months',status:st,tone:tone,line:line,proof:i<0?'No read':'Description · lead, unproven',
        body:row('6-month return vs SPY',lead?sg(lead.v,1)+' pp':'—',lead?'rank '+lead.rank+' of '+lead.of+' names and funds in this snapshot':'')+
          row('12-month return, skipping the last month',m121?sg(m121.v,1)+'%':'—')+
          row('Long average',la?'$'+la.avg.toFixed(2)+' ('+la.name+')':'—',la?(a.price>=la.avg?'price is above it':'price is below it'):'')+
          (EV&&EV.earnCall?row('Strongest-10 rule, 60 sessions',pp(EV.earnCall.lead60.pp)+' on paper',EV.earnCall.lead60.top5SharePct+'% of it from 5 names · without the big winners '+rng(EV.earnCall.lead60.withoutWinnersRange)+' · no call'):'')+
          (EV&&EV.paper?(function(){ var hit=paperFor(a.sym); return row('Experimental Paper Buy',hit?'Yes · week of '+pDay(hit.c.entryPlanned):'Not in an open cohort',EV.paper.records+' selections in '+EV.paper.cohorts+' weekly cohort'+(EV.paper.cohorts===1?'':'s')+' · '+EV.paper.checkpointsFrozen+' checks recorded · unproven'); })():'')+
          '<p class="azl-note">This is a description, not a rating. No long-term model has been validated: business, growth and valuation could not be tested on past data.'+
          (L?' The one lead from the price tests: the 10 strongest names over 6 months made '+L.pp.map(pp).join(' / ')+' vs the same stocks in the three test periods, but the held-back range was '+rng(L.testRange)+' and the worst drop was '+L.worstDropPct+'% (same stocks '+L.sameStocksDropPct+'%). Not proven.':'')+'</p>'}); });

    // 6 Risk and invalidation
    safe('risk','Risk & invalidation',function(){ var flags=[], mk=market(), S=EV&&EV.stops, st,tone,line, earn=ctx.earn, corr=ctx.corr, vix=null; try{ vix=G('azVix')(); }catch(e){}
      var stopPct=(a.hasTA&&a.stop&&a.price)?(a.stop/a.price-1)*100:null;
      // v345: an upcoming date, or a saved calendar that asked about this name and lists nothing for at least four more weeks.
      var upcoming=!!(earn&&earn.days!=null&&earn.days>=0), none=ctx.none||null, quiet=!upcoming&&!!none&&none.days>=28;
      var maybe=upcoming&&earn.tentative?' (date not confirmed)':'', mdy=function(v){ try{ var d=String(v||''); return new Date(d.length===10?d+'T12:00:00Z':d).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'America/New_York'}); }catch(e){ return String(v||''); } };
      var gaps=[], soon=upcoming&&earn.days>7&&earn.days<=42;
      if(!isFund&&!upcoming&&!quiet)gaps.push('next earnings date'); if(!mk)gaps.push('market trend'); if(vix==null)gaps.push('VIX'); if(!corr||!corr[0])gaps.push('overlap with your book');
      if(upcoming&&earn.days<=7)flags.push('earnings '+(earn.days===0?'today':'in '+dayCount(earn.days))+maybe);
      if(a.atrPct!=null&&a.atrPct>=4)flags.push('moves '+a.atrPct.toFixed(1)+'% a day on average');
      if(mk&&!mk.above)flags.push('market is below its '+mk.name);
      if(vix!=null&&vix>=22)flags.push('VIX '+(+vix).toFixed(0));
      if(corr&&corr[0]&&corr[0].r>=0.7)flags.push('moves with '+corr[0].sym+' in your book');
      if(!a.hasTA){ st='Unknown'; tone='unknown'; line='No fresh price history, so no loss limit or volatility read.'; }
      else { st=flags.length>=2?'Elevated':flags.length===1?'One flag':gaps.length?'Not fully checked':'No flags'; tone=flags.length>=2?'weak':flags.length===1||gaps.length?'mixed':'plain';
        line='Loss limit $'+a.stop+' ('+sg(stopPct,1)+'%).'+(flags.length?' Flags: '+flags.join('; ')+'.':'')+(soon?' Earnings in '+dayCount(earn.days)+maybe+', inside the 2–6 week window.':'')+(gaps.length?' Not checked: '+gaps.join(', ')+'.':flags.length?'':soon?' No other flag.':quiet&&!isFund?' No earnings through '+mdy(none.through)+', and no volatility, market or overlap flag.':' No earnings, volatility, market or overlap flag.'); }
      var own=false; try{ own=!!(G('sdOwnerHold')&&G('sdOwnerHold')(a.sym)); }catch(e){}
      out.push({key:'risk',name:'Risk & invalidation',status:st,tone:tone,line:line,proof:a.hasTA?'Measured: limits loss, not return':'No read',slots:[/Earnings/,/Overlap With Your Book/,/When This Analysis Is Wrong/],
        body:(a.hasTA?row('Loss limit (stop)','$'+a.stop+' ('+sg(stopPct,1)+'%)','the wider of 2× the daily range and the recent low, kept 3–10% below price')+
            row('Read is wrong below','$'+a.invalid)+row('Typical daily range',a.atrPct!=null?a.atrPct.toFixed(1)+'%':'—'):'')+
          row('Market',mk?(mk.above?'Above':'Below')+' its '+mk.name+' ('+sg(mk.pct,1)+'%)':'Unknown',mk?(mk.above?'':'weak markets are where the uptrend state lost most'):'SPY history too short or stale')+
          row('Earnings',upcoming?(earn.days===0?'today':'in '+dayCount(earn.days))+' ('+esc(earn.date)+')':none?'None through '+esc(mdy(none.through)):earn&&earn.days!=null?'reported '+dayCount(-earn.days)+' ago':'No date in this snapshot',
            upcoming?(earn.tentative?'the company has not confirmed this date':''):none?'calendar checked '+esc(mdy(none.asOf))+(quiet?'':'; too near its end to cover a 2–6 week hold'):'')+
          (own?'<p class="azl-note"><b>Owner-managed position: your call.</b> Nothing on this page is a sell or trim signal.</p>':'')+
          (S?'<p class="azl-note">What a stop really does (paper test, identical trades): the worst 1 trade in 20 lost about '+Math.abs(S.worst5WithPct)+'% with a stop like this and '+Math.abs(S.worst5WithoutPct)+'% without. It did not change the average result ('+S.returnDiffPP.map(pp).join(' / ')+' across three periods). '+S.gapFillPct[0]+'–'+S.gapFillPct[1]+'% of stops filled below the stop price at a gap. A stop limits loss; it is not a floor and not a source of return.</p>'
            :'<p class="azl-note">Stop record not available'+(EV_STATE==='loading'?' yet.':'.')+'</p>')}); });

    // 7 Data integrity and freshness
    safe('data','Data & freshness',function(){ var bars=daily(a.sym).length, fN=a.fund?a.fund.n:0, st,tone,line, probs=[];
      var BLT=null; try{ BLT=((window.__DATA.marketReal||{}).built||{})[a.sym]||null; }catch(e){} /* az7: last bar built from intraday (plan item 9a) */
      if(a.stale)probs.push('daily bars are '+(a.dataAge!=null?a.dataAge+' days':'too')+' old'); else if(!a.hasTA)probs.push('only '+bars+' daily bars (20 needed)'); else if(a.quality==='aging')probs.push('daily bars are '+a.dataAge+' days old');
      if(a.hasTA&&bars<200)probs.push(bars+' daily bars: no 200-day average');
      var FK=['pm','om','roe','rg','eg','pe'], fOK=LF?FK.filter(function(k){ return Ff[k]&&(Ff[k].state==='ok'||Ff[k].state==='na'); }).length:0, fTal=LF?['stale','failed','unavailable'].map(function(z){ var n=FK.filter(function(k){ return Ff[k]&&Ff[k].state===z; }).length; return n?n+' '+SW[z].toLowerCase():null; }).filter(Boolean).join(', '):'';
      if(!isFund&&LF){ if(waiting)probs.push('company numbers are loading'); else if(fOK<6)probs.push(fOK+' of 6 company numbers usable'); } else if(!isFund&&fN<3)probs.push('fundamentals '+fN+' of 5 inputs');
      if(a.quoteAge!=null&&a.quoteAge>=24)probs.push('quote is '+Math.round(a.quoteAge)+' hours old');
      var hard=a.stale||!a.hasTA; st=hard?'Incomplete':probs.length?'Usable, with gaps':'Complete'; tone=hard?'weak':probs.length?'mixed':'good';
      line=probs.length?probs.join('; ').replace(/^./,function(c){return c.toUpperCase();})+'.':(a.quoteAge!=null&&a.quoteAge>=1?'Last quote '+Math.round(a.quoteAge)+' hour'+(Math.round(a.quoteAge)===1?'':'s')+' ago. ':'Fresh quote. ')+'Daily bars'+(isFund?' are':' and company numbers are')+' current.';
      // A row above that could not answer means the picture is not complete, whatever the feeds say.
      var blank=out.filter(function(o){ return o.tone==='unknown'&&!/^(Not applicable|Loading)$/.test(o.status); }).map(function(o){ return o.name; });
      if(blank.length){ line=(probs.length?line+' ':'')+'No answer for '+blank.join(', ')+'.'; if(!hard){ st='Usable, with gaps'; tone='mixed'; } }
      var gen=''; try{ gen=new Date(window.__DATA.generatedAt).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})+' ET'; }catch(e){}
      var unk=out.filter(function(o){return o.tone==='unknown';}).map(function(o){return o.name;});
      out.push({key:'data',name:'Data & freshness',status:st,tone:tone,line:line,proof:'Checked',slots:[/Stale History|Limited Snapshot Data/],
        body:row('Snapshot',esc(gen||'—'))+row('Daily bars',bars+(a.lastBar?' · last '+esc(a.lastBar):''),a.dataAge!=null?(a.dataAge<=0?'today':a.dataAge+' days old'):'')+
          (BLT?row('Last bar',esc(BLT.date)+' · built from intraday bars','real 30-minute bars · high and low from the session · close: '+esc(BLT.close)+' · volume unknown · replaced when the daily bar posts'):'')+
          row('Quote',a.quoteAge==null?'from this snapshot':a.quoteAge<1?'under an hour old':Math.round(a.quoteAge)+' hours old',a.spliced?'live quote added to the bars':'')+
          row('Fundamentals',isFund?'not applicable (fund)':LF?fOK+' of 6 usable':fN+' of 5 inputs'+(a.fwdPEBasis==='ttm'?' · P/E is trailing':''),LF&&!isFund?(fTal||'all current')+' · SEC filings, P/E from Robinhood':'')+
          row('Answers without data',unk.length?esc(unk.join(', ')):'none')+
          row('Research record',EV_STATE==='ok'?'loaded · '+esc(EV.updated):EV_STATE==='loading'?'loading':'not available')+
          covHtml()+'<p class="azl-note">A missing input makes an answer Unknown. It never raises a status.</p>'}); });

    // 8 Historical statistical edge
    safe('edge','Historical edge',function(){ var st,tone,line,body='';
      if(EV_STATE!=='ok'){ st='Unknown'; tone='unknown'; line=EV_STATE==='loading'?'Research record loading…':'Research record did not load. No edge is claimed.'; }
      else if(!a.hasTA||!evS||!(evS.n>0)){ st='Unknown'; tone='unknown'; line=a.hasTA?'This state has no measured record.':'No state to measure without fresh price history.'; }
      else { var lo=evS.range?evS.range[0]:null, hi=evS.range?evS.range[1]:null;
        if(lo!=null&&lo>0){ st='Edge shown'; tone='good'; } else if(hi!=null&&hi<0){ st='Trailed'; tone='weak'; } else { st='None shown'; tone='mixed'; }
        line='“'+stName+'”: '+pp(evS.vsSame)+' vs the same stocks over 20 sessions, range '+rng(evS.range)+'. Up '+evS.hit20+'% of the time; so was everything ('+EV.states.ALL.hit20+'%).'; }
      if(EV_STATE==='ok'){ var order=['Buy Opportunity','Extended — Wait for Pullback','Oversold Bounce','Hold / Watch','Caution — Downtrend'];
        body+='<div class="azl-tblwrap"><table class="azl-tbl"><thead><tr><th>State</th><th>vs same stocks</th><th>Range</th><th>Up</th><th>Reads</th></tr></thead><tbody>'+order.map(function(k){ var s=EV.states[k]; if(!s)return '';
          return '<tr'+(k===a.label&&a.hasTA?' class="azl-me"':'')+'><td>'+esc(STATE[k])+'</td><td>'+pp(s.vsSame)+'</td><td>'+rng(s.range)+'</td><td>'+s.hit20+'%</td><td>'+Number(s.n).toLocaleString('en-US')+'</td></tr>'; }).join('')+'</tbody></table></div>'+
          '<p class="azl-note">20 sessions ahead, in percentage points vs an equal mix of the same 100 stocks on the same days. '+esc(EV.universe)+'. A range that includes zero means no difference was shown.</p>'+
          (EV.trades?'<p class="azl-note">Traded as the page said (next open, page stop and target, 10 bp cost): '+EV.trades.winRatePct+'% wins, but wins averaged +'+EV.trades.avgWinPct+'% and losses '+EV.trades.avgLossPct+'%, for '+sg(EV.trades.avgR,2)+'R a trade. A win rate alone misleads.</p>':'')+
          '<p class="azl-note"><b>Limits:</b> '+esc((EV.limits||[]).join('; '))+'.</p>'; }
      if(a.edge&&!a.edge.thin&&a.edge.alpha20!=null)body+=row('In this snapshot',sg(a.edge.fwd20,2)+'% over 20 sessions, '+sg(a.edge.alpha20,2)+' pp vs SPY',Number(a.edge.n).toLocaleString('en-US')+' overlapping reads on '+a.edge.syms+' names; SPY is an easier bar than the same stocks');
      else if(a.edge&&a.edge.thin)body+=row('In this snapshot','too few reads to measure',a.edge.n+' reads');
      out.push({key:'edge',name:'Historical edge',status:st,tone:tone,line:line,proof:EV_STATE==='ok'?(EV.sample?'Made-up sample':'Measured on real prices'):'No record',body:body,slots:[/Historical Edge/]}); });

    // disagreements between answers (shown, never averaged away)
    var by={}; out.forEach(function(o){ by[o.key]=o; }); var dis=[];
    if(by.business.status==='Strong'&&/^Rich/.test(by.valuation.status))dis.push('Strong business, rich price.');
    if(by.business.status==='Weak'&&lead&&lead.cls==='leader')dis.push('The price is leading; the business numbers are weak.');
    if(/^Cheap/.test(by.valuation.status)&&lead&&lead.cls==='laggard')dis.push('Cheap for its growth, and lagging.');
    if(lead&&lead.cls==='leader'&&a.hasTA&&a.label==='Extended — Wait for Pullback')dis.push('A leader over 6 months, stretched right now.');
    if(lead&&lead.cls==='leader'&&a.hasTA&&a.label==='Caution — Downtrend')dis.push('A leader over 6 months, in a downtrend now.');
    if(by.growth.status==='Fast'&&/^Rich/.test(by.valuation.status))dis.push('Fast growth, already priced for it.');
    return {list:out,dis:dis,stName:stName,lead:lead};
  }

  /* ── swing plan card: replaces the v281 Recommendation card (no verb, no reward/risk mark) ── */
  function swingPlan(a,x){
    var h='<div class="card azl-plan"><div class="card-title"><span>Swing plan <span class="card-hint">levels, not advice</span></span></div>';
    if(!a.hasTA){ return h+'<div class="azl-line">Levels withheld: '+(a.stale?'the price history is stale.':'not enough price history yet.')+'</div></div>'; }
    var sp=(a.stop/a.price-1)*100, t1=(a.tp1/a.price-1)*100, t2=(a.tp2/a.price-1)*100;
    var lv=[['Price now','$'+a.price,''],['Loss limit','$'+a.stop+' ('+sg(sp,1)+'%)','limits loss, not a floor'],['First level above','$'+a.tp1+' ('+sg(t1,1)+'%)',a.tp1Basis==='assumed'?'assumed +6%, no resistance found':'nearest resistance'],['Second level','$'+a.tp2+' ('+sg(t2,1)+'%)','']];
    h+='<div class="azl-levels">'+lv.map(function(L){ return '<div><span>'+L[0]+'</span><b>'+L[1]+'</b>'+(L[2]?'<small>'+L[2]+'</small>':'')+'</div>'; }).join('')+'</div>';
    h+='<div class="azl-line"><b>What changes the read:</b> a daily close under <b>$'+a.stop+'</b> ends it. '+(a.tone==='neg'?'A close back above <b>$'+((a.sma50!=null&&a.sma50>a.price)?a.sma50.toFixed(2):a.tp1)+'</b> turns the trend up.':'A close above <b>$'+a.tp1+'</b> clears the first level.')+'</div>';
    var E=EV&&EV.entry;
    h+='<details class="lab-more"><summary>Entry, targets and reward/risk: what the tests found</summary><div class="azl-note" style="margin-top:4px">'+
      (E?'Waiting for a dip: an order 1 daily range lower filled '+E.limitFillPct[0]+'–'+E.limitFillPct[1]+'% of the time, and on the weaker half of the signals. Not proven better than buying at the next open. ':'')+
      'Nearer targets win more often and earn the same, so reward/risk is not shown as a quality mark. Reward to the first level here is '+(a.rr!=null?a.rr.toFixed(2):'—')+'× the risk to the stop: a fact about distance, not a score.</div></details>';
    if(x&&x.sizing)h+='<div data-priv="on" class="azl-line">Size by the loss limit ($'+x.sizing.perSh+' a share at risk): about <b>'+x.sizing.risk1+' shares</b> risks 1% of the book, <b>'+x.sizing.risk2+'</b> risks 2%.'+(x.held?' You hold '+(G('fmt')?G('fmt')(x.held.qty,0):x.held.qty)+'.':'')+'</div>';
    try{ if(G('chatBtn')&&G('eqTradePrompt'))h+='<div style="margin-top:11px">'+G('chatBtn')('az-'+a.sym,G('eqTradePrompt')({sym:a.sym,side:'(Analyze shows no proven edge for this state — confirm the idea before any order)',entry:'$'+a.entryLo+'–$'+a.entryHi,limit:a.entryHi,stop:a.stop,tp1:a.tp1,tp2:a.tp2,qty:((x&&x.sizing)?x.sizing.risk1:null)}))+(G('rhBtn')?G('rhBtn')(a.sym):'')+'</div>'; }catch(e){}
    return h+'</div>';
  }

  /* ── build / re-arrange ───────────────────────────────────────────────────────────────── */
  function titleOf(card){ var t=card.querySelector(':scope>.card-title'); return t?t.textContent:''; }
  /* Dec 2 2026 (Jack): the top line must help with THIS ticker: what the chart is doing, what is missing, what to watch,
     and the long-term read on its own. No call is printed until a rule validates (see the calls rule at the top). */
  function headline(a,A){
    if(!a.hasTA) return 'No swing read: '+(a.stale?'the price history is stale':'not enough price history')+'.'+longBit(A);
    var p=num(a.price), m=num(a.sma50), gap=(p>0&&m>0)?(p/m-1)*100:null, w;
    switch(a.label){
      case 'Extended — Wait for Pullback': w='. The pullback you’d wait for hasn’t happened'+(gap!=null?' (price '+sg(gap,0)+'% vs its 50-day)':''); break;
      case 'Caution — Downtrend': w='. Price is falling'+(gap!=null?' ('+sg(gap,0)+'% vs its 50-day)':'')+'; no tested rule buys or sells this'; break;
      case 'Oversold Bounce': w='. Bounce rules tested no better than holding'; break;
      case 'Buy Opportunity': w='. Trend rules tested no better than holding'; break;
      default: w='';
    }
    return (STATE[a.label]||a.label)+'. No validated swing entry'+w+'.'+longBit(A);
  }
  function longBit(A){ var o=null; (A.list||[]).forEach(function(r){ if(r.key==='long')o=r; });
    return o&&o.tone!=='unknown'?' Long-term: '+o.status+'.':''; }
  function build(a,el,again){
    var x={}; try{ x=G('azExtra')(a)||{}; }catch(e){}
    var ctx={earn:null,corr:null,none:null}; try{ ctx.earn=G('azEarn')(a.sym); }catch(e){} try{ ctx.corr=G('azCorr')(a); }catch(e){} try{ ctx.none=G('azEarnNone')(a.sym); }catch(e){}
    var A=answers(a,x,ctx), old=el.querySelector('.azl-wrap'), openKey=null;
    try{ openKey=localStorage.getItem('lab_az_open'); }catch(e){}
    if(old){ var op=old.querySelector('.azl-row[aria-expanded="true"]'); openKey=op?op.getAttribute('data-k'):''; }
    // collect the production cards once; on a redraw they are already parked in the panels
    var pool=[]; if(!again){ Array.prototype.forEach.call(el.querySelectorAll(':scope>.card'),function(c){ pool.push(c); }); }
    else { Array.prototype.forEach.call(old.querySelectorAll('.azl-legacy>.card'),function(c){ pool.push(c); }); }
    var wrap=document.createElement('div'); wrap.className='azl-wrap';
    var known=A.list.filter(function(o){return o.tone!=='unknown';}).length;
    var bottom=headline(a,A);
    var h='<div class="card azl-board"><div class="azl-top"><div><div class="azl-eyebrow">Eight answers · '+known+' of 8 have data</div><div class="azl-bottom">'+esc(bottom)+'</div></div></div>'+
      paperBanner(a.sym)+(A.dis.length?'<div class="azl-dis"><b>Answers disagree:</b> '+esc(A.dis.join(' '))+'</div>':'')+'<div class="azl-grid" role="list">';
    A.list.forEach(function(o,i){
      h+='<button type="button" class="azl-row azl-'+o.tone+'" data-k="'+o.key+'" aria-expanded="false" aria-controls="azl-p-'+o.key+'">'+
          '<span class="azl-n">'+(i+1)+'</span><span class="azl-main"><span class="azl-name">'+esc(o.name)+(o.sub?' <small>'+esc(o.sub)+'</small>':'')+'</span><span class="azl-linetxt">'+esc(o.line)+'</span></span>'+
          '<span class="azl-chip"><i aria-hidden="true">'+GL[o.tone]+'</i>'+esc(o.status)+'</span></button>'+
        '<section class="azl-panel" id="azl-p-'+o.key+'" data-k="'+o.key+'" hidden><div class="azl-phead"><b>'+esc(o.name)+'</b><span class="azl-proof">'+esc(o.proof)+'</span></div><div class="azl-pline">'+esc(o.line)+'</div>'+o.body+'<div class="azl-own"></div><details class="lab-more azl-more"><summary>Supporting detail</summary><div class="azl-legacy"></div></details></section>'; });
    h+='<div class="azl-fill" aria-hidden="true"></div></div></div>';
    wrap.innerHTML=h;
    // swing plan card (lab) + park the production cards under the answer they support
    var tmp=document.createElement('div'); tmp.innerHTML=swingPlan(a,x); var plan=tmp.firstChild;
    var rest=[];
    pool.forEach(function(c){ if(c.classList.contains('lab-az-head')||c.classList.contains('azl-board'))return;
      var t=titleOf(c); if(/Recommendation/.test(t)||c.classList.contains('azl-plan')){ c.remove(); return; }   // replaced by the lab swing plan
      var home=null; A.list.forEach(function(o){ if(!home&&o.slots&&o.slots.some(function(re){return re.test(t);}))home=o.key; });
      var warn=/Setup breakdown/.test(t)?'Model score, kept for reference. It did not rank later returns (rank link −0.011, t −0.7).':/Options Play/.test(t)?'Estimate built on a read with no proven edge. Reference only.':/Scenarios/.test(t)?'Case odds come from the model score, which did not rank later returns. Reference only.':null;
      if(warn&&!c.querySelector('.azl-warn')){ var w=document.createElement('div'); w.className='azl-warn'; w.textContent=warn; c.insertBefore(w,c.children[1]||null); }
      if(/Setup breakdown/.test(t)){ Array.prototype.forEach.call(c.querySelectorAll('div'),function(d){ if(d.children.length===0&&/Why this signal/.test(d.textContent)&&d.parentElement&&d.parentElement!==c)d.parentElement.remove(); }); }
      if(home){ var slot=wrap.querySelector('#azl-p-'+home+' .azl-legacy'); if(/Chart read/.test(t))slot.insertBefore(c,slot.firstChild); else slot.appendChild(c); } else rest.push(c); });
    wrap.querySelector('#azl-p-swing .azl-own').appendChild(plan);
    Array.prototype.forEach.call(wrap.querySelectorAll('.azl-more'),function(d){ var n=d.querySelector('.azl-legacy').children.length; if(!n)d.remove(); else d.querySelector('summary').textContent='Supporting detail · '+n+' card'+(n===1?'':'s')+' from v281'; });
    // header: state in plain words, no verb, no confidence %, no setup gauge
    var head=el.querySelector(':scope>.lab-az-head');
    if(head&&!again){ head.style.borderLeftColor='var(--sl-rule,#d1d5db)'; var call=head.querySelector('.lab-az-call');
      if(call){ call.style.color=''; call.classList.add('azl-state'); call.textContent=A.stName; var cf=call.nextElementSibling; if(cf)cf.textContent=a.hasTA?'State of the chart · not a call':'Technical read withheld'; }
      var su=head.querySelector('.lab-az-setup'); if(su)su.remove(); }
    if(old)old.remove();
    if(head&&head.nextSibling)el.insertBefore(wrap,head.nextSibling); else el.insertBefore(wrap,el.firstChild);
    Array.prototype.forEach.call(wrap.querySelectorAll('.azl-row'),function(b){ b.addEventListener('click',function(){ toggle(wrap,b.getAttribute('data-k'),true); }); });
    var wide=wrap.getBoundingClientRect().width>=760;
    if(openKey&&wrap.querySelector('.azl-row[data-k="'+openKey+'"]'))toggle(wrap,openKey,false,true); else if(wide&&openKey!=='')toggle(wrap,'swing',false,true);
    el.__azlA=a;
  }
  function toggle(wrap,key,user,forceOpen){
    var wide=wrap.getBoundingClientRect().width>=760, was=null;
    Array.prototype.forEach.call(wrap.querySelectorAll('.azl-row'),function(b){ var k=b.getAttribute('data-k'), p=wrap.querySelector('#azl-p-'+k), on=b.getAttribute('aria-expanded')==='true'; if(on)was=k;
      var open=(k===key)&&(forceOpen||!on||wide); b.setAttribute('aria-expanded',open?'true':'false'); if(open)p.removeAttribute('hidden'); else p.setAttribute('hidden',''); });
    var nowOpen=wrap.querySelector('.azl-row[aria-expanded="true"]');
    if(user){ try{ localStorage.setItem('lab_az_open',nowOpen?nowOpen.getAttribute('data-k'):''); }catch(e){} }
    try{ window.dispatchEvent(new Event('resize')); }catch(e){}
  }
  /* ---- Experimental Paper Buys (Jack, Dec 3 2026): weekly cohorts from analyze-lab/results/paper-*.json via evidence.json ---- */
  function pDay(d){ if(!d)return '—'; var t=new Date(String(d).slice(0,10)+'T12:00:00Z'); return ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][t.getUTCMonth()]+' '+t.getUTCDate(); }
  function pTime(iso){ try{ return new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(iso))+' ET'; }catch(e){ return String(iso).slice(0,16); } }
  function pSigned(v,u){ return v==null?'—':(v>0?'+':'')+v.toFixed(1)+(u||'%'); }
  function paperFor(sym){ var P=EV&&EV.paper; if(!P||!P.list)return null; for(var i=0;i<P.list.length;i++){ var c=P.list[i]; if(!c.open)continue; for(var k=0;k<c.names.length;k++)if(c.names[k].sym===sym)return {c:c,n:c.names[k]}; } return null; }
  function cpStrip(P,cp,avg){ return '<div class="azl-cps" aria-label="Checkpoints">'+P.checkpointSessions.map(function(k){ var v=cp?cp[k]:null; if(avg&&v)v=v.avgPct; return '<span class="azl-cp'+(v==null?'':v>=0?' pos':' neg')+'"><small>'+k+' s</small><b>'+(v==null?'–':pSigned(v))+'</b></span>'; }).join('')+'</div>'; }
  function paperBanner(sym){ var hit=paperFor(sym), P=EV&&EV.paper; if(!hit)return ''; var c=hit.c, n=hit.n;
    return '<div class="azl-paper" id="azl-paper-one"><div class="azl-paper-h"><b>🧪 Experimental Paper Buy</b><span>unproven · paper only · no order</span></div>'+
      '<div class="azl-paper-g">'+
        '<div><small>Entry</small><b>'+(n.entry?'$'+n.entry.toFixed(2):'Next open')+'</b><i>'+(n.entry?pDay(c.entryDate)+' open':pDay(c.entryPlanned)+' · ref $'+n.ref.toFixed(2)+' ('+pDay(n.refDate)+' close)')+'</i></div>'+
        '<div><small>Exit</small><b>Session 60 close</b><i>about '+pDay(c.exitAbout)+'</i></div>'+
        '<div><small>Target price</small><b>None</b><i>time exit only; targets tested, added nothing</i></div>'+
        '<div><small>Rank</small><b>'+n.rank+' of 10</b><i>6-month strength vs SPY</i></div></div>'+
      cpStrip(P,n.cp,false)+
      '<p class="azl-note">Locked '+esc(pTime(c.loggedAt))+', before the '+pDay(c.entryPlanned)+' open. Checked at 5, 10, 20, 40 and 60 sessions. Why unproven: 5 stocks made '+(EV.earnCall?EV.earnCall.lead60.top5SharePct:69)+'% of this rule’s past gain.</p></div>'; }
  function paperLanding(){ try{ var find=document.querySelector('.card.lab-az-find'), P=EV&&EV.paper, old=document.getElementById('azl-paper-list'); if(!find||!P||!P.list||!P.list.length){ return; }
      var open=P.list.filter(function(c){ return c.open; }); if(!open.length)return; var c=open[0], key=P.updated+'|'+c.id+'|'+open.length; if(old&&old.getAttribute('data-key')===key)return; if(old)old.remove();
      var card=document.createElement('div'); card.className='card azl-paper azl-paper-list'; card.id='azl-paper-list'; card.setAttribute('data-key',key);
      var h='<div class="azl-paper-h"><b>🧪 Experimental Paper Buys</b><span>week of '+pDay(c.entryPlanned)+' · unproven · paper only</span></div><div class="azl-paper-chips">'+
        c.names.map(function(n){ var last=null; P.checkpointSessions.forEach(function(k){ if(n.cp&&n.cp[k]!=null)last=n.cp[k]; });
          return '<button type="button" class="azl-pchip" onclick="runAnalysis(\''+n.sym+'\')"><b>'+esc(n.sym)+'</b><small>'+(last!=null?pSigned(last):'$'+(n.entry||n.ref).toFixed(2))+'</small></button>'; }).join('')+'</div>'+
        '<div class="azl-paper-meta">'+(c.entryDate?'Prices: entry at the '+pDay(c.entryDate)+' open':'Prices: '+pDay(c.names[0].refDate)+' close (reference) · entry at the next open, '+pDay(c.entryPlanned))+' · exit after 60 sessions (about '+pDay(c.exitAbout)+') · no price target · locked '+esc(pTime(c.loggedAt))+'</div>'+
        (Object.keys(c.checkpoints).length?cpStrip(P,c.checkpoints,true):'<div class="azl-paper-meta">First check after 5 sessions.</div>');
      open.slice(1).forEach(function(o){ var ks=Object.keys(o.checkpoints), k=ks[ks.length-1], v=k?o.checkpoints[k]:null; h+='<div class="azl-paper-old"><span>Week of '+pDay(o.entryPlanned)+'</span><b>'+(v?pSigned(v.avgPct)+' at '+k+' sessions':'no check yet')+'</b><i>'+(v&&v.vsSamePP!=null?pSigned(v.vsSamePP,' pp')+' vs same stocks':'')+'</i></div>'; });
      card.innerHTML=h; find.parentNode.insertBefore(card,find.nextSibling); }catch(e){} }
  try{ loadEvidence(); new MutationObserver(function(){ paperLanding(); }).observe(document.body,{childList:true,subtree:true}); }catch(e){}
  window.PFAnalyzeLab={ ratable:ratable, load:loadNumbers, enhance:function(a,el){ try{ if(!a||!el)return; loadEvidence(); if(!isSample())loadNumbers(); build(a,el,false); }catch(e){ try{ console.error('[analyze-lab]',e); }catch(_){} } },
    _answers:function(sym){ var a=G('analyzeStock')(sym); if(!a)return null; var x=G('azExtra')(a)||{}; var none=null; try{ none=G('azEarnNone')(sym); }catch(e){} return answers(a,x,{earn:G('azEarn')(sym),corr:G('azCorr')(a),none:none}); },
    _evidence:function(){ return {state:EV_STATE,ev:EV}; } };
  // if Analyze painted before this file loaded, paint it again so the board appears
  try{ var el0=document.getElementById('az-result'), t0=document.getElementById('az-ticker');
    if(el0&&el0.children.length&&!el0.querySelector('.azl-wrap')&&t0&&t0.value&&typeof window.runAnalysis==='function')window.runAnalysis(String(t0.value).toUpperCase()); }catch(e){}
})();
