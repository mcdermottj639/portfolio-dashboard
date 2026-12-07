const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classify, sessionClose } = require('../ui/apex-entry.js');

const sample = {limit:90,quote:100,priorClose:100,fresh:true,orderType:'limit',target:110,
  asOf:'2026-12-07T07:13:00-05:00', now:'2026-12-07T17:15Z'};
const read = change => classify({...sample,...change});

test('distances use quote denominators, with an exact 10% threshold and a separately frozen prior gap',()=>{
  assert.equal(read().kind,'deep');
  assert.equal(read().gapPct,10);
  assert.equal(read({limit:90.001}).kind,'waiting');
  assert.equal(read({limit:9,quote:10,priorClose:null}).kind,'deep');
  assert.equal(read({limit:2.97,quote:3.30,priorClose:null}).kind,'deep');
  assert.equal(read({quote:92}).kind,'deep');
  assert.equal(read({quote:92}).priorGapPct,10);
  assert.equal(read({quote:92,priorClose:null,setup:'overextended'}).kind,'waiting');
  assert.equal(read({quote:90}).kind,'near');
  assert.equal(read({quote:80}).gapPct,-12.5);
  assert.equal(read({quote:80}).kind,'near');
  assert.equal(read({quote:110}).targetReached,true);
  assert.equal(read({quote:109.99}).targetReached,false);
});

test('unknown, stale and conditional never imply a currently marketable plain limit',()=>{
  for (const value of [undefined,null,0,-1,NaN,Infinity,true,'100']) {
    const q=read({quote:value});
    assert.equal(q.kind,'unknown');
    assert.equal(q.gapPct,null);
    assert.equal(q.targetReached,null);
    assert.equal(read({limit:value}).kind,'unknown');
    assert.equal(read({priorClose:value}).priorGapPct,null);
    assert.equal(read({target:value}).targetReached,null);
  }
  for(const fresh of [false,undefined,'true',1]){
    const q=read({quote:115,fresh});
    assert.equal(q.kind,'unknown');
    assert.equal(q.gapPct,null);
    assert.equal(q.priorGapPct,10);
    assert.equal(q.targetReached,null);
  }
  for (const orderType of ['stop_limit','stop-limit']) {
    assert.equal(read({orderType,quote:89}).kind,'conditional');
    assert.equal(read({orderType,fresh:false}).gapPct,null);
  }
  assert.equal(read({orderType:undefined}).kind,'unknown');
});

test('review becomes due at close of session five, without cancelling or changing the classification',()=>{
  assert.equal(read().reviewDate,'2026-12-11');
  assert.equal(read({now:'2026-12-11T20:59:59Z'}).reviewDue,false);
  const due=read({now:Date.parse('2026-12-11T21:00:00Z')});
  assert.equal(due.reviewDue,true);
  assert.equal(due.kind,'deep');
  assert.equal(read({now:new Date('2026-12-13T06:00Z')}).reviewDue,true);
  assert.equal(read({asOf:'2026-12-07T21:00Z'}).reviewDate,'2026-12-14');
  assert.equal(read({asOf:'2026-12-06T23:55:00-05:00'}).reviewDate,'2026-12-11');
});

test('NYSE holidays, early closes, year rollover and daylight time apply in New York',()=>{
  const fifth=(asOf,now)=>read({asOf,now});
  assert.equal(fifth('2026-11-20T12:00Z','2026-11-27T17:59Z').reviewDue,false);
  assert.equal(fifth('2026-11-20T12:00Z','2026-11-27T18:00Z').reviewDue,true);
  assert.equal(fifth('2026-11-27T18:00Z').reviewDate,'2026-12-04');
  assert.equal(fifth('2026-12-24T17:59Z').reviewDate,'2026-12-31');
  assert.equal(fifth('2026-12-24T18:00Z').reviewDate,'2027-01-04');
  assert.equal(fifth('2027-03-26T12:00Z').reviewDate,'2027-04-02');
  assert.equal(fifth('2026-03-05T19:00Z','2026-03-11T20:00Z').reviewDue,true);
  assert.equal(fifth('2027-12-27T15:00Z').reviewDate,'2027-12-31');
  assert.equal(fifth('2028-07-03T17:00Z').reviewDate,'2028-07-11');
});

test('unsupported calendars and ambiguous times stay unknown',()=>{
  for (const asOf of ['2026-02-30T12:00Z','2026-12-07T11:00','2026-12-07','',null,NaN]){
    assert.equal(read({asOf}).reviewDate,null);
    assert.equal(read({asOf}).reviewDue,null);
    assert.equal(read({asOf}).calendarUnavailable,false);
  }
  const unknown=read({asOf:'2028-12-29T12:00Z'});
  assert.equal(unknown.calendarUnavailable,true);
  assert.equal(unknown.reviewDate,null);
  assert.equal(unknown.reviewDue,null);
  assert.equal(read({now:null}).reviewDue,null);
});

test('browser calendar matches every covered producer session, including special closes',async()=>{
  const market=await import('../producer/market.mjs');
  for(let d=new Date('2026-01-01T17:00Z');d<new Date('2028-01-01T00:00Z');d.setUTCDate(d.getUTCDate()+1)){
    const day=d.toISOString().slice(0,10);
    const expected=market.isWeekday(d)&&!market.isHoliday(d)?market.closeMinutes(d):null;
    assert.equal(sessionClose(day),expected,day);
  }
});
