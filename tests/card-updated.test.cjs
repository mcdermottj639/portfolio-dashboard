const test=require('node:test');
const assert=require('node:assert/strict');
const {due,label}=require('../ui/card-updated.js');
const {sessionClose}=require('../ui/apex-entry.js');
function result(value,cadence,now){
  const at=Date.parse(now);
  const v=label(value,cadence,at,due(at,cadence,sessionClose));
  return {text:v.text.replaceAll('\u00a0',' '),stale:v.stale};
}
function header(value,now){
  const at=Date.parse(now);
  return label(value,'hourly',at,due(at,'hourly',sessionClose)).short.replaceAll('\u00a0',' ');
}
test('each feed uses its ET run and source precision',()=>{
  const monday='2026-12-14T14:40:00Z';
  assert.deepEqual(result('2026-12-14T13:32:00Z','paper',monday),{text:'Updated 8:32 AM ET Dec 14',stale:false});
  assert.equal(result('2026-12-14T13:32:00Z','business',monday).stale,true);
  for(const value of [null,'bad','2026-12-14T08:32'])
    assert.equal(result(value,'daily',monday).text,'Updated: unknown');
  assert.equal(result('2026-12-11','daily',monday).stale,true);
});
test('a feed that records only the day shows that day, and never a time',()=>{
  const thursday='2026-12-24T19:00:00Z';
  assert.deepEqual(result('2026-12-24','daily',thursday),{text:'Updated Dec 24',stale:false});
  assert.deepEqual(result('2026-12-02','daily',thursday),{text:'Updated Dec 2 · stale',stale:true});
  assert.equal(result('2025-12-24','daily',thursday).text,'Updated Dec 24 2025 · stale');
  for (const cadence of ['daily','weekly','held','fortnight'])
    assert.deepEqual(result('2026-12-25',cadence,thursday),{text:'Updated: unknown',stale:false},'a day still to come is no record');
  // The 14-day cycle is counted in New York days, so an evening never adds one.
  assert.deepEqual(result('2026-12-10','fortnight','2026-12-24T21:00:00-05:00'),{text:'Updated Dec 10',stale:false});
  assert.equal(result('2026-12-10','fortnight','2026-12-25T01:00:00-05:00').stale,true);
});
test('no weekday review is overdue on a market holiday',()=>{
  for (const cadence of ['held','paper']) {
    assert.equal(result('2026-12-24',cadence,'2026-12-25T10:00:00-05:00').stale,false,cadence+' on Christmas Day');
    assert.equal(result('2026-12-24',cadence,'2026-12-28T07:51:00-05:00').stale,false,cadence);
    assert.equal(result('2026-12-24',cadence,'2026-12-28T07:52:00-05:00').stale,true,cadence);
    assert.equal(result('2026-12-23',cadence,'2026-12-25T10:00:00-05:00').stale,true,cadence+' missed on Dec 24');
  }
});
test('weekly cards follow the Wednesday Apex week, and a backup list on Thursday is not stale',()=>{
  const before='2026-12-30T12:51:00Z', after='2026-12-30T12:52:00Z';
  for(const list of ['2026-12-23T12:57:00Z','2026-12-24T12:57:00Z']){
    assert.equal(result(list,'weekly',before).stale,false);
    assert.equal(result(list,'weekly',after).stale,true);
  }
  assert.equal(result('2026-12-22T12:57:00Z','weekly','2026-12-24T12:00:00Z').stale,true);
  assert.equal(result('2026-12-28T13:50:00Z','business','2026-12-30T13:46:00Z').stale,false,'the business check stays a Monday job');
});
test('no hourly run is due on a holiday or over a weekend after an early close',()=>{
  const close='2026-12-24T18:39:00Z';
  assert.equal(result(close,'hourly','2026-12-27T23:59:00Z').stale,false);
  assert.match(result(close,'hourly','2026-12-27T23:59:00Z').text,/Next 8:35 AM ET Dec 28/);
  assert.equal(result(close,'hourly','2026-12-28T14:35:00Z').stale,true);
  assert.equal(result('2026-07-06T13:36:00Z','hourly','2026-07-06T14:30:00Z').text,'Refreshed 9:36 AM ET Jul 6 · Next 10:35 AM ET Jul 6');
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
test('grace covers only the first missed hourly refresh, then clears on receipt',()=>{
  const at=(t,v='08:52')=>result('2026-12-17T'+v+':00-05:00','hourly','2026-12-17T'+t+'-05:00');
  assert.deepEqual(at('09:34:59'),{text:'Refreshed 8:52 AM ET Dec 17 · Next 9:35 AM ET Dec 17',stale:false});
  for (const t of ['09:35:00','09:41:00','09:49:59']) {
    assert.deepEqual(at(t),{text:'9:35 AM due · Refreshed 8:52 AM ET Dec 17 · Next 10:35 AM ET Dec 17',stale:false});
  }
  for(const t of ['09:50:00','10:35:00','10:49:59']) {
    assert.deepEqual(at(t),{text:'Stale · Refreshed 8:52 AM ET Dec 17 · Next '+(t.startsWith('09')?'10':'11')+':35 AM ET Dec 17',stale:true});
  }
  assert.equal(at('09:35:00','09:35').stale,false);
  assert.deepEqual(at('09:41:00','09:41'),{text:'Refreshed 9:41 AM ET Dec 17 · Next 10:35 AM ET Dec 17',stale:false});
  assert.equal(at('09:41:00','08:12').stale,true);
});
test('session boundaries use ET, not the device clock or a fixed offset',()=>{
  const last='2026-12-24T13:36:00-05:00';
  assert.match(result(last,'hourly','2026-12-28T08:34:59-05:00').text,/Next 8:35 AM ET Dec 28/);
  assert.match(result(last,'hourly','2026-12-28T08:35:00-05:00').text,/^8:35 AM due/);
  assert.equal(result(last,'hourly','2026-12-28T09:19:59-05:00').stale,false);
  assert.equal(result(last,'hourly','2026-12-28T09:20:00-05:00').stale,true);
  const fri='2026-03-06T21:42:00Z';
  assert.match(result(fri,'hourly','2026-03-09T12:40:00Z').text,/^8:35 AM due · Refreshed 4:42 PM ET Mar 6 · Next 9:35 AM ET Mar 9/);
  assert.match(result('2026-12-24T17:39Z','hourly','2026-12-24T18:37Z').text,/^1:35 PM due .*Next 8:35 AM ET Dec 28/);
  for (const bad of [null,'bad','2026-12-17','2026-12-17T17:00Z']) {
    const v=result(bad,'hourly','2026-12-17T14:40Z');
    assert.equal(v.stale,false);
    assert.equal(v.text,'Refreshed unknown · Next 10:35 AM ET Dec 17');
  }
  assert.match(result('2029-01-04T14:40Z','hourly','2029-01-04T14:41Z').text,/Next unknown/);
});
test('the first build of the day gets 45 minutes, for hourly and daily feeds alike',()=>{
  // Dec 23 2026 published at 9:08. The evening before must not read as stale until 9:20.
  const eve='2026-12-22T16:41:00-05:00';
  assert.deepEqual(result(eve,'hourly','2026-12-23T07:30:00-05:00'),
    {text:'Refreshed 4:41 PM ET Dec 22 · Next 8:35 AM ET Dec 23',stale:false});
  assert.deepEqual(result(eve,'hourly','2026-12-23T09:08:00-05:00'),
    {text:'8:35 AM due · Refreshed 4:41 PM ET Dec 22 · Next 9:35 AM ET Dec 23',stale:false});
  assert.equal(result(eve,'hourly','2026-12-23T09:20:00-05:00').stale,true);
  // A run missed the afternoon before is overdue already, so no new grace.
  assert.equal(result('2026-12-22T14:41:00-05:00','hourly','2026-12-23T08:40:00-05:00').stale,true);
  for (const [now,stale] of [['00:36',false],['07:30',false],['09:19',false],['09:20',true]])
    assert.deepEqual(result('2026-12-22T09:08:00-05:00','daily','2026-12-23T'+now+':00-05:00'),
      {text:'Updated 9:08 AM ET Dec 22'+(stale?' · stale':''),stale},now);
  assert.equal(result('2026-12-21','daily','2026-12-23T07:30:00-05:00').stale,true);
});
test('a clock inside a card header drops the next run but keeps every warning',()=>{
  const day='2026-12-17T';
  assert.equal(header(day+'08:52:00-05:00',day+'09:34:00-05:00'),'Refreshed 8:52 AM ET Dec 17');
  assert.equal(header(day+'08:52:00-05:00',day+'09:41:00-05:00'),'9:35 AM due · Refreshed 8:52 AM ET Dec 17');
  assert.equal(header(day+'08:52:00-05:00',day+'09:50:00-05:00'),'Stale · Refreshed 8:52 AM ET Dec 17');
  assert.equal(header(null,day+'09:50:00-05:00'),'Refreshed unknown');
});
