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
test('weekly cards follow the Wednesday Apex week, and a backup list on Thursday is not stale',()=>{
  const before='2026-12-30T12:51:00Z', after='2026-12-30T12:52:00Z';
  for(const list of ['2026-12-23T12:57:00Z','2026-12-24T12:57:00Z']){
    assert.equal(result(list,'weekly',before).stale,false);
    assert.equal(result(list,'weekly',after).stale,true);
  }
  assert.equal(result('2026-12-22T12:57:00Z','weekly','2026-12-24T12:00:00Z').stale,true);
  assert.equal(result('2026-12-23T13:50:00Z','business','2026-12-30T13:44:00Z').stale,false);
  assert.equal(result('2026-12-23T13:50:00Z','business','2026-12-30T13:45:00Z').stale,true);
});
test('no hourly run is due on a holiday or over a weekend after an early close',()=>{
  const close='2026-12-24T18:39:00Z';
  assert.equal(result(close,'hourly','2026-12-27T23:59:00Z').stale,false);
  assert.equal(result(close,'hourly','2026-12-28T14:35:00Z').stale,true);
  assert.equal(result('2026-07-06T13:36:00Z','hourly','2026-07-06T14:30:00Z').text,'Updated 9:36 AM Mon');
});
test('holdings use published row review dates and the weekday 7:52 Eastern deadline',()=>{
  const {newestHeldReview}=require('../ui/card-updated.js');
  const rows=[{asOf:'2026-12-11'},{levelsSetAt:'2026-12-15'},{asOf:'2026-12-14'},
    {asOf:'2026-12-13'},{asOf:'2026-12-99'},{asOf:'2026-12-30'}];
  const held=(rows,now)=>result(newestHeldReview(rows,Date.parse(now)),'held',now);
  assert.deepEqual(held(rows,'2026-12-15T12:51Z'),{text:'Updated Dec 14',stale:false});
  assert.deepEqual(held(rows,'2026-12-15T12:52Z'),{text:'Updated Dec 14 · stale',stale:true});
  assert.deepEqual(held([...rows,{asOf:'2026-12-15'}],'2026-12-15T12:52Z'),{text:'Updated Dec 15',stale:false});
  assert.deepEqual(held(rows.slice(0,1),'2026-12-14T12:51Z'),{text:'Updated Dec 11',stale:false});
  for (const empty of [null,[],[{levelsSetAt:'2026-12-15'},{asOf:'2026-02-30'}]])
    assert.deepEqual(held(empty,'2026-12-15T12:52Z'),{text:'Updated: unknown',stale:false});
  const mixed=[{asOf:'2026-07-06T02:00:00Z'},{asOf:'2026-07-06'}];
  assert.equal(held(mixed,'2026-07-06T11:52Z').text,'Updated Jul 6');
  assert.equal(held([...mixed,{asOf:'2026-07-06T11:52:00Z'}],'2026-07-06T12:00Z').text,'Updated Jul 6 · 7:52 AM ET');
});
