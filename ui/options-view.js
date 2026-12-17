/* Read-only presentation adapter for new and previously encrypted Options snapshots.
   Never join a carried option to another timestamp, account or currently selected book. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./options-math.js'));
  else root.PFOptions = factory(root.PFOptionMath);
})(globalThis, function (math) {
  'use strict';
  const num = v => typeof v==='number' && Number.isFinite(v) && v>=0 ? v : null;
  const positive = v => num(v) || null;
  const money = v => Number.isFinite(v) ? (v<0?'−':'')+'$'+Math.abs(v).toFixed(2) : '—';
  const pct = v => Number.isFinite(v) ? v.toFixed(1)+'%' : '—';
  const asDay = stamp => {
    if (!Number.isFinite(Date.parse(stamp))) return null;
    return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(new Date(stamp));
  };

  function adapt(snapshot, row, kind) {
    const idea = kind === 'idea';
    const call = idea ? row.strategy==='Covered call' :
      row.type==='call' && row.side==='short' && row.covered===true;
    const i = {...row, dte:math.dte(row.expiration,snapshot.asOf), asDay:asDay(snapshot.asOf)};
    delete i.confidence;
    delete i.assignProb;
    if (!idea || i.strategy!=='Long call' || i.optSide!=='long') delete i.pop;
    const history = snapshot.ivHistory?.[i.underlying];
    const rank = math.rank(history);
    // A stock-level observation can come from a different contract. Never grade the sale.
    i.ivRank = i.live && positive(i.iv) && history?.at?.(-1)?.d===snapshot.asOf?.slice?.(0,10) &&
      history.at(-1).v===i.iv && i.iv===snapshot.ivObserved?.[i.underlying] ? rank.value : null;
    i.ivCount = rank.count;
    const incomplete = kind==='pending' && (i.state==='partially_filled' || i.multiLeg || i.multiLeg==null);
    if (incomplete && call) {
      i.perShare = null;
      i.premium = null;
    }
    const premium = num(idea ? (i.live ? i.premium : i.estPremium) : i.perShare);
    const spot = positive(i.underlyingPx);
    const strike = positive(i.strike);
    const basis = positive(i.costBasis);
    if (idea && (call || i.strategy==='Cash-secured put')) {
      const capital = call ? spot : strike;
      i.income = premium==null ? null : Math.round(100*premium);
      i.annYield = capital && i.dte && premium!=null ? Math.round(premium/capital*36500/i.dte) : null;
      // Do not repeat hard-coded advice or a stale yield from old generated prose.
      i.thesis = call ? [
        ...(num(i.shares)!=null && num(i.freeShares)!=null ? [i.shares+' shares held · '+i.freeShares+' shares unpledged at the snapshot.'] : []),
        'One call caps the sale price on 100 shares. The credit cushions only part of a decline.',
        'A mark is a snapshot, not a fill. Check the bid and events before expiry.'
      ] : ['Assignment requires buying 100 shares at the strike. A decline below the net purchase price can cause a loss.'];
      if (!call) i.breakeven = strike && premium!=null ? +(strike-premium).toFixed(2) : null;
    } else if (idea) {
      i.thesis=(i.thesis||[]).map(t=>String(t).replace(/~?\d+d(?=\b)/g,i.dte==null?'unknown days':i.dte+'d'));
    }
    if (call) {
      if (idea && i.live && (premium==null || !strike || i.dte==null)) i.quoteIncomplete=true;
      i.covered = true;
      i.costBasis = basis;
      i.underlyingPx = spot;
      i.cc = math.covered({spot,basis,strike,premium,days:i.dte,ivPct:i.live ? positive(i.iv) : null});
      i.breakeven = i.cc.breakEven;
      i.credit = premium;
      if (!idea && i.guardrail) {
        const g={...i.guardrail};
        // Preserve the saved tier and decision. The share sale alone excludes the credit.
        if (premium==null) {
          g.profitCaptured=g.ifAssignedPerSh=g.ifAssignedTotal=null;
          g.text='Saved alert. Combined outcome unavailable without a confirmed single-leg credit.';
        } else if (g.tier==='STRIKE_UNDER_BASIS') {
          g.text='The strike is below the share cost before premium. The combined result includes this credit.';
        }
        i.guardrail=g;
      }
      i.kind = kind;
      // Never substitute the strike, the current mark, or another account's basis.
      i.chartBasis = basis ?? (idea ? spot : null);
      if (kind==='pending') i.summary=incomplete ? 'Complete single-leg credit unverified.' : 'Pending order. Outcomes assume a fill at the displayed credit.';
    }
    return i;
  }

  function badge(i) {
    if (!i.live || !positive(i.iv)) return '';
    const label = i.ivRank!=null ? 'IV rank '+i.ivRank+' · '+i.ivCount+' obs' :
      i.ivCount<60 ? 'IV history '+i.ivCount+'/60' : 'IV rank unavailable';
    return '<span class="badge oc-iv" title="Symbol IV range. At least 60 distinct readings, up to 260. Contracts can vary.">'+label+'</span>';
  }
  const pair = (k,v) => '<div><dt>'+k+'</dt><dd>'+v+'</dd></div>';
  function model(i) {
    const c=i.cc;
    const quality=[];
    const bid=num(i.bid), ask=positive(i.ask);
    if (i.live && bid!=null && ask!=null && bid<=ask) {
      quality.push('Bid '+money(bid)+' · ask '+money(ask)+' · spread '+money(ask-bid));
    } else quality.push('Bid and ask unverified');
    if (i.kind==='idea' && !i.live) {
      quality.push(!Object.hasOwn(i,'realizedVolPct') ? 'Estimate source unverified' :
        positive(i.realizedVolPct)>5 && i.realizedVolPct<400 ? 'Premium modeled from historical volatility' :
          'Premium uses a generic volatility assumption');
    }
    if (i.live && num(i.volume)!=null) quality.push('Volume '+i.volume);
    if (i.live && num(i.openInterest)!=null) quality.push('Open interest '+i.openInterest);
    if (i.live && positive(i.iv)) quality.push('IV '+pct(i.iv));
    if (positive(i.realizedVolPct)) quality.push('Historical volatility '+pct(i.realizedVolPct)+' (20–60 closes, may lag)');
    const date=i.earningsDate;
    quality.push(i.asDay && date>=i.asDay && date<=i.expiration && math.dte(date,i.asDay)!=null ?
      'Earnings in window · '+date : 'Earnings in window unconfirmed');
    return '<details class="oc-model"><summary>Price quality &amp; model</summary>'+
      '<p>'+quality.join(' · ')+'</p>'+
      (c.itmPct==null ? '<p>No expiry probabilities without a quoted IV, stock price and time remaining.</p>' :
        '<dl>'+pair('Above strike at expiry',pct(c.itmPct))+
        (i.kind==='idea'?pair('Profit from spot',pct(c.fromSpotPct)):'')+
        (i.costBasis!=null?'<div class="oc-private" data-priv="on"><dt>Profit from cost</dt><dd>'+pct(c.profitPct)+'</dd></div>':'')+'</dl>'+
        '<p>Risk-neutral model with snapshot IV, zero rates and dividends. Profit includes shares and this call. These are estimates at expiry. Assignment can occur earlier.</p>')+
      '<p>IV rank compares the latest symbol reading with its range across up to 260 observed days, with a minimum of 60. Contracts may differ.</p></details>';
  }
  function panel(i) {
    if (!i.cc) return '';
    const c=i.cc;
    const term=i.kind==='pending'?'If filled · ':i.kind==='idea'?(i.live?'At mark · ':'Estimate · '):'At entry · ';
    const missing=i.credit==null || !positive(i.strike);
    const costBreak = c.breakEven!=null ? money(c.breakEven) :
      c.maxGain<0 ? 'Unreachable' : c.maxLoss===0 ? 'No loss range' : '—';
    const position = missing ? '<p>Entry credit or strike missing. Combined payoff unavailable.</p>' :
      '<p class="oc-lead">'+term+'Holding wins above <strong>'+money(c.crossover)+'</strong></p>'+
      (i.kind==='idea' && i.underlyingPx!=null ?
        '<dl>'+pair('Stock price',money(i.underlyingPx))+pair('Break-even from spot',money(c.fromSpot))+
        pair('Period premium',pct(c.periodPct))+'</dl>':'')+
      (i.costBasis==null ? '<p>Share cost unavailable. No personal break-even.</p>' :
        '<div class="oc-private" data-priv="on"><dl>'+pair('Avg share cost',money(i.costBasis))+
        pair('Cost break-even',costBreak)+pair('Capped P&amp;L / share',money(c.maxGain))+'</dl>'+
        (c.maxGain<0 ? '<p class="oc-alert">Even assignment leaves a loss at this cost.</p>':'')+
        '<p>Loss at zero per share '+money(c.maxLoss)+'. Includes only this credit, before fees and taxes.</p></div>');
    return '<section class="oc-panel">'+position+
      (i.kind==='idea' && !missing && i.underlyingPx && i.dte>0 ?
        '<details class="oc-compare"><summary>Compare with holding &amp; another strike</summary>'+
        '<p>Per 100 shares from the stock price shown. Try a second quote. The same end price applies to both dates. Inputs stay on this page.</p>'+
        '<div class="oc-inputs">'+input('end','At expiry',i.strike)+input('strike','Other strike')+input('premium','Credit / share')+'</div>'+
        '<label class="oc-date">Other expiry<input type="date" name="expiry" autocomplete="off" value="'+i.expiration+'"></label>'+
        '<output aria-live="polite"></output></details>':'')+model(i)+'</section>';
  }
  function input(name,label,value) {
    return '<label>'+label+'<input inputmode="decimal" type="number" step="any" min="0" autocomplete="off" name="'+name+'" value="'+(value??'')+'"></label>';
  }
  function bind(container, ideas) {
    // Closures only, no account values in HTML attributes, links or browser storage.
    for (const [index,card] of Array.from(container.querySelectorAll('[data-oc-idea]')).entries()) {
      const el=card.querySelector('.oc-compare'), i=ideas[index];
      if (!el || !i?.cc) continue;
      function update() {
        const field=k=>el.querySelector('[name="'+k+'"]');
        const terminal=num(field('end').valueAsNumber), strike=positive(field('strike').valueAsNumber);
        const premium=num(field('premium').valueAsNumber), basis=i.underlyingPx;
        const out=el.querySelector('output');
        if (terminal==null) {out.textContent='Enter a nonnegative expiry price.';return;}
        const baseline=math.scenario({basis,strike:i.strike,premium:i.credit,terminal});
        const result=(name,profit,diff)=>'<div><span>'+name+'</span><b>'+money(profit*100)+'</b><span>'+money(diff*100)+'</span></div>';
        let html='<div><span>Strategy</span><span>P&amp;L</span><span>vs hold</span></div>'+
          result('Hold',baseline.hold,0)+result(money(i.strike)+' call',baseline.covered,baseline.difference);
        const date=field('expiry').value;
        const days=math.dte(date,i.asDay);
        if (strike && premium!=null && premium<=basis && days>0) {
          const other=math.scenario({basis,strike,premium,terminal});
          html+=result(money(strike)+' call',other.covered,other.difference)+
            '<p>Other call · '+days+' days · '+pct(premium/basis*100)+' premium · holding wins above '+money(strike+premium)+'.</p>'+
            (date!==i.expiration?'<p>Different horizons. Compare each call with holding to its own expiry.</p>':'');
        } else if (field('strike').value || field('premium').value) {
          html+='<p>Enter a future expiry, positive strike and credit from zero through the stock price.</p>';
        }
        out.innerHTML=html;
      }
      el.addEventListener('input',update);
      update();
    }
  }
  return {adapt,badge,panel,bind,money};
});
