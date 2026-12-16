// Daily Picks must be a preflight directive on FETCH_ALL (runs skipped it on 2026-11-20 and 11-23).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { PICKS_DIRECTIVE, apexRecoveryDirective } from './preflight-directives.mjs';

test('picks directive names the required steps', () => {
  assert.match(PICKS_DIRECTIVE, /^PREFLIGHT ALSO \(FETCH_ALL\)/);
  for (const s of ['picks-local.mjs --plan', 'picks-build.mjs', 'PUBLISHING COMES FIRST']) assert.ok(PICKS_DIRECTIVE.includes(s), s);
});

test('picks directive never tells a run to hold back publishing', () => {
  // 2026-11-24/25 runs stopped without publishing under a hard "never skip" rule.
  assert.ok(!/never skip/i.test(PICKS_DIRECTIVE));
  assert.ok(PICKS_DIRECTIVE.includes('run run.mjs with what you have'));
});

test('preflight prints the picks directive only on FETCH_ALL', () => {
  const src = readFileSync(new URL('./preflight.mjs', import.meta.url), 'utf8');
  assert.match(src, /if \(mode === 'FETCH_ALL'\) console\.log\(PICKS_DIRECTIVE\);/);
});

import { PICKS_CATCHUP_DIRECTIVE, picksCatchup, picksStatusNote } from './preflight-directives.mjs';

