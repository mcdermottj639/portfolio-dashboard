const test=require('node:test');
const assert=require('node:assert/strict');
const {due,label}=require('../ui/card-updated.js');
const {sessionClose}=require('../ui/apex-entry.js');
function result(value,cadence,now){
  const at=Date.parse(now);
  return label(value,cadence,at,due(at,cadence,sessionClose));
}
test('each feed uses its ET run and source precision',()=>{
  const monday='2026-12-14T14:40:00Z';
  assert.deepEqual(result('2026-12-14T13:32:00Z','paper',monday),{text:'Updated 8:32 AM Mon',stale:false});
  assert.equal(result('2026-12-14T13:32:00Z','business',monday).stale,true);
  for(const value of [null,'bad','2026-12-14T08:32','2026-12-14'])
    assert.equal(result(value,'daily',monday).text,'Updated: unknown');
  assert.equal(result('2026-12-11','daily',monday).stale,true);
});
test('no hourly run is due on a holiday or over a weekend after an early close',()=>{
  const close='2026-12-24T18:39:00Z';
  assert.equal(result(close,'hourly','2026-12-27T23:59:00Z').stale,false);
  assert.equal(result(close,'hourly','2026-12-28T14:35:00Z').stale,true);
  assert.equal(result('2026-07-06T13:36:00Z','hourly','2026-07-06T14:30:00Z').text,'Updated 9:36 AM Mon');
});
