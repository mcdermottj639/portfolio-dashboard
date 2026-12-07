import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compare,seal } from './apex-forward.mjs';

function fixture() {
  const sessions=[];
  for (let t=Date.parse('2026-02-23T12:00Z'); sessions.length<30; t+=86400000) {
    const d=new Date(t),date=d.toISOString().slice(0,10);
    if ([0,6].includes(d.getUTCDay()) || date==='2026-04-03') continue;
    const summer=date>='2026-03-09';
    sessions.push({date,open:date+(summer?'T13:30:00.000Z':'T14:30:00.000Z'),
      close:date+(summer?'T20:00:00.000Z':'T21:00:00.000Z')});
  }
  const original={sym:'TEST',orderType:'limit',eligible:true,evidence:'synthetic gates passed',
    limit:100,priorClose:120,stop:90,target:130,maxPx:105,capacity:1};
  const decision={protocol:'apex-forward-1',book:'Apex',rules:'synthetic',source:'synthetic scan',
    frozenAt:'2026-02-23T13:00:00.000Z',priorCloseAt:'2026-02-20T21:00:00.000Z',
    sessions,calendarSource:'synthetic schedule',expirySession:10,rrFloor:1.5,
    costSource:'synthetic costs',roundTrip:.002,annualCarry:0,original,
    alternatives:[{...original,sym:'ALT',priorClose:108,rank:1}]};
  const observations={};
  for (const [i,s] of sessions.entries()) {
    const steady={o:110,h:112,l:109,c:111};
    observations[s.date]={knownAt:s.close,source:'synthetic bars',
      bars:{TEST:i===1?{o:108,h:112,l:104,c:110}:{...steady},ALT:{...steady},SPY:{...steady}}};
    if (i) observations[s.date].preOpen={through:sessions[i-1].close,knownAt:sessions[i-1].close,
      source:'synthetic update',eligible:true,capacity:1,ma20:99,atr14:5,maxPx:109};
  }
  return {asOf:sessions.at(-1).close,cases:[{decision,digest:seal(decision),receipt:'synthetic receipt',observations}]};
}
const example=fixture();
if (process.argv[2]==='--example') {
  console.log(JSON.stringify(example,null,2));
  process.exit(0);
}
const edit=(fn)=>{
  const input=fixture(),x=input.cases[0];
  fn(x.decision,Object.values(x.observations),input);
  x.digest=seal(x.decision);
  return compare(input);
};
const row=fn=>edit(fn).rows[0];
const a=compare(example);
assert.equal(a.mode,'simulation');
assert.equal(a.repriced.n,1);
assert.equal(a.rows[0].original.state,'unfilled');
assert.equal(a.rows[0].original.fiveSessionReview,'review');
assert.equal(a.rows[0].repriced.entered,2);
assert.equal(a.rows[0].repriced.fiveSessionReview,'none');
// Original maximum 105 binds ahead of the RR ceiling of 106.66 and new band 109.
const size=.1/(1-90/105);
assert.ok(Math.abs(a.rows[0].repriced.net-size*(111/105-1-.002))<1e-12);
assert.equal(row((d,b)=>b[1].preOpen.eligible=false).repriced.state,'unfilled');
assert.equal(row((d,b)=>b[1].preOpen.capacity=.2).repriced.investedFraction,.2);
assert.equal(row((d,b)=>b[1].preOpen.maxPx=103).repriced.state,'unfilled');
assert.equal(row((d,b)=>{d.original.maxPx=109;b[1].bars.TEST.l=106.67;}).repriced.state,'unfilled');
assert.equal(row((d,b)=>delete b[1].preOpen).repriced.state,'unknown');
assert.equal(row((d,b)=>delete b[1].bars.TEST).original.net,null);
assert.equal(row((d,b)=>delete b[0].bars.SPY).spy,null);
assert.throws(()=>row((d,b)=>b[1].preOpen.knownAt=d.sessions[1].open));
assert.throws(()=>row((d,b)=>b[1].preOpen.through=d.sessions[1].close));
assert.throws(()=>row((d,b)=>b[2].knownAt=d.sessions[0].close));
assert.throws(()=>row(d=>d.frozenAt=d.sessions[0].open));
assert.throws(()=>row(d=>d.original.sym='IREN'));
assert.throws(()=>row(d=>d.alternatives[0].eligible=false));
assert.throws(()=>row(d=>d.alternatives[0].priorClose=120));
assert.throws(()=>row(d=>d.original.limit=108));
assert.throws(()=>row(d=>d.book='Other'));
const none=edit(d=>d.alternatives=[]);
assert.equal(none.alternativeAll.n,1);
assert.equal(none.alternativeMatched.n,0);
assert.equal(none.rows[0].alternative.net,0);
assert.equal(edit(d=>d.alternatives=null).alternativeAll.n,0);
assert.equal(row(d=>d.alternatives.push({...d.alternatives[0],sym:'AAA'})).alternative.state,'unknown');
const interim=edit((d,b,x)=>{
  x.asOf=d.sessions[4].close;
  b[0].bars.TEST.h=135;
});
assert.equal(interim.repriced.n,0);
assert.equal(interim.rows[0].original.fiveSessionReview,'review');
assert.deepEqual(interim.rows[0].original.targetBeforeEntry,{day:1,order:'before'});
assert.equal(interim.rows[0].repriced.net,null);
assert.equal(interim.rows[0].repriced.state,'entered');
const expired=row((d,b,x)=>{d.expirySession=5;x.asOf=d.sessions[4].close;}).original;
assert.equal(expired.state,'unfilled');
assert.equal(expired.fiveSessionReview,'none');
assert.equal(expired.net,null);
const both=row((d,b)=>Object.assign(b[0].bars.TEST,{l:89,h:135}));
assert.equal(both.original.targetBeforeEntry.order,'ambiguous');
assert.ok(Math.abs(both.original.net+.102)<1e-10);
assert.equal(row((d,b)=>Object.assign(b[0].bars.TEST,{o:80,l:75})).original.net,-.002);
assert.throws(()=>edit((d,b,x)=>x.cases.push({...x.cases[0]})));
const bad=fixture();bad.cases[0].decision.original.limit=99;
assert.throws(()=>compare(bad));
const cli=(v,args=[])=>spawnSync(process.execPath,[fileURLToPath(new URL('./apex-forward.mjs',import.meta.url)),...args],
  {input:JSON.stringify(v),encoding:'utf8'});
assert.deepEqual(JSON.parse(cli(example).stdout),a);
assert.equal(cli(example.cases[0].decision,['--seal']).stdout.trim(),example.cases[0].digest);
assert.equal(cli(bad).status,1);
assert.ok(!cli(bad).stderr.includes('TEST'));
console.log('Apex private forward simulation checks passed.');
