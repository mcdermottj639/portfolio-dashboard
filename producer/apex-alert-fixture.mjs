// Synthetic Monday selection for offline alert tests. No account or network.
export function selection(asOf='2026-12-07T13:00:00Z',limit=100){
  const row={sym:'Y',name:'Example',picked:true,setup:'B',sector:'Healthcare',theme:'health',
    composite:8,entry:limit,limit,trigger:limit,stop:limit*.9,tp1:limit*1.2,atr:limit*.05,
    stopBasis:'entry - 2 ATR',orderType:'limit',earningsDate:'2027-01-20',firstRecommendedAt:asOf,why:'Example'};
  return {schema:1,kind:'apex-live',rulesVersion:'v2.9',sourceVersion:'v2.9-paper-1',asOf,
    universeCount:2,gatedCount:2,targets:{Y:20},top5:[row],withdrawn:[],checks:{}};
}
export const instruments=(scan,tradableAt=scan.asOf)=>({
  Y:{source:'Robinhood',scan:scan.asOf,tradable:true,tradableAt}
});
export const legacyPlans=()=>({asOf:'2026-11-30T13:00:00Z',rulesVersion:'retired',targets:{OLD:20},top5:[{sym:'OLD',picked:true}],
  themeMap:{X:'industrial'},heldLevels:[{sym:'X',stop:80,tp1:150}]});
