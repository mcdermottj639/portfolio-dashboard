const {test}=require('node:test'),assert=require('node:assert/strict');
const {period,largest}=require('../ui/apex-performance.js');
const pt=(t,equity,cumFlow)=>({t,equity,cumFlow});
const old=pt('2026-08-20',5000,null),a=pt('2026-11-04',100,40),
  b=pt('2026-11-05',210,140),c=pt('2026-11-06',179,130);
test('exclude earlier losses, count launch day, chain adjusted returns, retain net dollars',()=>{
  const p=period([old,a,b,c]);
  assert.equal(p.start,a.t);assert.equal(p.end,c.t);assert.equal(p.partial,false);
  assert.ok(Math.abs(p.ret+1)<1e-10);assert.equal(p.flow,90);assert.equal(p.pnl,-11);
  assert.equal(period([old,b,c]).partial,true);
  assert.equal(period([old,b,c]).start,b.t);
  assert.equal(period([old,b,pt(c.t,210,140)]).ret,0);
});
test('no invented baseline, silent gaps in flows, date repairs or changes of basis',()=>{
  for(const bad of [null,[],[old,a],[old,b],[a,a],[b,a],[a,null,c],[a,{...b,basisShift:true}],
    [a,{...b,t:'2026-11-31'}],[a,{...b,cumFlow:null}],[a,{...b,equity:Infinity}],
    [a,{...b,equity:0}],[a,{...b,cumFlow:400}]])assert.equal(period(bad),null);
});
test('rank intervals by impact, keeping legacy adjustments distinct from transfers',()=>{
  const top=largest({EH:[old,a,b,c],mult:[1,.5,.5,.525],cumFlows:[0,0,100,90]});
  assert.equal(top[0].change,-50);assert.equal(top[0].kind,'Legacy adjustment');
  assert.equal(top[1].flow,-10);assert.equal(top[1].start,b.t);
});
