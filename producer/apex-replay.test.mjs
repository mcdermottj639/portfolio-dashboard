// Synthetic Monday and daily observations only. No broker, network or file writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from './apex-paper.mjs';
import { replay } from './apex-replay.mjs';

const monday = '2026-12-07T07:55:00-05:00';
const days = ['2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-14','2026-12-15'];
const plan = JSON.parse(readFileSync(new URL('./apex-paper-scan.json', import.meta.url)));
function scan() {
  const columns = { Name:'AAA Co', Last:100, lastClose:100, sma20:102, sma50:96, sma70:94, sma100:90,
    sma200:80, c63:90, c126:75, h20:108, l20:97, h63:125, l63:86, h126:125, RSI:45,
    'Average true range':4, revG:0.3, 'P/E':20, 'Earnings date':20270210, sector:'Energy',
    'Market cap':9e9, 'Average volume':2e6, Volume:1e6 };
  const batches = plan.batches.map(({label}, i) => ({ label, payload:{data:{result:{
    total_items:1, results:[i ? {ticker:'TEST'+i,columns:{...columns,revG:-1}} : {ticker:'AAA',columns}]
  }}} }));
  return build({ batches, bench:{last:700,c63:700,c126:700}, today:monday.slice(0,10), asOf:monday,
    themeMap:{AAA:'energy'}, cohort:true, vols:{AAA:20} });
}
function sample(open = 100) {
  const original = scan(), paper = structuredClone(original);
  paper.asOf = '2026-12-15T16:01:00-05:00';
  const pick = paper.cohorts[0].picks[0];
  Object.assign(pick, { entryPx:open, entryDate:days[0], status:'entered' });
  const paths = { [monday]:{
    AAA:days.map(d => [d,open,open,110]),
    SPY:days.map((d,i) => [d,100,100,100+i])
  } };
  return { original, paper, paths };
}

test('next open, frozen sizing, stop gap and fixed SPY endpoint even after all names exit', () => {
  const args = sample();
  args.paths[monday].AAA[1] = [days[1],90,89,108];
  const before = structuredClone(args);
  const out = replay(args);
  assert.deepEqual(args,before);
  assert.equal(out.state,'complete');
  assert.equal(out.entryDate,days[0]);
  assert.equal(out.endDate,days[5]);
  assert.deepEqual(out.totals,{ holdNetPct:1.96, paperStopNetPct:-2.04, openWithinLimitNetPct:-2.04,
    firstTouchEstimateNetPct:-2.04, spyPct:5, aboveLimit:0, untouched:0, stops:1, gapStops:1 });
  assert.equal(out.names[0].paper.exitPx,90);
  assert.equal(out.names[0].paper.exitDate,days[1]);
  assert.equal(out.names[0].paper.netPct,-10.2);
});

test('above-limit openings stay cash unless the touch model sees the limit by D+5', () => {
  const args = sample(105), rows = args.paths[monday].AAA;
  let out = replay(args);
  assert.equal(out.totals.aboveLimit,1);
  assert.equal(out.totals.untouched,1);
  assert.equal(out.totals.firstTouchEstimateNetPct,0);
  const limit = out.names[0].limit;
  rows[5][2] = limit;
  out = replay(args);
  assert.equal(out.totals.openWithinLimitNetPct,0);
  assert.equal(out.names[0].firstTouchEstimate.entryDate,days[5]);
  assert.equal(out.names[0].firstTouchEstimate.entryPx,limit);
  assert.equal(out.names[0].firstTouchEstimate.exitDate,days[5]);
  rows[4] = [days[4],99,99,108];
  out = replay(args);
  assert.equal(out.names[0].firstTouchEstimate.entryPx,99);
  assert.equal(out.totals.firstTouchEstimateNetPct,2.18);
});

test('stop at entry-day low is observed, ambiguous delayed intraday touch is withheld', () => {
  const args = sample(), stop = args.paper.cohorts[0].picks[0].stop;
  args.paths[monday].AAA[0][2] = stop;
  const { paper } = replay(args).names[0];
  assert.equal(paper.exitPx,stop);
  assert.equal(paper.gap,false);
  assert.equal(paper.stopped,true);
  const delayed = sample(105);
  delayed.paths[monday].AAA[2][2] = stop;
  const out = replay(delayed);
  assert.equal(out.reason,'ambiguous_touch_or_stop');
  assert.equal(out.totals,null);
});

