// Read-only context. Never infer fills or change research levels.
(function(root, factory) {
  if (typeof module==='object' && module.exports) module.exports=factory(require('./apex-entry.js'),require('./apex-alternatives.js'),require('./apex.js'));
  else root.ApexReview=factory(root.ApexEntry,root.ApexAlternatives,root.Apex);
})(globalThis,function(Entry,Alternatives,Apex){
  'use strict';
  const stamp=s=>typeof s==='string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
  const number=v=>(typeof v==='number'||typeof v==='string')&&Number.isFinite(+v)&&+v>0?+v:null;
  function quote(data,sym,now){
    const q=data?.quotes?.[sym], gen=stamp(data?.generatedAt);
    const timely=t=>Number.isFinite(t)&&t<=now+300000&&now-t<=Apex.C.PRICE_FRESH_MIN*60000;
    if(!q||!timely(gen)||stamp(q._fetchedAt)!==gen)return null;
    // A carried quote, a fresh download of an old trade, and a previous close
    // must not be labelled current just because the account was refreshed.
    const candidates=[
      [q.last_trade_price,q.last_trade_at],
      [q.last_extended_hours_trade_price,q.last_extended_hours_trade_at]
    ].map(([p,t])=>({price:number(p),time:stamp(t)}))
     .filter(v=>v.price&&timely(v.time)&&v.time<=gen+300000).sort((a,b)=>b.time-a.time);
    return candidates[0]||null;
  }
  function review(row,asOf,data,now=Date.now()){
    const q=quote(data,row.sym,now), priorClose=number(row.priorClose);
    const start=stamp(row.firstRecommendedAt)<=stamp(asOf)?row.firstRecommendedAt:asOf;
    return {...Entry.classify({limit:number(row.limit),quote:q?.price,priorClose,fresh:!!q,orderType:row.orderType,
        target:number(row.target??row.tp1),asOf:start,now}),
      // Market hours are independent of whether a fresh trade was observed.
      marketOpen:Entry.openUntil(now)!=null,
      sessionOpen:!!q && q.time>=stamp(asOf) && Entry.sameOpenSession(q.time,now),
      quote:q?.price??null,quoteAsOf:q?new Date(q.time).toISOString():null,priorClose,setup:row.entryState||row.setup||null};
  }
  // A price touch cannot certify an account. Only the private, broker-connected
  // producer supplies the evidence. Check it again as the page ages.
  const checks=['account','allOrders','noConflict','exposure','buyingPower','earnings','wash','thesis','tradable','exits'];
  const maxAge=5*60000;
  function approval(scan,row,data,v,now=Date.now()){
    const m=data?.main, a=m?.apexChecks?.[row.sym];
    if(m?.apexPaused?.scan===scan?.asOf && m.apexPaused.names?.includes(row.sym))return null;
    const live=scan?.rulesVersion==='v2.9';
    if(live){
      const selected=scan.top5?.filter?.(r=>r?.sym===row.sym);
      if(selected?.length!==1 || !Apex.sameEntry(selected[0],row) ||
         [selected[0],row].some(r=>Apex.selectionBlock(r,scan.asOf)||!(stamp(r.tradableAt)<=stamp(a?.checkedAt)) ||
           Entry.withinSessions(r.earningsDate,now,Apex.C.EARN_DAYS)))return null;
    }
    if(!a || row.sym==='IREN' || row.picked!==true || row.tradable!==true ||
       !(scan?.targets?.[row.sym]>0) || !Apex.researchStatus(scan,now).ready ||
       !scan.rulesVersion || a.version!==scan.rulesVersion || a.scan!==scan.asOf ||
       a.book!=='Apex' || a.symbol!==row.sym || !Number.isSafeInteger(a.qty) || a.qty<1 ||
       !checks.every(k=>a[k]===true) || m.positionsCarried!==false ||
       m.asOf!==data.generatedAt || m.placedBuys?.asOf!==data.generatedAt ||
       m.openOrders?.asOf!==data.generatedAt || !m.placedBuys.bySym || !m.openOrders.bySym)return null;
    const times=[data.generatedAt,a.checkedAt,a.accountAt,a.ordersAt,a.askAt,v?.quoteAsOf];
    if (live) times.push(row.tradableAt, scan.top5.find(r=>r.sym===row.sym).tradableAt);
    if(!times.every(t=>stamp(t)<=now && now-stamp(t)<maxAge && Entry.sameOpenSession(t,now)) ||
       ![a.accountAt,a.ordersAt,a.askAt].every(t=>stamp(t)<=stamp(a.checkedAt)) ||
       stamp(a.checkedAt)<stamp(scan.asOf) || !v.sessionOpen || v.reviewDue!==false ||
       v.calendarUnavailable || v.targetReached || !(v.quote>row.stop && v.quote<=row.limit) ||
       !Number.isFinite(a.ask) || !(a.ask>row.stop && a.ask<=row.limit) ||
       !['limit','stop_limit','stop-limit'].includes(row.orderType) ||
       !Apex.sameEntry(a,row) ||
       ![row.limit,row.stop,row.tp1].every(Number.isFinite) || !(0<row.stop && row.stop<row.limit) ||
       (row.tp1-row.limit)/(row.limit-row.stop)<Apex.C.RR_MIN ||
       (row.maxPx!=null && !(row.limit<=row.maxPx)))return null;
    const b=m.placedBuys.bySym[row.sym];
    if(b && (b.state!=='filled'||!(stamp(b.at)<stamp(scan.asOf))))return null;
    if(row.orderType!=='limit' && (!(row.trigger>0 && row.trigger<=v.quote && row.trigger<=a.ask) ||
       !Entry.sameOpenSession(a.triggerAt,now) || !(stamp(scan.asOf)<=stamp(a.triggerAt) &&
       stamp(a.triggerAt)<=stamp(v.quoteAsOf) && stamp(a.triggerAt)<=stamp(a.askAt))))return null;
    const until=Math.min(Entry.openUntil(now),Math.min(...times.map(stamp))+maxAge);
    if(!(until>now))return null;
    const approved={qty:a.qty,checkedAt:a.checkedAt,ask:a.ask,until};
    // Bind the short-lived approval to the exact scan and prices too. Reusing
    // a review after a refresh must never authorize a changed order.
    if(live)Object.assign(approved,{scan:a.scan,symbol:a.symbol,limit:a.limit,stop:a.stop,
      trigger:a.trigger,tp1:a.tp1,orderType:a.orderType});
    return approved;
  }
  const reasons={
    research:'Weekly research could not be validated.', proof:'No matching broker verification was supplied.',
    instrument:'Instrument or entry details could not be verified.', held:'Held position plans were unavailable.',
    session:'Outside a verified market session.', open:'Open orders were incomplete.',
    history:'Order history was incomplete.', account:'Account balances or holdings could not be verified.',
    missing:'No verification record for this selection.', duplicate:'Conflicting verification records.',
    conflict:'An existing or recent buy needs review.', quote:'Regular trade evidence was incomplete or inconsistent.',
    stale:'Quote or account timestamps failed the five-minute check.', ask:'Ask missing or outside the permitted range.',
    sizing:'Order details or portfolio sizing could not be confirmed.', allOrders:'Order coverage unverified.',
    noConflict:'Order conflict check did not pass.', exposure:'Exposure check did not pass.',
    buyingPower:'Buying power unverified or insufficient.', earnings:'Earnings check did not pass.',
    wash:'Wash sale check did not pass.', thesis:'Investment thesis needs review.',
    tradable:'Robinhood tradability unverified.', exits:'Exit coverage unverified.',
    evidence:'The account check did not finish.'
  };
  // What an unfinished check could not read, by the refresh's own fixed file names.
  const unread={portfolio:'buying power',positions:'holdings','main-open-orders':'open orders',
    'main-orders-incremental':'recent fills','main-all-orders':'full order history',quotes:'live prices',
    'apex-tradability':'Robinhood tradability','apex-earnings':'earnings dates',
    'main-trades':'trade history','agentic-trades':'trade history of the other account'};
  function explain(scan,row,data,now){
    const d=data.main?.apexDiagnostics, a=data.main?.apexChecks?.[row.sym];
    // Reconstruct only the expiry of evidence that would have passed at publication.
    // Never return historic approval or quantity through this display path.
    if(a){
      const at=Math.max(stamp(data.generatedAt),stamp(a.checkedAt));
      if(Number.isFinite(at)&&at<=now){
        const past=approval(scan,row,data,review(row,scan.asOf,data,at),at);
        if(past?.until<=now)return {expiredAt:new Date(past.until).toISOString()};
      }
      return {issue:'The saved checks no longer match this entry.'};
    }
    if(d?.scan!==scan.asOf||d.at!==data.generatedAt)return {};
    const key=d.symbols?.[row.sym]||d.reason;
    if(typeof key!=='string'||!Object.hasOwn(reasons,key))return {};
    const gaps=key==='evidence'&&Array.isArray(d.missing)?d.missing.filter(f=>Object.hasOwn(unread,f)).map(f=>unread[f]):[];
    return {issue:reasons[key]+(gaps.length?' Not confirmed: '+gaps.join(', ')+'.':'')};
  }
  function context(scan,data,cfg,st,out,earn,now=Date.now()){
    const entryReviews={};
    if(!cfg.researchReady)return {entryReviews,alternatives:null};
    for(const row of Array.isArray(scan?.top5)?scan.top5:[]){
      if(!row||!Object.hasOwn(scan.targets||{},row.sym)||row.sym==='IREN')continue;
      const level=Apex.levelsFor(cfg,row.sym);
      if(level){
        const v=review({...row,limit:level.limit,orderType:level.orderType},scan.asOf,data,now);
        if(scan.rulesVersion==='v2.9' && Entry.withinSessions(row.earningsDate,now,Apex.C.EARN_DAYS))
          v.earningsHold=row.earningsDate;
        if(data?.main?.apexPaused?.scan===scan.asOf && data.main.apexPaused.names?.includes(row.sym))v.paused=true;
        const current=cfg.researchVersion!=='v2.9' ||
          (scan.rulesVersion===cfg.researchVersion && scan.asOf===cfg.researchAsOf &&
           !Apex.selectionBlock(cfg.levels?.[row.sym],scan.asOf) && Apex.sameEntry(level,row));
        const a=current && approval(scan,row,data,v,now);
        if(a)v.approval=a;
        else if(scan.rulesVersion==='v2.9')Object.assign(v,explain(scan,row,data,now));
        entryReviews[row.sym]=v;
      }
    }
    if(scan?.rulesVersion==='v2.9'||cfg.researchVersion==='v2.9')return {entryReviews,alternatives:null};
    // Never insert alternative levels into cfg, targets, sizing, trades or confirmation.
    const pool=Alternatives.read(scan,Apex.C.RR_MIN);
    const alternatives=pool?.filter(r=>{
      const days=earn?.[r.sym]?.daysAway;
      if(days!=null&&days>=0&&days<=Apex.C.EARN_DAYS)return false;
      const view={...Apex.DEFAULT_CFG,...cfg,levels:{...cfg.levels,[r.sym]:{...r,tp1:r.target,tradable:true}}};
      return Apex.themeRoom(st,view,r.sym)>=r.limit&&!Apex.buyBlock(st,out,view,r.sym);
    }).map(r=>({...r,review:review(r,scan.asOf,data,now)}))??null;
    return {entryReviews,alternatives};
  }
  function label(r,stop){
    if(!r)return 'Check quote';
    if(r.targetReached)return 'Target reached · review';
    if(r.quote!=null&&r.quote<=stop)return 'At or below stop · review';
    if(r.reviewDue)return 'Five-session review due';
    const gap=r.gapPct>0?' · '+r.gapPct.toFixed(1)+'% drop':'';
    return ({deep:'Deep pullback'+gap,waiting:'Waiting for limit'+gap,near:'At or below limit · verify',conditional:'Conditional entry',unknown:'Check quote'})[r.kind];
  }
  return {review,context,label,approval,checks};
});
