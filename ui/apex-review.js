// Display-only context. Never a source of broker fills, scores or executable levels.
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
      quote:q?.price??null,quoteAsOf:q?new Date(q.time).toISOString():null,priorClose,setup:row.entryState||row.setup||null};
  }
  function context(scan,data,cfg,st,out,earn,now=Date.now()){
    const entryReviews={};
    if(!cfg.researchReady)return {entryReviews,alternatives:null};
    for(const row of Array.isArray(scan?.top5)?scan.top5:[]){
      if(!row||!Object.hasOwn(scan.targets||{},row.sym)||row.sym==='IREN')continue;
      const level=Apex.levelsFor(cfg,row.sym);
      if(level)entryReviews[row.sym]=review({...row,limit:level.limit,orderType:level.orderType},scan.asOf,data,now);
    }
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
  return {review,context,label};
});