test('pending, missing or unresolved evidence never counts as a zero return', () => {
  const args = sample();
  assert.equal(replay({ ...args, horizon:30 }).state,'pending');
  assert.throws(() => replay({ ...args, horizon:7 }), /horizon/);
  const unavailable = replay({ ...args, paper:args.original, paths:{} });
  assert.equal(unavailable.state,'pending');
  assert.equal(unavailable.totals,null);
  args.paper.cohorts[0].picks[0].entryDate = days[1];
  assert.equal(replay(args).reason,'invalid_recorded_entry');
  args.paper.cohorts[0].picks[0].entryDate = days[0];
  args.paths[monday].SPY.splice(4,1);
  const out = replay(args);
  assert.equal(out.state,'incomplete');
  assert.equal(out.totals,null);
  assert.deepEqual(out.missing,[{sym:'SPY',dates:[days[4]]}]);
});

test('a later scan, duplicate week, skipped Monday or changed selection cannot supply limits', () => {
  const args = sample();
  assert.throws(() => replay({ ...args, original:args.paper }));
  args.paper.cohorts.push({ ...args.paper.cohorts[0], asOf:'2026-12-07T09:20:00-05:00' });
  assert.throws(() => replay(args), /unique/);
  args.paper.cohorts.pop();
  args.paper.skipped = [{ date:monday.slice(0,10) }];
  assert.throws(() => replay(args), /skipped/);
  args.paper.skipped = [];
  args.paper.cohorts[0].picks[0].w = 15;
  assert.throws(() => replay(args), /unchanged/);
});

test('a documented failed Monday cannot borrow the older batch it carries', () => {
  const { original, paper } = sample();
  const failed = '2026-12-14T07:55:00-05:00';
  original.status = 'failed';
  original.asOf = failed;
  original.skipped = paper.skipped = [{ date:'2026-12-14', asOf:failed }];
  const out = replay({ original, paper });
  assert.equal(out.state,'excluded');
  assert.equal(out.reason,'skipped_monday');
  assert.equal(out.totals,null);
});

test('only immutable, attributable, closed, entry-aligned observations are used', () => {
  const args = sample();
  const initial = replay(args);
  args.paper.paths = structuredClone(args.paths);
  assert.deepEqual(replay(args),initial);
  args.paths[monday].AAA[1][3]++;
  assert.throws(() => replay(args), /FROZEN_PRICE_CONFLICT/);
  args.paper.paths = {};
  args.paths[monday].AAA[0][1]++;
  assert.throws(() => replay(args), /observed open/);
  args.paths[monday].NOPE = [];
  assert.throws(() => replay(args), /Unknown supplemental/);
  delete args.paths[monday].NOPE;
  args.paper.asOf = '2026-12-15T15:59:59-05:00';
  assert.throws(() => replay(args), /UNFINISHED_SESSION/);
});

test('stored marks are verified without changing eval-1', () => {
  const args = sample();
  const mark = {asOf:monday,sym:'AAA',horizon:5,ret:10,spyRet:5,alpha:5};
  args.paper.marks = [mark];
  assert.equal(replay(args).names[0].frozenMarkVerified,true);
  args.paper.marks.push(mark);
  assert.throws(() => replay(args), /frozen return/);
  args.paper.marks.pop();
  mark.alpha = 1000;
  assert.throws(() => replay(args), /frozen return/);
  mark.alpha = 5;
  mark.ret = 7;
  assert.throws(() => replay(args), /frozen return/);
  assert.equal(args.paper.evaluation.version,'eval-1');
});

test('a first complete Monday run may retain a matching earlier failed attempt', () => {
  const args = sample();
  const skipped = [{ date:'2026-12-07', asOf:'2026-12-07T07:52:00-05:00', reason:'run failed' }];
  args.paper.skipped = structuredClone(skipped);
  args.original.skipped = skipped;
  assert.equal(replay(args).state,'complete');
  args.paper.skipped[0].reason = 'different';
  assert.throws(() => replay(args), /skipped/);
  for (const asOf of [monday, '2026-12-07T08:52:00-05:00', '2026-12-06T07:52:00-05:00']) {
    args.original.skipped[0].asOf = asOf;
    args.paper.skipped = structuredClone(args.original.skipped);
    assert.throws(() => replay(args), /skipped/);
  }
});
