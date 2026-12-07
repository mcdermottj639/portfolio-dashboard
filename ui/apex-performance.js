// The first live risk review was Nov 5. Use the preceding recorded valuation
// so the first trading day counts. Never splice in earlier performance.
(function(root, factory){
  const api=factory();
  if(typeof module==='object' && module.exports) module.exports=api;
  else root.ApexPerformance=api;
})(globalThis,function(){
  'use strict';
  const baseline='2026-11-04';
  function day(t){
    if(typeof t!=='string'||!/^\d{4}-\d\d-\d\d(?:T|$)/.test(t))return null;
    const d=t.slice(0,10);
    return Number.isFinite(Date.parse(t))&&new Date(d).toISOString().slice(0,10)===d?d:null;
  }
  function period(history){
    if(!Array.isArray(history))return null;
    const points=[];
    for(const row of history){
      const t=day(row?.t);
      if(!t)return null;
      if(t<baseline)continue;
      const prev=points.at(-1);
      if(!Number.isFinite(row.equity)||row.equity<=0||!Number.isFinite(row.cumFlow)||
         (prev&&(t<=prev.t||row.basisShift)))return null;
      const factor=prev?(row.equity-(row.cumFlow-prev.cumFlow))/prev.equity:1;
      const growth=(prev?.growth??1)*factor;
      if(!(growth>0)||!Number.isFinite(growth*100))return null;
      points.push({t,equity:row.equity,cumFlow:row.cumFlow,growth});
    }
    if(points.length<2)return null;
    const first=points[0],last=points.at(-1),flow=last.cumFlow-first.cumFlow;
    const pnl=last.equity-first.equity-flow;
    if(!Number.isFinite(pnl))return null;
    return {start:first.t,end:last.t,partial:first.t!==baseline,points,flow,pnl,ret:100*(last.growth-1)};
  }
  // Explain the existing full-history calculation, including its legacy jump
  // adjustment. Never import these inferred adjustments into the launch series.
  function largest(st){
    if(!st)return [];
    return st.EH.slice(1).map((row,j)=>{
      const prior=st.EH[j],start=day(prior.t),end=day(row.t);
      const change=100*(st.mult[j+1]/st.mult[j]-1);
      const flow=st.cumFlows[j+1]-st.cumFlows[j];
      const kind=row.basisShift?'Basis change':
        Number.isFinite(prior.cumFlow)&&Number.isFinite(row.cumFlow)?'Est. flow':'Legacy adjustment';
      return {start,end,change,flow,kind};
    }).filter(x=>x.start&&x.end&&Number.isFinite(x.change)&&Number.isFinite(x.flow))
      .sort((a,b)=>Math.abs(b.change)-Math.abs(a.change)).slice(0,5);
  }
  return {period,largest,day};
});
