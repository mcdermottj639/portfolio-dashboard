const {test} = require('node:test');
const assert = require('node:assert/strict');
const {describe, withExpired} = require('../ui/apex-week.js');
const Live = require('../ui/apex-live.js');
const mon = '2026-12-14T07:52:00-05:00', wed = '2026-12-16T09:20:00-05:00';
const now = Date.parse(wed);
const tried = {date:'2026-12-14', asOf:mon};
const paper = {schema:1,paper:true,rulesVersion:'v2.9-paper-1',status:'ok',asOf:wed,lastSuccessAsOf:wed,
  universe:{complete:true}, skipped:[tried], batch:{asOf:wed,indicative:true,picks:[{sym:'RANK'}]}};
const missing = Live.build({},null,now);
const fixtures = import('./apex-live-fixture.mjs');

test('failed weekly scan, expired list and later successful research stay distinct', async () => {
  const {liveFixture} = await fixtures;
  const weekly = Live.build({},liveFixture({sym:'OLD',asOf:'2026-12-07T07:52:00-05:00'}),now);
  const view = describe(weekly,paper,now);
  assert.equal(view.state,'skipped');
  assert.match(view.detail,/Dec 14.*incomplete.*Dec 7.*expired.*Dec 21/);
  assert.doesNotMatch(view.title+view.detail,/OLD|RANK/);
  assert.match(view.research,/Dec 16 research only.*RANK/);
  assert.equal(describe(weekly,{...paper,status:'failed'},now).research.includes('RANK'),false);
  assert.equal(describe(weekly,{...paper,status:'partial'},now).research.includes('RANK'),false);
  assert.equal(describe(weekly,{...paper,skipped:[]},now).state,'stale');
});
test('a current weekly list wins over a conflicting skip, a daily rerank or missing research', async () => {
  const {liveFixture} = await fixtures;
  const live = liveFixture({sym:'WEEK',asOf:mon});
  for (const p of [paper,null,undefined]) {
    const model = describe(Live.build({},live,now),p,now);
    assert.equal(model.title,'Weekly picks · WEEK');
    assert.match(model.detail,/account checks/);
    assert.equal(describe(Live.build({},{...live,withdrawn:['WEEK']},now),p,now).state,'empty');
  }
  assert.equal(describe(Live.build({},{...live,top5:[],targets:{}},now),paper,now).state,'empty');
});
test('a recorded cohort can indicate pending publication but can never supply the list', () => {
  const result = describe(missing,{...paper,cohorts:[{asOf:mon,picks:[{sym:'SIM'}]}]},now);
  assert.equal(result.state,'pending');
  assert.doesNotMatch(result.title+result.detail,/SIM|RANK/);
  assert.equal(describe(undefined,paper,now).state,'loading');
  assert.equal(describe(missing,null,now).state,'missing');
});
test('invalid, future and malformed evidence does not authorize names or explain away an error', async () => {
  const {liveFixture} = await fixtures;
  for (const live of [{},liveFixture({asOf:'2026-12-21T07:52:00-05:00'})])
    assert.equal(describe(Live.build({},live,now),paper,now).state,'invalid');
  for (const p of [{...paper,paper:false},{...paper,skipped:[{...tried,asOf:wed}]},
    {...paper,asOf:'2026-12-19T11:00:00Z'}, {...paper,skipped:[{...tried,asOf:'junk'}]}])
    assert.equal(describe(missing,p,now).state,'missing');
  assert.doesNotMatch(describe(missing,{...paper,batch:{...paper.batch,picks:[{sym:'<bad>'}]}},now).research,/bad/);
});
test('turnover is midnight New York time even when cached or before 9:30', async () => {
  const {liveFixture} = await fixtures;
  const weekly = Live.build({},liveFixture({asOf:mon}),now);
  assert.equal(describe(weekly,paper,Date.parse('2026-12-21T04:59:59Z')).state,'current');
  const rolled = describe(weekly,paper,Date.parse('2026-12-21T05:00:00Z'));
  assert.equal(rolled.state,'stale');
  assert.equal(rolled.date,'Dec 21');
  assert.doesNotMatch(rolled.detail,/incomplete/);
});
test('a fresh weekly list cannot make older daily research current', async () => {
  const {liveFixture} = await fixtures;
  const next = Date.parse('2026-12-21T09:20:00-05:00');
  const live = liveFixture({sym:'WEEK',asOf:'2026-12-21T07:52:00-05:00'});
  const view = describe(Live.build({},live,next),paper,next);
  assert.equal(view.title,'Weekly picks · WEEK');
  assert.match(view.research,/Dec 16.*stale/i);
  assert.doesNotMatch(view.research,/RANK/);
  // The simulation still considers Friday's run fresh on Sunday.
  const fri = '2026-12-18T07:52:00-05:00';
  const friday = {...paper,asOf:fri,lastSuccessAsOf:fri,batch:{...paper.batch,asOf:fri}};
  assert.match(describe(missing,friday,Date.parse('2026-12-20T12:00:00-05:00')).research,/Dec 18.*RANK/);
});
test('Wednesday, its backup days and the next week read plainly', async () => {
  const {liveFixture} = await fixtures;
  const at = stamp => Date.parse(stamp), none = when => Live.build({},null,when);
  const failed = day => ({date:day,asOf:day+'T07:57:00-05:00'});
  const book = (asOf,skipped=[]) => ({...paper,asOf,lastSuccessAsOf:asOf,skipped,batch:{...paper.batch,asOf}});
  const wed = at('2026-12-23T14:00:00-05:00'), thu = at('2026-12-24T09:00:00-05:00'), fri = at('2026-12-25T09:00:00-05:00');
  // A good Wednesday scan that made no list still leaves the backup days open.
  let v = describe(none(wed),book('2026-12-23T07:57:48-05:00'),wed);
  assert.equal(v.date,'Dec 23');
  assert.match(v.detail,/Dec 23 week has no list yet.*next good scan this week/);
  v = describe(none(wed),book('2026-12-23T07:57:00-05:00',[failed('2026-12-23')]),wed);
  assert.equal(v.state,'skipped');
  assert.match(v.detail,/Dec 23 scan was incomplete.*next good scan this week/);
  v = describe(none(fri),book('2026-12-25T07:57:00-05:00',[failed('2026-12-23'),failed('2026-12-24'),failed('2026-12-25')]),fri);
  assert.match(v.detail,/Dec 23, Dec 24 and Dec 25 scans were incomplete.*Next weekly scan Dec 30/);
  const late = at('2026-12-25T20:00:00-05:00');
  assert.match(describe(none(late),book('2026-12-24T07:57:00-05:00'),late).detail,/Dec 23 weekly list is unavailable.*Next weekly scan Dec 30/,'Friday evening promises no backup');
  const live = liveFixture({sym:'WEEK',asOf:'2026-12-24T07:57:00-05:00'});
  for (const when of [thu,at('2026-12-29T23:59:00-05:00')]) {
    v = describe(Live.build({},live,when),book('2026-12-24T07:57:00-05:00',[failed('2026-12-23')]),when);
    assert.equal(v.title,'Weekly picks · WEEK');
    assert.match(v.detail,/^Picked Dec 24\./);
    assert.equal(v.date,'Dec 23');
  }
  const next = at('2026-12-30T00:00:00-05:00');
  v = describe(Live.build({},live,next),null,next);
  assert.equal(v.state,'stale');
  assert.match(v.detail,/Dec 24 list expired.*Dec 30 week has no list yet/);
});
test('an expired list stays readable, marked, and can never become an entry source', async () => {
  const {liveFixture} = await fixtures;
  const at = stamp => Date.parse(stamp), live = liveFixture({sym:'WEEK',asOf:'2026-12-24T07:57:00-05:00'});
  const view = (stamp, l = live, p = null) => describe(withExpired(Live.build({},l,at(stamp)),l),p,at(stamp));
  assert.equal(view('2026-12-29T23:59:00-05:00').old,null,'a current list has no expired copy');
  const night = '2026-12-30T00:01:00-05:00', built = withExpired(Live.build({},live,at(night)),live);
  assert.deepEqual([built.liveStatus,built.targets,built.top5],['stale',{},[]],'entries stay closed');
  const v = view(night);
  assert.equal(v.state,'stale');
  assert.equal(v.old.title,'Expired · new picks after 7:52 AM ET');
  assert.equal(v.old.picked,'Dec 24');
  assert.deepEqual(v.old.rows,[{sym:'WEEK',entry:490,stop:465,tp1:560}]);
  // The page was left open across midnight, so the list was still current when it was built.
  assert.deepEqual(describe(Live.build({},live,at('2026-12-29T20:00:00-05:00')),null,at(night)).old,v.old);
  assert.equal(view('2026-12-30T07:55:00-05:00').old.title,'Expired · waiting for today’s new picks');
  const missed = {...paper,asOf:'2026-12-30T08:00:00-05:00',skipped:[{date:'2026-12-30',asOf:'2026-12-30T07:57:00-05:00'}]};
  assert.equal(view('2026-12-30T09:00:00-05:00',live,missed).old.title,'Expired · new picks after Dec 31, 7:52 AM ET');
  assert.equal(view(night,{...live,withdrawn:['WEEK']}).old,null,'a withdrawn name is never shown again');
  assert.equal(view('2027-01-06T00:01:00-05:00').old,null,'only last week’s list, never an older one');
  assert.equal(view(night,liveFixture({sym:'NEW',asOf:night})).old,null,'the new list replaces it');
  assert.equal(view(night,{...live,top5:'junk'}).old,null,'an invalid file shows nothing');
});
