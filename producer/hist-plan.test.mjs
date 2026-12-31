// producer/hist-plan.test.mjs — the historicals planner's grouping, caps and batching.
// Pure: no snapshot, no network, no raw files. Run: node producer/hist-plan.test.mjs
import { spyPurchaseRepair, planHistoricals, coversFrom, batches, lastBarDate, HIST_TAIL_DAYS, HIST_TAIL_LOOKBACK,
  HIST_TAIL_BATCH, HIST_FULL_BATCH, HIST_FULL_CAP, HIST_MONTH_CAP, HIST_MONTH_STALE_DAYS } from './hist-plan.mjs';

let pass = 0, fail = 0;
const eq = (label, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log(`  ok  ${label}`); }
  else { fail++; console.log(`  FAIL ${label}\n       got  ${g}\n       want ${w}`); } };
const ok = (label, cond) => eq(label, !!cond, true);

console.log('hist-plan');

const TODAY = '2026-09-09';
const bar = (d, extra) => ({ t: `${d}T00:00:00Z`, c: 100, ...(extra || {}) });
const syms = (rows) => rows.map((r) => r.sym);

// --- lastBarDate: what counts as "the series reaches this date" --------------------------------
eq('reads the newest real bar', lastBarDate([bar('2026-09-01'), bar('2026-09-04')]), '2026-09-04');
eq('accepts the raw Robinhood shape too',
  lastBarDate([{ begins_at: '2026-09-04T13:30:00Z', close_price: '1' }]), '2026-09-04');
eq('is order-independent', lastBarDate([bar('2026-09-04'), bar('2026-09-01')]), '2026-09-04');
// An interpolated bar is a calendar slot with no close — every reader filters it, so a series padded
// with one must NOT read as current, or a padded series masquerades as fresh and never gets refetched.
eq('an interpolated tail does not count as freshness',
  lastBarDate([bar('2026-09-01'), bar('2026-09-08', { interpolated: true })]), '2026-09-01');
eq('a spliced live bar does not count either (it is an intraday print, not a close)',
  lastBarDate([bar('2026-09-01'), bar('2026-09-08', { live: true })]), '2026-09-01');
eq('no series at all is null', lastBarDate(undefined), null);
eq('an empty series is null', lastBarDate([]), null);

// --- the three groups ---------------------------------------------------------------------------
{
  const hist = { day: {
    FRESH: [bar(TODAY)],
    TAIL1: [bar('2026-09-08')],                    // 1 day  → tail
    TAILE: [bar('2026-08-30')],                    // 10 days → tail (boundary, inclusive)
    OLD:   [bar('2026-08-29')],                    // 11 days → full
    ANCIENT: [bar('2026-06-01')],
  } };
  const p = planHistoricals(['FRESH', 'TAIL1', 'TAILE', 'OLD', 'ANCIENT', 'NEVER'], hist, TODAY);
  eq('a series already at today needs nothing', syms(p.fresh), ['FRESH']);
  eq('a series inside the tail window gets a tail fetch', syms(p.tail), ['TAIL1', 'TAILE']);
  eq(`…and the boundary (${HIST_TAIL_DAYS}d) is inclusive`, p.tail.some((r) => r.sym === 'TAILE'), true);
  eq('anything staler, or absent entirely, gets a full YTD fetch', syms(p.full), ['OLD', 'ANCIENT', 'NEVER']);
  eq('ages are reported', p.tail.map((r) => r.age), [1, 10]);
  eq('an unseen symbol reports no age rather than 0', p.full.find((r) => r.sym === 'NEVER').age, null);
}

// A future-dated bar (clock skew, a hand-built fixture) is not evidence of staleness.
eq('a future bar is treated as current, not as a negative age',
  syms(planHistoricals(['X'], { day: { X: [bar('2026-12-01')] } }, TODAY).fresh), ['X']);

// The `daily` alias the picks-build reader also tolerates.
eq('the hist.daily alias is read as well',
  syms(planHistoricals(['X'], { daily: { X: [bar('2026-09-08')] } }, TODAY).tail), ['X']);

