const { test } = require('node:test');
const assert = require('node:assert/strict');
const { researchStatus } = require('../ui/apex.js');
const prior = { asOf: '2026-11-30T07:13:00-05:00', targets: { TEST: 20 } };
const at = (now, t = prior) => researchStatus(t, Date.parse(now));

test('weekly publication cutoff follows the list day in New York, independently of account refresh', () => {
  for (const before of ['2026-12-06T20:00Z', '2026-12-07T14:29:59Z']) assert.equal(at(before).ready, true);
  const s = at('2026-12-07T14:30Z');
  assert.equal(s.dueDate, '2026-12-07');
  assert.equal(s.state, 'stale');
  assert.equal(s.ready, false);
  assert.equal(at('2026-12-07T13:30Z', { asOf:'2026-12-07T12:13Z', targets:{} }).state, 'current');
  assert.equal(at('2026-03-09T13:30Z').dueDate, '2026-03-09');
  assert.equal(at('2026-11-02T14:29Z').dueDate, '2026-10-26');
  // From December 23, 2026 the week runs Wednesday through Tuesday, holidays included.
  assert.equal(at('2026-12-23T14:29Z').dueDate, '2026-12-21');
  assert.equal(at('2026-12-23T14:30Z').dueDate, '2026-12-23');
  assert.equal(at('2027-01-04T03:00Z').dueDate, '2026-12-30');
  assert.equal(at('2027-01-18T14:30Z').dueDate, '2027-01-13');
  const live = (now, asOf) => researchStatus({rulesVersion:'v2.9',liveStatus:'current',asOf,targets:{}}, Date.parse(now));
  // A v2.9 list has no morning grace. Wednesday's and Thursday's lists end together.
  for (const asOf of ['2026-12-23T12:57Z','2026-12-24T12:57Z']) {
    assert.equal(live('2026-12-30T04:59Z', asOf).state, 'current');
    assert.equal(live('2026-12-30T05:00Z', asOf).state, 'stale');
  }
  assert.equal(at('2026-12-07T14:30Z',{...prior,asOf:'2026-12-07T04:59Z'}).state,'stale');
});

test('a published empty set differs from failed, ambiguous, malformed and future sources', () => {
  const check = t => at('2026-12-07T15:00Z', t).state;
  assert.equal(check(null), 'missing');
  for (const t of [{}, {...prior,targets:[]}, {...prior,asOf:'2026-12-07'}, {...prior,asOf:'2026-02-30T14:30Z'}])
    assert.equal(check(t),'invalid');
  assert.equal(check({...prior,asOf:'2026-12-07T15:06Z'}),'future');
  assert.equal(check({targets:{},asOf:'2026-12-07T15:04Z'}),'current');
});

test('weekly files bypass the shell cache so an earlier 404 cannot hide recovery', () => {
  const listeners = {};
  const origin = 'https://example.org';
  const self = {location:{origin},registration:{scope:origin+'/portfolio-dashboard/'},addEventListener:(name,fn)=>{listeners[name]=fn;}};
  require('node:vm').runInNewContext(require('node:fs').readFileSync('sw.js','utf8'),{self,URL});
  for(const path of ['data/apex-targets.json?t=1','data/apex-live-v29.json?t=1','producer/research/apex-receipts/2026-12-07.json']){
    listeners.fetch({request:{method:'GET',url:origin+'/portfolio-dashboard/'+path},
      respondWith(){assert.fail('weekly checks must reach the network');}});
  }
});
