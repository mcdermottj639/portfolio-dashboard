/* Daily-Picks track record — grading, frozen outcomes, and the fetch universe that keeps it honest.
   ────────────────────────────────────────────────────────────────────────────────────────────────
   WHY THIS EXISTS (2026-09-09). The consumer graded every archived pick client-side by walking
   `data.hist.day[sym]`, and that series goes STALE PER SYMBOL: the producer only bar-fetches the
   names in its CURRENT rotation, so a pick's series freezes within days of the scan that named it.
   Measured on the live 2026-09-08 snapshot: 44 episodes, of which **12 were graded over ZERO bars**
   and most over fewer than ten — so a target hit weeks later could never be recorded while an early
   dip through the stop could. The card read **0% hit rate · 0W·2L · 42 open · +2.1% avg return**.
   That 0% is not a statement about the picks; it is a statement about the price history.

   THREE RULES CARRY THE FIX, each one a lesson this repo has already paid for elsewhere:

   (a) **A series that does not reach the measurement date is UNMEASURED, never OPEN.** "Open" claims
       we watched the name and it touched neither level. That claim is false when the series stopped
       three days after the scan. Same abstention as `agentic-ledger`'s `markFromBars`, which refuses
       to price a horizon off a series that merely stops — and for the same reason: a stale series
       stops at whatever price it stopped at, which is not evidence of anything.

   (b) **A resolved outcome is stamped ONCE and never recomputed** (the v129 frozen-marks rule). This
       is what decouples the record from the data: once an episode is graded TP2 or STOPPED, it stays
       that way even after its bars go stale, so the producer only needs fresh prices for episodes
       still running. That makes `gradingUniverse` self-draining instead of growing without bound.

   (c) **A resolved trade's return is measured to its EXIT, not to today.** The shipped card marked
       every episode to the latest price, so ORCL rendered "⛔ STOPPED · +18.3%" — stopped out, then
       rallied without us. Averaging that into "Avg return" measures a position nobody held. Resolved
       episodes return at their exit; running ones mark to the last close we actually have.

   Pure + unit-tested (`pickgrade.test.mjs`). No I/O, no network. Bar shape is coalesced per the
   documented Railway-vs-Claude contract (`b.begins_at||b.t`, `b.close_price ?? b.c`). */

export const EPISODE_GAP_DAYS = 14;   // re-picks of a name inside ~2 weeks are ONE thesis (mirrors picks.mjs's cooldown)
export const GRADE_HORIZON_DAYS = 60; // a swing pick's life ("4-8 weeks"); past this an unresolved episode EXPIRES
export const BAR_REACH_DAYS = 5;      // the series must reach within this many days of the measure-through date
export const UNIVERSE_CAP = 30;       // most symbols to ask the producer to refresh in one run
export const START_GAP_DAYS = 4;      // the first close after a scan must land within this many days of its first session
export const PENDING_SESSIONS = 1;    // up to this many completed sessions since the scan with no close yet = PENDING, not missing