// --- the tail window must REACH BACK past the oldest bar a tail is allowed to bridge ------------
// If it did not, a tail would land with a hole in the middle of the series and mergeBars would
// faithfully preserve the hole. This is the pairing that makes the tail group safe at all.
ok('the tail lookback reaches further back than the oldest tail-eligible bar',
  HIST_TAIL_LOOKBACK > HIST_TAIL_DAYS);

// --- caps: the bench seeds over several runs, in priority order ---------------------------------
{
  const universe = Array.from({ length: 100 }, (_, i) => `S${String(i).padStart(3, '0')}`);
  const p = planHistoricals(universe, { day: {} }, TODAY, { fullCap: 30 });
  eq('the YTD cap binds', p.full.length, 30);
  eq('…and the rest is DEFERRED, not dropped', p.fullDeferred.length, 70);
  eq('the cap takes the highest-priority symbols first', syms(p.full).slice(0, 3), ['S000', 'S001', 'S002']);
  eq('deferred picks up exactly where full left off', syms(p.fullDeferred)[0], 'S030');
  eq('every symbol is accounted for exactly once',
    p.fresh.length + p.tail.length + p.full.length + p.fullDeferred.length, universe.length);
  eq('a tail is never capped — it is the cheap group, and capping it is what causes staleness',
    planHistoricals(universe, { day: Object.fromEntries(universe.map((s) => [s, [bar('2026-09-08')]])) }, TODAY).tail.length, 100);
}

// --- monthly: its own staleness threshold and its own cap ---------------------------------------
{
  const universe = ['A', 'B', 'C'];
  const hist = { day: {}, month: { A: [bar('2026-09-01')], B: [bar('2026-07-01')] } };
  const p = planHistoricals(universe, hist, TODAY);
  eq(`a monthly series inside ${HIST_MONTH_STALE_DAYS}d is left alone`, p.month.find((r) => r.sym === 'A'), undefined);
  eq('a stale or absent monthly series is due', syms(p.month), ['B', 'C']);
  const many = Array.from({ length: 40 }, (_, i) => `M${i}`);
  const q = planHistoricals(many, { day: {} }, TODAY, { monthCap: 15 });
  eq('the monthly cap binds', q.month.length, 15);
  eq('…and defers the remainder', q.monthDeferred.length, 25);
  eq('the day and month groups are decided independently',
    q.full.length + q.fullDeferred.length, many.length);
}

// --- no snapshot ⇒ fail OPEN toward fetching -----------------------------------------------------
{
  const p = planHistoricals(['A', 'B', 'C'], {}, TODAY);
  eq('an unreadable snapshot puts everything in the full group', syms(p.full), ['A', 'B', 'C']);
  eq('…and claims nothing is fresh', p.fresh.length + p.tail.length, 0);
}

// --- batching ------------------------------------------------------------------------------------
{
  const rows = Array.from({ length: 17 }, (_, i) => ({ sym: `S${i}` }));
  eq('tails stay within the three-symbol limit', batches(rows, HIST_TAIL_BATCH).map((b) => b.length), [3, 3, 3, 3, 3, 2]);
  eq('full/month keep the ≤3-symbol rule', batches(rows, HIST_FULL_BATCH).map((b) => b.length).every((n) => n <= 3), true);
  eq('batching a plain symbol list works too', batches(['A', 'B', 'C'], 2), [['A', 'B'], ['C']]);
  eq('nothing to fetch is no calls', batches([], 8), []);
  eq('every symbol survives batching', batches(rows, HIST_TAIL_BATCH).flat().length, 17);
}
ok('typed (inline) history requests use at most three symbols', HIST_TAIL_BATCH <= 3 && HIST_FULL_BATCH <= 3);

