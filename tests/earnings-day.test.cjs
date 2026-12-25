// The Apex "no adds" guard for a stock you hold runs through the whole day it reports.
// Day counts are calendar days in New York at any hour. Made-up names and dates.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Apex = require('../ui/apex.js');
const ApexEntry = require('../ui/apex-entry.js');

const page = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
function source(start, end) {
  const from = page.indexOf(start), to = page.indexOf(end, from);
  assert.ok(from > 0 && to > from, start);
  return page.slice(from, to);
}
const code = source('function parseCSV(', '\n') + '\n' + source('async function fetchEarningsCalendar(){', '\nasync function fetchMacro') + '\n' +
  source('function _azDayAge(', '\nfunction azHist(');
const calendar = (now, csv) => {
  class Clock extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return Date.parse(now); } }
  return new Function('Date', 'avCall', 'TTL', 'Apex', 'ApexEntry', code + '; return fetchEarningsCalendar();')(Clock, async () => csv, { EARN: 1 }, Apex, ApexEntry);
};
const csv = 'symbol,name,reportDate,fiscalDateEnding,estimate\nHELD,Held Co,2027-02-10,2026-12-31,1.10\nNEXT,Next Co,2027-02-11,2026-12-31,0.40\nPAST,Past Co,2027-02-09,2026-12-31,0.40\nFAR,Far Co,2027-04-10,2026-12-31,2.00';

test('a report counts as today from midnight to midnight in New York', async () => {
  for (const [clock, held, next] of [
    ['2027-02-10T00:05:00-05:00', 0, 1], ['2027-02-10T06:30:00-05:00', 0, 1], ['2027-02-10T07:05:00-05:00', 0, 1],
    ['2027-02-10T09:35:00-05:00', 0, 1], ['2027-02-10T15:59:00-05:00', 0, 1], ['2027-02-10T23:50:00-05:00', 0, 1],
    ['2027-02-09T20:00:00-05:00', 1, 2], ['2027-02-07T20:00:00-05:00', 3, 4], ['2027-02-06T20:00:00-05:00', 4, 5],
  ]) {
    const map = await calendar(clock, csv);
    assert.deepEqual([map.HELD?.daysAway, map.NEXT?.daysAway], [held, next], clock);
    assert.equal(map.FAR, undefined);
  }
  assert.equal((await calendar('2027-02-10T00:05:00-05:00', csv)).PAST, undefined);
  assert.deepEqual(await calendar('2027-02-10T09:35:00-05:00', 'symbol,name,reportDate\nHELD,Held Co,soon'), {});
});

test('Apex holds adds to a held stock through its whole report day, and lets go the day after', async () => {
  const state = Apex.state({ positions: [{ symbol: 'HELD', qty: 10, px: 100, avg: 95 }], cash: 0, equity: 10000 });
  const guarded = async clock => Apex.rules(state, { earningsMap: await calendar(clock, csv) })
    .some(r => r.kind === 'guard' && /^HELD reports in 0d/.test(r.title));
  for (const at of ['06:30', '09:35', '12:00', '15:55']) assert.equal(await guarded('2027-02-10T' + at + ':00-05:00'), true, at);
  assert.equal(await guarded('2027-02-11T09:35:00-05:00'), false);
});

// Jack, Dec 24 2026: "Trading days, as in the rule". The same count as for new picks.
test('the guard counts 3 open sessions, across a weekend and a market holiday', async () => {
  const state = Apex.state({ positions: [{ symbol: 'HELD', qty: 10, px: 100, avg: 95 }], cash: 0, equity: 10000 });
  const on = async (clock, report) => Apex.rules(state, { earningsMap: await calendar(clock, 'symbol,name,reportDate\nHELD,Held Co,' + report) }).some(r => r.kind === 'guard');
  // A Tuesday report: Thursday is three sessions before it, Wednesday is four.
  for (const [day, want] of [['03', false], ['04', true], ['05', true], ['08', true], ['09', true], ['10', false]])
    assert.equal(await on('2027-02-' + day + 'T10:00:00-05:00', '2027-02-09'), want, 'Feb ' + day);
  // Monday, January 18 is a market holiday, so the count starts a session earlier.
  for (const [day, want] of [['13', false], ['14', true], ['15', true], ['19', true]])
    assert.equal(await on('2027-01-' + day + 'T10:00:00-05:00', '2027-01-20'), want, 'Jan ' + day);
  // A map from before this rule still works, by calendar days.
  assert.ok(Apex.rules(state, { earningsMap: { HELD: { daysAway: 3 } } }).some(r => r.kind === 'guard'));
  assert.ok(!Apex.rules(state, { earningsMap: { HELD: { daysAway: 4 } } }).some(r => r.kind === 'guard'));
});

test('a trim of a stock in profit waits through the same days', async () => {
  const state = Apex.state({ positions: [{ symbol: 'HELD', qty: 10, px: 140, avg: 100 }], cash: 0, equity: 10000 });
  const waits = async clock => Apex.rules(state, { earningsMap: await calendar(clock, 'symbol,name,reportDate\nHELD,Held Co,2027-02-09') }).some(r => r.kind === 'guard' && /trim waits/.test(r.title));
  assert.equal(await waits('2027-02-05T10:00:00-05:00'), true);
  assert.equal(await waits('2027-02-10T10:00:00-05:00'), false);
});