const DAY = 864e5;
const dnum = (iso) => { const t = Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z'); return Number.isFinite(t) ? t / DAY : null; };
const iso = (n) => new Date(Math.round(n) * DAY).toISOString().slice(0, 10);
const barT = (b) => String((b && (b.begins_at || b.t)) || '').slice(0, 10);
const isWeekday = (n) => { const w = new Date(Math.round(n) * DAY).getUTCDay(); return w !== 0 && w !== 6; };
/* Weekdays in [from, to): completed sessions between a scan date and the measure date (holidays count — a
   conservative over-count that only makes PENDING end a day early). */
export function sessionsBetween(fromISO, toISO) {
  const f = dnum(fromISO), a = dnum(toISO); if (f == null || a == null) return 0;
  let k = 0; for (let d = f; d < a; d++) if (isWeekday(d)) k++; return k;
}
const firstSession = (f) => { let d = f; while (!isWeekday(d)) d++; return d; };
const barC = (b) => { const c = +(b && (b.close_price ?? b.c)); return Number.isFinite(c) && c > 0 ? c : null; };

/* Usable closing bars, ascending, deduped by date (latest wins). Drops interpolated placeholders and
   the consumer's spliced `live:true` bar — this is a CLOSING basis, and an intraday print must not
   trip a stop nothing closed through. */
export function closeSeries(bars) {
  const by = new Map();
  for (const b of Array.isArray(bars) ? bars : []) {
    if (!b || b.interpolated || b.live) continue;
    const t = barT(b), c = barC(b);
    if (!t || c == null) continue;
    by.set(t, c);
  }
  return [...by.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([t, c]) => ({ t, c }));
}

/* Collapse `data.picks.history` into EPISODES: one continuous thesis per ticker, a new episode only
   after a gap > EPISODE_GAP_DAYS. Graded from the EARLIEST entry of the episode. Most-recent first. */
export function pickEpisodes(history) {
  const scans = (Array.isArray(history) ? history : []).filter((h) => h && h.ts && Array.isArray(h.picks) && h.picks.length);
  const bySym = new Map();
  for (const h of scans) {
    for (const pk of h.picks) {
      if (!pk || !pk.ticker) continue;
      if (!bySym.has(pk.ticker)) bySym.set(pk.ticker, []);
      bySym.get(pk.ticker).push({ pk, ts: String(h.ts).slice(0, 10) });
    }
  }
  const eps = [];
  for (const [sym, arr] of bySym) {
    arr.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
    let cur = null;
    for (const x of arr) {
      const gap = cur ? (dnum(x.ts) - dnum(cur.lastTs)) : Infinity;
      if (cur && gap <= EPISODE_GAP_DAYS) { cur.lastTs = x.ts; cur.count++; }
      else { if (cur) eps.push(cur); cur = { sym, key: sym + '|' + x.ts, firstTs: x.ts, lastTs: x.ts, count: 1, pk: x.pk }; }
    }
    if (cur) eps.push(cur);
  }
  return eps.sort((a, b) => (a.lastTs < b.lastTs ? 1 : a.lastTs > b.lastTs ? -1 : 0));
}

/* Grade ONE episode on a closing basis from its first scan date.
   status: TP2 | TP1 | STOPPED (resolved) · OPEN (running, and we can prove it) · EXPIRED (ran the
   full horizon without touching a level) · UNMEASURED (the price history does not reach — rule (a)). */
export function gradeEpisode(pk, bars, { from, asOf, horizonDays = GRADE_HORIZON_DAYS } = {}) {
  const entry = Number.isFinite(+(pk && (pk.entryRef ?? pk.basePrice))) ? +(pk.entryRef ?? pk.basePrice) : null;
  const tp1 = Number.isFinite(+(pk && pk.tp1)) ? +pk.tp1 : null;
  const tp2 = Number.isFinite(+(pk && pk.tp2)) ? +pk.tp2 : null;
  const sl = Number.isFinite(+(pk && pk.sl)) ? +pk.sl : null;
  const f = dnum(from), a = dnum(asOf);
  const all = closeSeries(bars);
  const lastBar = all.length ? all[all.length - 1].t : null;
  // Measure only to the end of the pick's life: min(today, scan + horizon).
  const throughN = (f != null && a != null) ? Math.min(a, f + horizonDays) : a;
  const through = throughN != null ? iso(throughN) : null;
  const expired = (f != null && a != null) && a > f + horizonDays;

  const win = all.filter((b) => (f == null || dnum(b.t) >= f) && (through == null || b.t <= through));
  /* Dec 9 2026 (Jack: "Distinguish missing, stale and pending prices"). Every UNMEASURED result now says
     WHY: `pending` = no session has closed since the scan yet (nothing is wrong); `missing` = sessions
     closed but we hold no close for the first of them (the series starts after the scan, or is empty);
     `stale` = the series began on time but stops short of the measure date. A series that STARTS days
     after the scan cannot rule out a stop hit in the gap, so it is not graded either — before this it
     could be graded OPEN or even resolved off a window with its first sessions missing. */
  const unmeasured = (reason) => ({
    status: 'UNMEASURED', reason, resolved: false, entry, exitPx: null,
    ret: null, retAsOf: null, retBasis: null, measuredThrough: win.length ? win[win.length - 1].t : null, lastBar,
  });
  if (f != null && a != null) {
    if (!win.length) return unmeasured(sessionsBetween(from, asOf) <= PENDING_SESSIONS ? 'pending' : 'missing');
    if (dnum(win[0].t) > firstSession(f) + START_GAP_DAYS) return unmeasured('missing');
  }
  let status = null, statusDate = null, exitPx = null, banked = false;
  for (const b of win) {
    if (sl != null && b.c <= sl) { status = banked ? 'TP1' : 'STOPPED'; statusDate = b.t; exitPx = banked ? tp1 : sl; break; }
    if (tp2 != null && b.c >= tp2) { status = 'TP2'; statusDate = b.t; exitPx = tp2; break; }
    if (tp1 != null && b.c >= tp1 && !banked) { banked = true; status = 'TP1'; statusDate = b.t; exitPx = tp1; }
  }
  if (status) {
    return {
      status, statusDate, resolved: true, entry, exitPx,
      ret: entry && exitPx ? (exitPx - entry) / entry * 100 : null,
      retAsOf: statusDate, retBasis: 'exit', measuredThrough: statusDate, lastBar,
    };
  }
  // Not resolved. Did we actually WATCH it to `through`, or did the series just stop? (rule (a))
  const reached = lastBar != null && throughN != null && dnum(lastBar) >= throughN - BAR_REACH_DAYS;
  if (!win.length) return unmeasured('missing');
  if (!reached) return unmeasured('stale');
  const last = win[win.length - 1];
  return {
    status: expired ? 'EXPIRED' : 'OPEN', resolved: false, entry, exitPx: null,
    ret: entry ? (last.c - entry) / entry * 100 : null,
    retAsOf: last.t, retBasis: 'mark', measuredThrough: last.t, lastBar,
  };
}

/* Grade every episode, FREEZING resolved outcomes carried from the prior snapshot (rule (b)) so the
   record survives its own price history going stale. `prior` = a previous gradeAll() result (or its
   `episodes` array). A resolved record is copied verbatim and never re-derived. */
export function gradeAll(history, barsBySym = {}, { asOf, prior, horizonDays = GRADE_HORIZON_DAYS } = {}) {
  const priorEps = Array.isArray(prior) ? prior : (prior && Array.isArray(prior.episodes) ? prior.episodes : []);
  const frozen = new Map(), bySym = new Map();
  for (const e of priorEps) {
    if (!e || !e.resolved) continue;
    if (e.key) frozen.set(e.key, e);
    if (e.sym) { if (!bySym.has(e.sym)) bySym.set(e.sym, []); bySym.get(e.sym).push(e); }
  }
  /* The key is `sym|firstTs`, and `picks.history` is capped at 40 scans — so when an episode's own
     EARLIEST scan ages out of that window, its first date shifts forward and the key changes. Without
     this fallback the frozen outcome would not be found and a recorded WIN would silently revert to
     "can't be graded", which is the exact class of bug this module exists to stop. A prior resolved
     record is therefore also matched when it plainly describes the SAME continuous episode: same
     symbol, it started no later than this one, and it ran up to within the gap window of it — the
     same contiguity test that defines an episode in the first place, so a genuinely separate later
     episode (which by definition sits more than a gap away) can never inherit an older outcome. The
     ORIGINAL key and start date are then kept, or the identity would shift again on the next run. */
  const carried = (ep) => {
    const cands = (bySym.get(ep.sym) || []).filter((e) => {
      const ef = dnum(e.firstTs), el = dnum(e.lastTs != null ? e.lastTs : e.firstTs), pf = dnum(ep.firstTs);
      return ef != null && pf != null && ef <= pf && (pf - (el ?? ef)) <= EPISODE_GAP_DAYS;
    });
    return cands.sort((a, b) => (a.firstTs < b.firstTs ? 1 : -1))[0] || null;
  };

  const episodes = pickEpisodes(history).map((ep) => {
    const keep = frozen.get(ep.key) || carried(ep);
    if (keep) return { ...keep, count: ep.count, lastTs: (keep.lastTs && keep.lastTs > ep.lastTs) ? keep.lastTs : ep.lastTs, frozen: true };
    const g = gradeEpisode(ep.pk, barsBySym[ep.sym] || [], { from: ep.firstTs, asOf, horizonDays });
    return {
      key: ep.key, sym: ep.sym, firstTs: ep.firstTs, lastTs: ep.lastTs, count: ep.count,
      signal: ep.pk && ep.pk.signal, tp1: ep.pk && ep.pk.tp1, tp2: ep.pk && ep.pk.tp2, sl: ep.pk && ep.pk.sl,
      ...g,
    };
  });
  return { asOf, horizonDays, episodes, stats: gradeStats(episodes) };
}

/* Roll up. hitRate counts RESOLVED episodes only; avgRet averages every episode we could MEASURE
   (resolved at its exit, running at its last real close) and silently excludes the unmeasured ones —
   never averaging a number we just said we cannot compute. */
export function gradeStats(episodes) {
  let wins = 0, losses = 0, open = 0, expired = 0, unmeasured = 0, pending = 0, stale = 0, missing = 0, retSum = 0, retN = 0;
  for (const e of Array.isArray(episodes) ? episodes : []) {
    const s = e && e.status;
    if (s === 'TP1' || s === 'TP2') wins++;
    else if (s === 'STOPPED') losses++;
    else if (s === 'EXPIRED') expired++;
    else if (s === 'UNMEASURED') { unmeasured++; if (e.reason === 'pending') pending++; else if (e.reason === 'stale') stale++; else missing++; }
    else open++;
    if (e && Number.isFinite(e.ret)) { retSum += e.ret; retN++; }
  }
  const resolved = wins + losses;
  const n = Array.isArray(episodes) ? episodes.length : 0;
  // Coverage: how many picks have enough prices to grade. `graded` = resolved + open + expired.
  const graded = n - unmeasured;
  return {
    n, wins, losses, open, expired, unmeasured, resolved, pending, stale, missing, graded,
    coverage: n ? Math.round(graded / n * 100) : null,
    hitRate: resolved ? Math.round(wins / resolved * 100) : null,
    avgRet: retN ? retSum / retN : null, avgRetN: retN,
  };
}

/* Public commit-subject marker (counts only, no symbols): "grades 31/34 · 2 pending · was 28/34".
   `was` = the prior snapshot's stats; old snapshots carry no `graded`, so it is derived. */
export function gradingMarker(st, was) {
  if (!st || !Number.isInteger(st.n)) return '';
  const g = Number.isInteger(st.graded) ? st.graded : st.n - (st.unmeasured || 0);
  let m = `grades ${g}/${st.n}`;
  if (st.pending) m += ` ${st.pending} pending`;
  if (was && Number.isInteger(was.n)) {
    const wg = Number.isInteger(was.graded) ? was.graded : was.n - (was.unmeasured || 0);
    if (wg !== g || was.n !== st.n) m += ` was ${wg}/${was.n}`;
  }
  return m;
}

/* The symbols whose prices the producer must keep fresh for the record to mean anything: episodes
   still inside their horizon and not yet resolved. Ordered most-starved first (the biggest gap
   between what we have measured and where we need to measure to), capped. SELF-DRAINING — a
   resolved or expired episode never appears again, which is what rule (b) buys. */
export function gradingUniverse(history, { asOf, grades, horizonDays = GRADE_HORIZON_DAYS, cap = UNIVERSE_CAP } = {}) {
  const a = dnum(asOf);
  const byKey = new Map();
  const eps = Array.isArray(grades) ? grades : (grades && Array.isArray(grades.episodes) ? grades.episodes : []);
  for (const e of eps) if (e && e.key) byKey.set(e.key, e);
  const want = [];
  for (const ep of pickEpisodes(history)) {
    const f = dnum(ep.firstTs);
    if (f == null || a == null) continue;
    const g = byKey.get(ep.key);
    if (g && g.resolved) continue;                                  // frozen — never needed again
    // Past its life it is needed only to BACKFILL a grade we never managed to make (Dec 9 2026): an
    // ungraded episode still inside the 40-scan history keeps asking until it grades (EXPIRED or a hit)
    // and then drains. `pending` cannot happen past the horizon, but is excluded for clarity.
    if (a > f + horizonDays && !(g && g.status === 'UNMEASURED' && g.reason !== 'pending')) continue;
    const have = g && g.measuredThrough ? dnum(g.measuredThrough) : f;
    want.push({ sym: ep.sym, lag: a - (have ?? f) });
  }
  want.sort((x, y) => y.lag - x.lag);
  const out = [];
  for (const w of want) if (!out.includes(w.sym)) out.push(w.sym);
  return out.slice(0, Math.max(0, cap));
}

/* v204 (Jack, Nov 9 2026: "make sure these are graded still for the future"). The track record showed
   BAC/T/NFLX/CMCSA "Not graded — no recorded prices after the scan" for picks 2–5 weeks old. The
   grading universe WAS in the fetch plan, but a name whose series fell >10 days behind needed a full
   YTD refetch, and those share a 30-per-run cap with holdings, targets and shadow names — so an open
   pick could sit in the deferred queue for its whole 60-day life. Two fixes, both here so they are
   pure and tested:

   1. `gradingStarts` — for each open episode's symbol, the date its bars must reach back to (the
      earliest open scan date, minus a few days of slack). hist-plan pins those symbols to a small
      since-the-scan fetch that sits OUTSIDE the YTD cap.
   2. `quoteCloseBars` — every Robinhood quote carries the official last-session close WITH its date
      (`previous_close` + `previous_close_date`). build-data adds that as a daily bar for open-pick
      symbols on every run, so their series advance even on a run whose historicals never land — only
      onto a CONTIGUOUS series (a hole is the pick backfill's job). A real historical bar for the same
      date always wins; a quote with no date is ignored (Railway). */
export const GRADE_START_SLACK_DAYS = 3;
export function gradingStarts(history, { asOf, grades, horizonDays = GRADE_HORIZON_DAYS, cap = UNIVERSE_CAP } = {}) {
  const want = new Set(gradingUniverse(history, { asOf, grades, horizonDays, cap }));
  const a = dnum(asOf);
  const eps = Array.isArray(grades) ? grades : (grades && Array.isArray(grades.episodes) ? grades.episodes : []);
  const byKey = new Map(); for (const e of eps) if (e && e.key) byKey.set(e.key, e);
  const out = {};
  for (const ep of pickEpisodes(history)) {
    if (!want.has(ep.sym)) continue;
    const f = dnum(ep.firstTs);
    if (f == null || a == null) continue;
    const g = byKey.get(ep.key); if (g && g.resolved) continue;
    if (a > f + horizonDays && !(g && g.status === 'UNMEASURED' && g.reason !== 'pending')) continue;
    const start = iso(f - GRADE_START_SLACK_DAYS);
    if (!out[ep.sym] || start < out[ep.sym]) out[ep.sym] = start;
  }
  return out;
}
/* Earliest open (or backfill) episode start per symbol in the grading universe — the date a quote close
   may start an empty series from (addQuoteCloses). Pure. */
export function gradingFirstTs(history, { asOf, grades, horizonDays = GRADE_HORIZON_DAYS, cap = UNIVERSE_CAP } = {}) {
  const want = new Set(gradingUniverse(history, { asOf, grades, horizonDays, cap }));
  const eps = Array.isArray(grades) ? grades : (grades && Array.isArray(grades.episodes) ? grades.episodes : []);
  const done = new Set(eps.filter((e) => e && e.key && e.resolved).map((e) => e.key));
  const out = {};
  for (const ep of pickEpisodes(history)) {
    if (!want.has(ep.sym) || done.has(ep.key)) continue;
    if (!out[ep.sym] || ep.firstTs < out[ep.sym]) out[ep.sym] = ep.firstTs;
  }
  return out;
}
export function quoteCloseBars(quotes, symbols) {
  const out = {};
  for (const sym of symbols || []) {
    const q = quotes && quotes[sym]; if (!q || typeof q !== 'object') continue;
    const d = String(q.previous_close_date || '').slice(0, 10);
    const c = +(q.previous_close ?? q.adjusted_previous_close);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(c) || c <= 0) continue;
    out[sym] = { t: d + 'T00:00:00Z', c };
  }
  return out;
}
/* Add each quote close to its daily series only where no bar exists for that date AND the series is
   CONTIGUOUS — its last real bar within `maxGapDays` of the quote date. A close appended after a hole
   would let the grader walk straight past a stop hit inside the gap and FREEZE the wrong outcome, so a
   gapped (or empty) series waits for hist-plan's `pick` backfill instead. Returns the count added. */