// --- Dec 23 2026: saved replies. Same plan and symbols, only the batch size differs ---------------
{
  const { planCalls, callText, estBars, SAVED_SYMBOLS, SAVED_CALL_BARS, SAVED_QUOTES } = await import('./hist-plan.mjs');
  const today = '2026-12-23', uni = Array.from({ length: 230 }, (_, i) => `S${i}`);
  const hist = { day: Object.fromEntries(uni.slice(0, 186).map((s) => [s, [bar('2026-12-22')]])) };
  const plan = planHistoricals(uni, hist, today, { fullCap: 30, pinned: { S200: '2026-11-02', S201: '2026-11-02', S202: '2026-12-01' } });
  const repair = [{ st: '2026-11-01', syms: ['SPY'] }];
  const saved = planCalls(plan, { universe: uni, today, repair }), typed = planCalls(plan, { universe: uni, today, repair, inline: true });
  const of = (calls, kind) => calls.filter((c) => c.kind === kind);
  for (const kind of ['hist-day-tail', 'hist-day-pick', 'hist-day-full', 'hist-month', 'quotes-bench']) {
    const a = of(saved, kind), b = of(typed, kind);
    eq(`${kind}: both modes ask for the same symbols`, a.flatMap((c) => c.symbols).sort(), b.flatMap((c) => c.symbols).sort());
    ok(`${kind}: something is planned and files are numbered from 1`, a.length && a.every((c, i) => c.file === `${kind}-${i + 1}.json`));
  }
  // Dec 30 2026: typed tails start on the last bar held and carry up to 40 names, so 186 names are 5 calls, not 62.
  const { HIST_TAIL_INLINE_MAX, HIST_CALL_BARS } = await import('./hist-plan.mjs');
  eq('186 tails take 3 saved calls and 5 typed ones', [of(saved, 'hist-day-tail').length, of(typed, 'hist-day-tail').length], [3, 5]);
  ok('a typed tail starts on the last bar the series holds', of(typed, 'hist-day-tail').every((c) => c.start_time === '2026-12-22T00:00:00Z'));
  ok('a typed tail stays inside the inline size', of(typed, 'hist-day-tail').every((c) =>
    c.symbols.length <= HIST_TAIL_INLINE_MAX && c.symbols.length * estBars(c.start_time, today) <= HIST_CALL_BARS));
  ok('other typed batches stay at three names', typed.filter((c) => c.interval && c.kind !== 'hist-day-tail').every((c) => c.symbols.length <= 3));
  {
    // Series that stopped on different days get their own windows, oldest first, and a week-old one carries fewer names.
    const mixed = { day: { ...Object.fromEntries(uni.slice(0, 50).map((s) => [s, [bar('2026-12-22')]])),
      ...Object.fromEntries(uni.slice(50, 100).map((s) => [s, [bar('2026-12-15')]])) } };
    const calls = of(planCalls(planHistoricals(uni.slice(0, 100), mixed, today, { fullCap: 30 }), { universe: uni.slice(0, 100), today, inline: true }), 'hist-day-tail');
    eq('one window per last-held date, oldest first', [...new Set(calls.map((c) => c.start_time))], ['2026-12-15T00:00:00Z', '2026-12-22T00:00:00Z']);
    eq('every name is asked for once', calls.flatMap((c) => c.symbols).sort(), uni.slice(0, 100).sort());
    ok('the older window carries fewer names a call', calls.filter((c) => c.start_time.startsWith('2026-12-15')).every((c) => c.symbols.length * estBars(c.start_time, today) <= HIST_CALL_BARS));
    // A row with no date keeps the old fixed window, three names a call.
    const plain = of(planCalls({ tail: ['A', 'B', 'C', 'D'], pin: [], full: [], month: [] }, { universe: [], today, inline: true }), 'hist-day-tail');
    eq('undated rows keep three names and the 12-day window', plain.map((c) => [c.symbols.length, c.start_time]), [[3, '2026-12-11T00:00:00Z'], [1, '2026-12-11T00:00:00Z']]);
  }
  ok('saved batches stay inside the measured size', saved.every((c) => c.interval
    ? c.symbols.length <= SAVED_SYMBOLS && c.symbols.length * (c.interval === 'day' ? estBars(c.start_time, today) : 61) <= SAVED_CALL_BARS
    : c.symbols.length <= SAVED_QUOTES));
  const windows = (calls) => [...new Set(calls.flatMap((c) => c.symbols.map((x) => `${c.kind} ${x} ${c.start_time}`)))].sort();
  const notTail = (calls) => calls.filter((c) => c.kind !== 'hist-day-tail');
  eq('every symbol keeps its own start date', windows(notTail(saved)), windows(notTail(typed)));
  ok('a typed tail never starts before the saved window', of(typed, 'hist-day-tail').every((c) => c.start_time >= of(saved, 'hist-day-tail')[0].start_time));
  const args = (row, inline) => JSON.parse(callText(row, inline).split(' ').slice(3).join(' '));
  eq('a saved call asks for a file', args(saved[0])._save_result_to_file, true);
  eq('a typed call does not', args(typed[0], true), { symbols: typed[0].symbols, interval: 'day', start_time: typed[0].start_time });
}