const stale = { picks: { ts: '2026-11-24' } };
test('catch-up: picks built today -> no directive, no note', () => {
  assert.deepEqual(picksCatchup({ mode: 'FETCH_LIGHT', prior: { picks: { ts: '2026-11-25' } }, todayET: '2026-11-25' }), { directive: null, note: null });
});
test('catch-up: stale picks on a market day -> directive on FETCH_LIGHT only', () => {
  const r = picksCatchup({ mode: 'FETCH_LIGHT', prior: stale, todayET: '2026-11-25' });
  assert.equal(r.directive, PICKS_CATCHUP_DIRECTIVE);
  assert.match(r.note, /2026-11-24/);
  assert.equal(picksCatchup({ mode: 'FETCH_ALL', prior: stale, todayET: '2026-11-25' }).directive, null);
  assert.equal(picksCatchup({ mode: 'SKIP', prior: stale, todayET: '2026-11-25' }).directive, null);
});
test('catch-up: weekend / market holiday -> no directive', () => {
  assert.equal(picksCatchup({ mode: 'FETCH_LIGHT', prior: stale, todayET: '2026-11-28', tradingDay: false }).directive, null);
});
test('catch-up: unreadable picks date -> treated as stale, one attempt requested', () => {
  for (const prior of [null, {}, { picks: {} }, { picks: { ts: 'garbage' } }, { picks: { ts: 20261124 } }]) {
    const r = picksCatchup({ mode: 'FETCH_LIGHT', prior, todayET: '2026-11-25' });
    assert.equal(r.directive, PICKS_CATCHUP_DIRECTIVE); assert.match(r.note, /unreadable.*treated as stale/);
  }
  assert.equal(picksCatchup({ mode: 'FETCH_LIGHT', prior: {}, todayET: 'bad' }).directive, null);
  assert.equal(picksCatchup({ mode: 'FETCH_LIGHT', prior: {}, todayET: '2026-11-28', tradingDay: false }).directive, null);
});
test('status note: current / stale / unreadable, date only', () => {
  assert.equal(picksStatusNote({ ts: '2026-11-25', picks: [{ ticker: 'SECRET' }] }, '2026-11-25'), 'picks current');
  assert.equal(picksStatusNote({ ts: '2026-11-02' }, '2026-11-25'), 'picks stale since 2026-11-02');
  for (const p of [null, {}, { ts: 'x' }]) assert.equal(picksStatusNote(p, '2026-11-25'), 'picks date unreadable');
  for (const n of ['picks current', 'picks stale since 2026-11-02', 'picks date unreadable']) assert.match(n, /^[\w ./-]{1,40}$/);
});
test('catch-up: one attempt, publishing first, nothing from the snapshot is printed', () => {
  assert.ok(PICKS_CATCHUP_DIRECTIVE.includes('ONE attempt only'));
  assert.ok(PICKS_CATCHUP_DIRECTIVE.includes('PUBLISHING COMES FIRST'));
  const r = picksCatchup({ mode: 'FETCH_LIGHT', prior: { picks: { ts: '2026-11-24', picks: [{ ticker: 'SECRET' }] } }, todayET: '2026-11-25' });
  assert.ok(!JSON.stringify(r).includes('SECRET'));
  const src = readFileSync(new URL('./preflight.mjs', import.meta.url), 'utf8');
  assert.match(src, /if \(mode === 'FETCH_LIGHT'\) \{ if \(catchup\.note\)/);
  assert.match(src, /picksCatchup\(\{ mode: 'FETCH_LIGHT'/);
});

test('catch-up directive says it replaces the prompt\'s FETCH_LIGHT "skip the picks rebuild" line', () => {
  for (const t of ['REPLACES the prompt line', 'required work', 'Do not skip it', 'run.mjs always runs']) assert.ok(PICKS_CATCHUP_DIRECTIVE.includes(t), t);
});

const mondayMorning = '2026-12-07T08:35:00-05:00';
const publicScan = { asOf: '2026-12-07T07:13:00-05:00', rulesVersion: 'v2.8', targets: {}, top5: [] };
const previous = { ...publicScan, asOf: '2026-11-30T08:20:00-05:00' };
const recover = (when, data, mode = 'FETCH_LIGHT') =>
  apexRecoveryDirective(mode, new Date(when), () => data);

test('Apex seeks this Monday before the dashboard rollover, then respects valid empty research', () => {
  for (const mode of ['FETCH_ALL', 'FETCH_LIGHT']) {
    assert.ok(recover(mondayMorning, previous, mode));
    // UTC Monday but still Sunday in New York.
    assert.ok(recover(mondayMorning, { ...publicScan, asOf: '2026-12-07T03:00:00Z' }, mode));
    assert.equal(recover(mondayMorning, publicScan, mode), null);
    assert.equal(recover('2026-12-11T16:35:00-05:00', publicScan, mode), null);
    assert.ok(recover('2026-12-08T08:35:00-05:00', previous, mode));
  }
});

test('Apex checks only scheduled trading windows, including summer time and early close', () => {
  for (const when of [
    '2026-12-07T08:15:00-05:00', '2026-12-07T09:14:59-05:00',
    '2026-12-09T12:35:00-05:00', '2026-12-11T16:35:00-05:00',
    '2026-07-06T12:35:00Z', '2026-11-27T13:35:00-05:00',
  ]) assert.ok(recover(when, null), when);

  let reads = 0;
  const read = () => { reads++; return null; };
  for (const when of [
    '2026-12-07T07:35:00-05:00', '2026-12-07T08:14:59-05:00',
    '2026-12-07T09:15:00-05:00', '2026-12-07T13:15:00-05:00',
    '2026-12-07T15:35:00-05:00', '2026-12-07T17:15:00-05:00',
    '2026-12-06T08:35:00-05:00', '2026-12-25T08:35:00-05:00',
    '2026-11-27T16:35:00-05:00',
  ]) assert.equal(apexRecoveryDirective('FETCH_ALL', new Date(when), read), null, when);
  assert.equal(apexRecoveryDirective('SKIP', new Date(mondayMorning), read), null);
  assert.equal(reads, 0);
});

test('Apex missing, malformed and future exports request the same safe optional follow-up', () => {
  const directive = recover(mondayMorning, null);
  for (const part of ['ONLY AFTER a successful normal dashboard publish', 'producer/APEX-DELIVERY.md',
    'once', 'outside producer/raw/', 'Unavailable is a valid outcome', 'os/apex-targets', 'only with actual access', 'No new scan', 'direct snapshot changes',
    'Never print raw records, logs or credentials', 'without retrying or affecting the dashboard run'])
    assert.ok(directive.includes(part), part);
  for (const bad of [{ targets: undefined }, { rulesVersion: null }, { top5: null }, { targets: [] },
    { asOf: 'SECRET' }, { asOf: '2026-99-99T12:30:00Z' }, { asOf: '2026-12-07T09:00:00-05:00' }])
    assert.equal(recover(mondayMorning, { ...publicScan, ...bad, private: 'SECRET' }), directive);
  const unreadable = () => { throw new Error('SECRET'); };
  assert.equal(apexRecoveryDirective('FETCH_ALL', new Date(mondayMorning), unreadable), directive);
  assert.doesNotMatch(directive, /SECRET/);
});

test('preflight CLI keeps first line and exit code, using only the public export for recovery', () => {
  // Isolate the clock and replace the two file reads in a child. No working tree edits or real account.
  const cli = new URL('./preflight.mjs', import.meta.url).href;
  const run = (now, prior, targets) => spawnSync(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import { fileURLToPath } from 'node:url';
    const account = fileURLToPath(new URL('../data.json', ${JSON.stringify(cli)}));
    const research = fileURLToPath(new URL('../data/apex-targets.json', ${JSON.stringify(cli)}));
    globalThis.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [${JSON.stringify(now)}])); }
    };
    const read = fs.readFileSync, exists = fs.existsSync;
    fs.existsSync = p => p === account || exists(p);
    fs.readFileSync = (p, ...args) => {
      if (p === account) return ${JSON.stringify(JSON.stringify(prior))};
      if (p === research) return ${JSON.stringify(targets)};
      return read(p, ...args);
    };
    syncBuiltinESMExports();
    await import(${JSON.stringify(cli)});
  `], { encoding: 'utf8', env: { PF_PASSPHRASE: 'fixture' } });
  const prior = { generatedAt: mondayMorning, refreshInputs: {}, picks: { ts: '2026-12-07' }, apex: publicScan };
  for (const [when, snapshot, file, mode, code, expected] of [
    [mondayMorning, null, '{broken SECRET', 'FETCH_ALL', 0, true],
    [mondayMorning, prior, JSON.stringify(previous), 'FETCH_LIGHT', 11, true],
    [mondayMorning, prior, JSON.stringify(publicScan), 'FETCH_LIGHT', 11, false],
    ['2026-12-07T16:35:00-05:00', { ...prior, generatedAt: '2026-12-07T16:01:00-05:00' }, '{}', 'SKIP', 10, false],
  ]) {
    const r = run(when, snapshot, file);
    assert.equal(r.status, code, r.stderr);
    assert.equal(r.stdout.split('\n')[0], 'PREFLIGHT ' + mode);
    assert.equal(r.stdout.includes('producer/APEX-DELIVERY.md'), expected);
    assert.equal(r.stdout.includes('Apex v2.9 only (data/apex-live-v29.json)'), mode !== 'SKIP');
    assert.equal(r.stdout.includes('Preserve held protection independently.'), mode !== 'SKIP');
    const tradeLines = r.stdout.split('\n').filter(line => line.startsWith('PREFLIGHT ALSO: get_pnl_trade_history'));
    assert.equal(tradeLines.length, mode === 'SKIP' ? 0 : 1);
    if (tradeLines.length) assert.match(tradeLines[0], /span 3month.*main-trades\.json.*agentic-trades\.json.*next_cursor.*-page-002\.json.*incomplete/);
    assert.doesNotMatch(r.stdout + r.stderr, /SECRET/);
  }
});