export const QUOTE_BAR_MAX_GAP_DAYS = 5;
export function addQuoteCloses(day, closeBars, { maxGapDays = QUOTE_BAR_MAX_GAP_DAYS, starts = {} } = {}) {
  let n = 0;
  for (const [sym, bar] of Object.entries(closeBars || {})) {
    const arr = Array.isArray(day[sym]) ? day[sym] : null;
    const d = bar.t.slice(0, 10);
    const cs = closeSeries(arr);
    if (!cs.length) {
      /* Dec 9 2026 — the FALLBACK for a pick on no bench (MS, CRM): its daily series never existed, so a
         missed `pick` fetch left it ungradeable for its whole life. The quote's dated close may START the
         series, but only when it is the close of the FIRST session on or after the scan (`starts[sym]`) —
         then there is no hole inside the graded window, and every later run extends it contiguously. */
      const st = starts && starts[sym];
      if (!st || d < st || sessionsBetween(st, d) > 0) continue;
      day[sym] = [bar]; n++;
      continue;
    }
    const last = cs.at(-1).t;
    if (last >= d || dnum(d) - dnum(last) > maxGapDays) continue;
    arr.push(bar); n++;
    arr.sort((x, y) => (barT(x) < barT(y) ? -1 : barT(x) > barT(y) ? 1 : 0));
  }
  return n;
}

