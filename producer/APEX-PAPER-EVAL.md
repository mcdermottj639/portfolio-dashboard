# Apex v2.9 paper — evaluation spec `eval-2` (locked 2026-12-23)

PAPER ONLY. This spec measures; it changes no live rule, threshold, ticket or schedule.
Code: `EVAL` and `evaluate()` in `producer/apex-paper.mjs` (pinned by `producer/apex-paper.test.mjs`).
Any change to the numbers below is a new version (`eval-3`), never an edit of `eval-2`.

`eval-2` (owner, December 23, 2026) changes one thing from `eval-1`: cohorts freeze on the weekly list day,
Wednesday, or Thursday/Friday when Wednesday's scan failed, instead of Monday. Entry is still the first session
open after the cohort date, and every horizon, cost, benchmark, arm and minimum is unchanged. The three `eval-1`
cohorts (November 23, November 30, December 7) keep their dates and marks and count toward the twelve.
There is no evidence yet that one weekday picks better than another.

## Arms (every arm graded the same way)
| Arm | Ledger gate(s) | What it is |
|---|---|---|
| `live` | `live-pick` | Names the live v2.8 scan targeted on the cohort date (control arm, graded on paper). That scan was retired on December 7, 2026, so later cohorts show it as missing |
| `paper` | cohort picks | v2.9 paper selections |
| `rejectedLive` | `live-tech-cap`, `live-rr` | Names a live rule blocked |
| `rejectedPaper` | `paper-*` | Names one paper test short |

Owner-managed core (IREN) never enters any arm.

## Fixed rules
- Cohort: frozen once a week by the 7:52 AM ET run that makes the list ([the week](APEX-LIVE.md)). Entry: first session OPEN after the cohort date.
- Late live names: if the live targets file for that date arrives after 7:52 (8:30 AM / 12:30 PM copy),
  the next run before that open adds them (`liveStatus: added-late`), entering at the same open.
  After that open they are never added (no look-ahead); the cohort shows `liveStatus: missing` instead.
- No fill within 10 trading days: the name is dropped, not graded.
- Horizons: 5 / 30 / 60 / 90 trading days. Primary: 30.
- Benchmark: SPY over the same dates. Alpha = return − SPY return (points).
- Costs: 0.20 pt round trip (`avgAlphaNet`). Margin interest not modelled.
- Weighting: equal weight per name; a name in two gates of one arm counts once.
- Statistics per arm and horizon: n, hit rate (alpha > 0), mean alpha, median alpha, mean net alpha.
- Results are descriptive until 12 weekly cohorts per arm. List days that failed (partial coverage, failed run)
  are listed in `skipped` with the reason and are not back-filled.

## Raw vs simulated
`evaluation.arms` is RAW stock performance (each name, buy at open, mark at horizon).
`evaluation.simulated` (spec `sim-1`, `SIM` in code, added 2026-11-19) is a SIMULATED portfolio, `null`
until daily prices are stored:
- Prices: `paths` in the paper file, `[date, open, low, close]` per cohort and symbol (plus SPY), read-only,
  supplied by the scheduled task with `--paths`. A stored day is never overwritten; newest 26 cohorts kept.
- Arms: `paper` (frozen cohort weights, rest cash) and `live` (live v2.8 picks, equal weight).
- Hold: entry open to 30 trading days, or the frozen stop (paper picks freeze `stop` and `tp1` from 2026-11-23).
  Stop fill = the stop, or the open when the day opens below it. Live picks carry no stored stop.
- Per cohort: net return, SPY over the same dates, net alpha, max drawdown of the cohort curve, average
  exposure (% of capital invested per day), stop hits. Costs 0.20 pt per position; margin interest not modelled.
- Only completed cohorts are averaged; descriptive until 12 completed cohorts per arm.

### Price-path intake and coverage
New price rows must contain exactly a valid session date and finite positive open,
low and close prices; the low cannot exceed the open or close. Exact replay is
idempotent. A conflicting frozen price, malformed legacy row or invalid new input
stops publication and leaves the previous file intact. Stored prices and raw marks
are never repaired or recalculated by this validation.
New path keys must identify a frozen paper or shadow cohort and one of its frozen
symbols (or SPY). Unknown keys/symbols reject the whole input before retention, so
unrelated price payloads cannot evict history from the existing 26-cohort window.

Simulation requires consecutive verified sessions from entry through its observation
or stop. Missing sessions cannot advance a holding horizon; missing held-name data
cannot turn into cash or a smaller substitute portfolio. An incompletely evidenced
cohort with missing held-name evidence has no calculated portfolio return. Missing
benchmark coverage leaves alpha unknown and excludes the cohort from completed-grade
averages; an independently evidenced portfolio return is labelled `portfolioComplete`
separately. The existing sim-1 convention (entry at index zero, final close at index 30),
frozen weights/stops, fees and raw-mark calculations remain unchanged.

New computations carry `validationVersion: session-validation-1`, the explicit run
`asOf`, and the calendar source/revision/coverage. Historical results without that
marker remain historical; this change does not rewrite or relabel committed data.
The economic model remains `sim-1`, while evidence admission is separately versioned.
Every cohort has one of four states, also counted in `arms.*.states`:

- `pending`: an entry is unresolved within its recorded waiting period, or a required
  future session has not closed. Only this state counts as `inProgress`.
- `incomplete`: required closed-session evidence, benchmark, run clock, entry or
  calendar coverage is missing/invalid. A pending entry overdue for its existing
  ten-session window is incomplete; validation does not invent a no-fill record.
- `excluded`: no selections, or all selections explicitly recorded `dropped`.
- `complete`: every non-excluded selection and the matched benchmark are evidenced.

Only `complete` cohorts enter the completed counts and aggregate returns. Missing
live controls retain their recorded pending/missing state, never become empty
completed comparisons. Both normal publication and `--fail` refuse an existing
unreadable, malformed or non-object prior file instead of replacing its history.

Malformed selection arrays, duplicate symbols within a selected arm, duplicate
cohort days within an arm, nonnumeric/nonfinite frozen weights or stops, and
nonfinite computed values are incomplete evidence. Validation never coerces or
repairs them. The same symbol/day may legitimately occur in both paper and live
arms. Existing valid frozen values and economic conventions remain unchanged.

The strict calendar reuses `producer/market.mjs`'s NYSE 2026–2027 closures and
early closes, verified against https://www.nyse.com/trade/hours-calendars. Unknown
years stay unavailable. Each early close counts as one session; a new daily row
cannot be final before its Eastern close at the run's `asOf` time. Existing
scheduling helpers retain their original behavior. Exceptional closures require
an exchange-source calendar update. Date-only rows do not establish source
authenticity, capture time or provider finality; the supplying owner must verify
those facts. Raw marks still lack exit-date/source evidence and are not certified
by price-path validation.

## Not decided here
Promotion thresholds (what result would justify changing a live rule) are Jack's call with GPT,
written before 12 cohorts exist. Preliminary results never loosen a live rule.