// The commands themselves, on a copy with synthetic positions and no snapshot or key.
{
  const { cpSync, mkdtempSync, mkdirSync, readFileSync, existsSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os'), { join } = await import('node:path'), { fileURLToPath } = await import('node:url');
  const { execFileSync } = await import('node:child_process'), { quoteList } = await import('./quote-list.mjs');
  const top = mkdtempSync(join(tmpdir(), 'hist-plan-')), raw = join(top, 'producer', 'raw');
  try {
    for (const dir of ['producer', 'ui', 'data']) cpSync(fileURLToPath(new URL(`../${dir}`, import.meta.url)), join(top, dir),
      { recursive: true, filter: (f) => !/\/raw(\/|$)|\.test\./.test(f) });
    const env = { ...process.env, PF_PASSPHRASE: '' }, run = (f, ...args) => execFileSync(process.execPath, [join(top, 'producer', f), ...args], { env, encoding: 'utf8' });
    mkdirSync(raw);
    run('hist-plan.mjs');
    ok('no private plan outside an authorized refresh', !existsSync(join(raw, 'hist-plan-private.json')));
    writeFileSync(join(raw, 'refresh-start-private.json'), '{}');
    writeFileSync(join(raw, 'positions.json'), JSON.stringify({ data: { positions: [{ symbol: 'DXCM', quantity: '12345.5' }] } }));
    writeFileSync(join(raw, 'agentic-positions.json'), JSON.stringify({ data: { positions: [{ symbol: 'ZZZA', quantity: '777' }] } }));
    const text = run('hist-plan.mjs'), files = JSON.parse(readFileSync(join(raw, 'hist-plan-private.json'))).files;
    const printed = text.split('\n').filter((l) => /^(hist|quotes)-\S+\.json /.test(l)).map((l) => [l.split(' ')[0], { symbols: JSON.parse(l.split(' ').slice(3).join(' ')).symbols }]);
    eq('the intake checks exactly the calls that were printed', Object.fromEntries(printed), files);
    const small = run('hist-plan.mjs', '--inline'), latest = JSON.parse(readFileSync(join(raw, 'hist-plan-private.json'))).files;
    const listed = small.split('\n').filter((l) => /^(hist|quotes)-\S+\.json /.test(l)).map((l) => [l.split(' ')[0], { symbols: JSON.parse(l.split(' ').slice(3).join(' ')).symbols }]);
    eq('the list is always the plan last printed, also for small batches', Object.fromEntries(listed), latest);
    ok('…and it differs from the large one', JSON.stringify(latest) !== JSON.stringify(files));
    ok('the gap check names planned files that never arrived', run('refresh-check.mjs', '--full').includes('Planned history files not in producer/raw: hist-day-full-1.json'));
    // Every printed call asks for a saved reply, because the runbook says to send it exactly as printed.
    writeFileSync(join(raw, 'scan.json'), JSON.stringify({ data: { result: { results: [{ ticker: 'GS', columns: { Name: 'Goldman Sachs', Last: '833', RSI: '30', 'Market cap': '2.3e+11', '% Change': '0' } }] } } }));
    writeFileSync(join(raw, 'picks-fund-1.json'), JSON.stringify({ data: { results: [{ symbol: 'GS', pe_ratio: '14', pb_ratio: '2', sector: 'Financial Services', high_52_weeks: '900', low_52_weeks: '500' }] } }));
    ok('scan call', JSON.parse(run('picks-scan.mjs').split('\n')[1])._save_result_to_file === true);
    ok('Picks quote call', /get_equity_quotes \{"symbols":\["GS"\],"_save_result_to_file":true\}/.test(run('picks-build.mjs')));
    const list = run('quote-list.mjs');
    const asked = JSON.parse(list.split('\n')[0].replace('quotes.json  get_equity_quotes ', ''));
    ok('the quote call covers both books', ['DXCM', 'ZZZA', 'SPY', 'VTI'].every((x) => asked.symbols.includes(x)) && asked._save_result_to_file === true);
    ok('neither command prints a quantity', !/12345|777/.test(text + list));
    ok('inline quotes carry no save option', !run('quote-list.mjs', '--inline').includes('_save_result_to_file'));
  } finally { rmSync(top, { recursive: true, force: true }); }
  const names = quoteList({ held: ['iren', 'SPY'], apex: ['GWW'], target: ['AVGO'], picks: ['MS'] });
  eq('one entry per name, held names first', [names.slice(0, 5), new Set(names).size], [['IREN', 'SPY', 'GWW', 'AVGO', 'MS'], names.length]);
  ok('markets, leaders and VTI are always quoted', ['QQQ', 'XLRE', 'NVDA', 'XOM', 'VTI'].every((x) => names.includes(x)));
  ok('no weekly file adds nothing', !quoteList({ apex: null }).includes('GWW'));
}

// v204 — open Daily-Picks names (pinned) can never be starved by the YTD cap
{
  const today = '2026-11-09';
  const stale = (d) => [{ begins_at: d + 'T00:00:00Z', close_price: '10' }];
  const hist = { day: {} };
  const uni = [];
  for (let i = 0; i < 40; i++) { uni.push('S' + i); hist.day['S' + i] = stale('2026-09-01'); }   // 40 stale names ahead in priority
  uni.push('BAC'); hist.day.BAC = stale('2026-10-21');                                              // open pick, 19 days stale
  uni.push('CMCSA');                                                                                // open pick, no series at all
  uni.push('NFLX'); hist.day.NFLX = [...stale('2026-10-21'), ...stale('2026-11-03')];                // open pick, tail-able, covers its scan
  uni.push('MS'); hist.day.MS = stale('2026-11-06');                                                 // open pick, fresh tail but BEGINS after its scan
  const p = planHistoricals(uni, hist, today, { pinned: { BAC: '2026-10-20', CMCSA: '2026-10-04', NFLX: '2026-10-20', MS: '2026-10-20' } });
  eq('the YTD cap is still 30 for unpinned names', p.full.length, 30);
  eq('pinned stale names skip the cap', p.pin.map((r) => r.sym), ['BAC', 'CMCSA', 'MS']);
  // Dec 9 2026: a fresh series that begins AFTER the scan still gets the since-the-scan fetch.
  eq('a pick whose series starts after its scan is pinned back to the scan date', p.pin.find((r) => r.sym === 'MS').start, '2026-10-20');
  ok('coversFrom needs a real close within a week of the start', coversFrom(stale('2026-10-22'), '2026-10-20') && !coversFrom(stale('2026-11-06'), '2026-10-20') && !coversFrom([], '2026-10-20'));
  eq('a pinned fetch starts the day after the last bar (no hole in the series)', p.pin.find((r) => r.sym === 'BAC').start, '2026-10-20');
  eq('…and reaches back to the scan date when that is earlier than the last bar + 1', planHistoricals(['X'], { day: { X: stale('2026-10-25') } }, today, { pinned: { X: '2026-10-20' } }).pin[0].start, '2026-10-20');
  eq('no series ⇒ YTD start', p.pin.find((r) => r.sym === 'CMCSA').start, '2026-01-01');
  ok('a tail-able pinned name takes the normal tail path', p.tail.some((r) => r.sym === 'NFLX') && !p.pin.some((r) => r.sym === 'NFLX'));
  eq('no pinned ⇒ no pin group (old behaviour)', planHistoricals(uni, hist, today).pin.length, 0);
}


// ── v252: calls sized by bars; held names seeded from more than one source ─────────────────────
{
  const { estBars, symbolsPerCall, heldHistoryGaps, heldHistoryDirective, HIST_CALL_BARS } = await import('./hist-plan.mjs');
  const { heldFromSnapshot, apexSymbols, analyzeUniverse, ANALYZE_BENCH } = await import('./analyze-universe.mjs');
  const eq2 = (a, b, m) => eq(m, a, b), ok2 = (c, m) => ok(m, c);
  // 2026-11-18: three YTD series came back as 115,017 characters and were refused inline.
  ok2(estBars('2026-01-01', '2026-11-18') >= 222, 'a YTD window on Nov 18 is at least 222 bars');
  eq2(symbolsPerCall('2026-01-01', '2026-11-18'), 1, 'a YTD call on Nov 18 carries ONE symbol');
  eq2(symbolsPerCall('2026-01-01', '2026-12-31'), 1, 'a whole-year call still fits one symbol');
  eq2(symbolsPerCall('2026-01-01', '2026-02-27'), 3, 'early in the year the old three-symbol batch is kept');
  ok2(estBars('2026-01-01', '2026-12-31') <= HIST_CALL_BARS, 'one whole-year series is inside the per-call bar budget');
  eq2(symbolsPerCall('2027-01-01', '2026-11-18'), 3, 'a start after today cannot divide by zero');
  // A holding that is on no static bench (the DXCM case) enters the plan from the snapshot alone.
  const snap = { main: { positions: [{ symbol: 'DXCM', qty: 55 }, { symbol: 'IREN', qty: 420 }, { symbol: 'OLD', qty: 0 }] }, agentic: { positions: [{ symbol: 'spy', qty: 1.2 }] } };
  eq2(heldFromSnapshot(snap), ['DXCM', 'IREN', 'SPY'], 'holdings come from both accounts of the snapshot; a zero lot is not held');
  eq2(heldFromSnapshot(null), [], 'no snapshot yields no holdings, never a throw');
  ok2(!ANALYZE_BENCH.includes('DXCM'), 'DXCM is on no static bench (the premise of the fix)');
  eq2(analyzeUniverse({ positions: heldFromSnapshot(snap) })[0], 'DXCM', 'a snapshot holding leads the fetch order');
  ok2(apexSymbols().every((x) => /^[A-Z][A-Z.\-]{0,6}$/.test(x)), 'Apex research names are plain tickers');
  eq2(apexSymbols('/nonexistent/dir'), [], 'a missing Apex targets file yields an empty list');
  // Gaps: no series, or last real bar past the tail window. A fresh or tail-able series is not a gap.
  const bar = (t) => ({ t: t + 'T00:00:00Z', c: 10 });
  const hist = { day: { IREN: [bar('2026-11-17')], SPY: [bar('2026-11-10')], OLDIE: [bar('2026-10-30')], PAD: [bar('2026-10-01'), { t: '2026-11-17T00:00:00Z', c: 1, interpolated: true }] } };
  const g = heldHistoryGaps(['DXCM', 'IREN', 'SPY', 'OLDIE', 'PAD', 'dxcm'], hist, '2026-11-18');
  eq2(g.map((r) => r.sym), ['DXCM', 'OLDIE', 'PAD'], 'gaps = no series, stale series, and a series fresh only by a placeholder bar');
  eq2(g[0].start, '2026-01-01', 'a gap is seeded year to date');
  eq2(heldHistoryGaps(['A', 'B', 'C'], {}, '2026-11-18', 2).length, 2, 'the gap list is capped');
  const dir = heldHistoryDirective({ main: { positions: [{ symbol: 'DXCM', qty: 40 }] }, hist }, '2026-11-18');
  ok2(/^PREFLIGHT ALSO: /.test(dir) && dir.includes('symbols:["DXCM"]') && dir.includes('hist-day-held-1.json') && dir.includes('2026-01-01T00:00:00Z'), 'the light-run directive names the call and the file');
  ok2(!/\d+\s*sh|\$\d/.test(dir), 'the directive carries no quantity or dollar figure');
  ok2(dir.includes('_save_result_to_file:true'), 'the held-name repair asks for a saved reply');
  eq2(heldHistoryDirective({ main: { positions: [{ symbol: 'IREN', qty: 1 }] }, hist }, '2026-11-18'), '', 'no gap, no directive');
  eq2(heldHistoryDirective(null, '2026-11-18'), '', 'no snapshot, no directive');
  // 2026-11-30: SPY gaps — completed sessions in the last 14 days, Thanksgiving and weekends excluded, today excluded.
  const { spyHistoryGaps, spyHistoryDirective } = await import('./hist-plan.mjs');
  const spyDays = ['2026-11-16','2026-11-17','2026-11-18','2026-11-19','2026-11-20','2026-11-23','2026-11-24','2026-11-25','2026-11-27'];
  const full = { day: { SPY: spyDays.map(bar) } };
  eq2(spyHistoryGaps(full, '2026-11-30'), [], 'a complete series (Thanksgiving closed) has no gap');
  eq2(spyHistoryGaps({ day: { SPY: spyDays.slice(0, 5).map(bar) } }, '2026-11-30'), ['2026-11-23','2026-11-24','2026-11-25','2026-11-27'], 'a series ending Nov 20 is short four sessions');
  eq2(spyHistoryGaps({ day: { SPY: spyDays.filter((d) => d !== '2026-11-23').map(bar) } }, '2026-11-30'), ['2026-11-23'], 'a hole in the middle is a gap');
  eq2(spyHistoryGaps({ day: { SPY: [...spyDays.map(bar), { t: '2026-11-30T00:00:00Z', c: 1, live: true }] } }, '2026-12-01'), ['2026-11-30'], 'a live bar is not a close');
  const sd = spyHistoryDirective({ hist: { day: {} } }, '2026-11-30');
  ok2(sd.includes('symbols:["SPY"]') && sd.includes('2026-11-16T00:00:00Z') && sd.includes('hist-day-spy-1.json'), 'the SPY directive names one call and a hist-day file');
  ok2(sd.includes('_save_result_to_file:true'), 'the SPY repair asks for a saved reply');
  eq2(spyHistoryDirective({ hist: full }, '2026-11-30'), '', 'no SPY gap, no directive');
}

{
  const trade = (date,sym='TEST') => ({date,source:'orders',trades:[{sym,side:'BUY'}]});
  const snap = {main:{decisions:{decisions:[trade('2026-11-06'),trade('2026-11-09'),trade('2026-11-10','IREN')]}},
    hist:{day:{SPY:[bar('2026-11-06',{live:true}),bar('2026-11-09',{interpolated:true}),bar('2026-12-04')]}}};
  const date='2026-12-07';
  eq('one bounded monthly SPY repair for older missing trade closes',spyPurchaseRepair(snap,date),[{st:'2026-11-01',syms:['SPY']}]);
  eq('reuse a planned request with coverage',spyPurchaseRepair(snap,date,[{st:'2026-11-05',syms:['SPY']}]),[]);
  eq('outside the single-symbol fetch window',spyPurchaseRepair(snap,'2028-01-03'),[]);
  eq('missing snapshot',spyPurchaseRepair(null,date),[]);
  snap.hist.day.SPY.push(bar('2026-11-06'),bar('2026-11-09'));
  eq('no repeat after coverage, core ignored',spyPurchaseRepair(snap,date),[]);
}

console.log(`\nhist-plan.test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