/* The EVERY-RUN quote list for Daily Picks (2026-12-01): the current candidates and top picks PLUS the
   grading universe. Since #320 the screen is one preview_scan, which saves no quotes, so a name new to the
   list kept whatever quote an old snapshot carried forward and the Screens "Live price" showed it (Dec 1:
   MS $184.30 vs $173.70 pre-market). Quoting the current list on every run keeps those prices fresh. */
export function pickQuoteUniverse(picks, { asOf } = {}) {
  const out = [];
  const add = (t) => { const s = typeof t === 'string' ? t.trim().toUpperCase() : ''; if (s && !out.includes(s)) out.push(s); };
  for (const c of (picks && picks.candidates) || []) add(c && c.ticker);
  for (const p of (picks && picks.picks) || []) add(p && p.ticker);
  for (const s of gradingUniverse((picks && picks.history) || [], { asOf, grades: picks && picks.grades })) add(s);
  return out;
}

/* CLI: print the Daily Picks quote list for the producer's fetch step (see PRODUCER.md step 2).
   `node producer/pickgrade.mjs --symbols` → comma list (current candidates + picks + grading universe)
   · `--json` → the full graded ledger. */
if (import.meta.url === `file://${process.argv[1]}`) {
  const { readFileSync } = await import('node:fs');
  const { decryptEnvelope } = await import('./emit.mjs');
  const { etDate } = await import('./market.mjs');
  let data = null;
  try {
    const raw = JSON.parse(readFileSync(new URL('../data.json', import.meta.url), 'utf8'));
    data = raw && raw.ct ? await decryptEnvelope(raw, process.env.PF_PASSPHRASE) : raw;
  } catch { /* no snapshot / no passphrase → nothing to grade; print nothing and exit clean */ }
  const hist = (data && data.picks && data.picks.history) || [];
  const asOf = etDate(new Date());
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(gradeAll(hist, (data && data.hist && data.hist.day) || {}, { asOf, prior: data && data.picks && data.picks.grades }), null, 2));
  } else {
    console.log(pickQuoteUniverse(data && data.picks, { asOf }).join(','));
  }
}
