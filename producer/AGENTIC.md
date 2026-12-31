# AGENTIC.md — Agentic account (••••3900) automation & rebalancing

> **Phase-out retry correction (2026-11-11):** Finalizing the same dated research
> again retains an existing first-strike phase-out instead of manufacturing a
> second-strike exit. A later dated research target may still complete the
> phase-out; explicit broken-business verdicts still take precedence immediately.
> This is a same-date retry guard, not a new holding period or a change to broker
> orders already submitted. It does not identify reused research stamped with a
> new date; immutable research-run identity remains a follow-up.

> **v149 follow-up:** Account estimates now consume existing recorded equity history automatically
> (producer and browser share the same calculation), with matching-date coverage checks and explicit
> inferred-flow / valuation-time limitations. The panel shows the existing account record even before
> a v148+ producer refresh, then adds an estimate on each shadow vintage's dates. No estimate is called
> verified and no execution gap is derived from it. The optional verified comparison still requires
> feeds not available in this session; it is labeled "Not connected" rather than implying waiting fixes
> it. Tracking status distinguishes pre-upgrade snapshots, pending closes, invalid targets and stale
> bars. Historical evidence is labeled as historical, not a current mandate/configuration failure.
> App/cache: v149 / pf-v149. Production Claude Routine access remains unavailable here; its next
> successful publish is required for new forward observations. Browser reload only reloads published data.


> **v148 correctness contract (2026-09-16):** Read [CORRECTNESS.md](CORRECTNESS.md).
> Finalization now rejects infeasible caps and missing research evidence before replacing the target.
> Pass the full evidence-v1 workflow output. Keep the prior target on rejection; report the missing
> inputs instead of hand-editing weights or bypassing validation. The workflow can collect missing
> source provenance for older Routine argument shapes. New tickets carry target/model provenance.
> Grading v2 separates buys/sells/rotations; unknown benchmarks stay unknown. Forward shadows and
> realized risk diagnostics are built automatically. Verified total-return/account-close feeds remain
> outstanding, so the strict execution comparison reports unavailable until coverage is supplied.
> This repository update does not itself verify or edit the server-side Claude Routine configuration.


How the **agentic account** is researched, targeted, monitored, and rebalanced. Read with
`docs/claude/architecture.md` (architecture; `CLAUDE.md` holds the active rules) and `SCHEDULING.md` (how the producer is scheduled — same web-trigger model).

## THE MANDATE (owner-set 2026-09-08) — read this before changing any dial
> **••••3900 — Agentic (Mandate A).** Objective: **beat SPY over rolling 12-month windows.** Unlevered,
> 10–12 names, research-driven, churn-governed. **Accepts tracking error and drawdowns as deep as or
> deeper than SPY's.** **No structural ballast:** index core ≤10% (SPY as residual diversifier only), no
> defensive floor, no forced gold sleeve. Risk controls are **relative** (idiosyncratic drawdown vs SPY)
> and **correlation-based** (cluster caps) — **never market-timing**. Distinct from ••••0741, which stays
> concentrated/levered/discretionary.

**What that decided, and why.** The account was reviewed on 2026-09-08 after the owner reported it
"losing almost every day". The measurements: since inception it was **+4.40% vs SPY +3.94%**, but over
the preceding two weeks **−0.98% against SPY +0.56%**. A bottom-up attribution (reconciling to within
0.18pp of the real equity curve) put the gap almost entirely in three names plus **structural ballast**:
LLY −0.64pp, the defensive floor + gold sleeve −0.54pp, BKNG −0.43pp, against NVDA +0.40 and SHEL +0.23.
Execution cost ~**zero** — every deposit was deployed same-day, and the VTI parking actually *saved* ~$25.
A point-in-time counterfactual (each live target held statically until superseded, no look-ahead) put net
execution drag at **+0.25pp** on n=7 periods, i.e. noise.

So the problem was never the machinery. It was that **42.5% of the book had zero or negative expected
alpha in a rising tape** — 22.5% index core plus a 15% defensive floor plus a 5% gold sleeve — while the
remaining 57.5% overlapped ~39% with SPY's own top names. The owner chose objective (a): beat SPY, and
accept the drawdowns that come with it. Every constant below follows from that choice.

**What changed:** `AG_DEFENSIVE_MIN` 15→**0** · `AG_DIVERSIFIER_MIN` 5→**0** · index core 15-20%→**5-10%
residual** · 12-15 names→**10-12** · drawdown breaker **absolute −8/−12% → relative −5/−8pp vs SPY** (with
a −20% absolute backstop) · `TLH_MIN_LOSS` 75→**200** and `TLH_MIN_LOSS_PCT` 5→**10** ·
`CASH_IDLE_DEPLOY_DAYS` 10→**5** · **deposit tranching** (~50% on day 0, one tranche per trading day thereafter, the rest by day 3) · the `entryQuality`
haircut made **relative to the cohort median** · the stale-zone waiver made **asymmetric**.

**Unchanged and load-bearing:** the correlation-cluster caps (megacap-tech ≤48%, payments ≤20% …) are now
the *primary* downside control and were not loosened; the vol-scaled single-name caps; the churn governor
(14d min-hold, 14d re-entry cooldown, two-strike phase-out); the cross-account wash-sale ledger; the PDT
day-trade guard; no leverage; no options. **Defensive exposure and gold exposure are still MEASURED and
reported** — only the obligation to hold them went away, and restoring either is a one-constant change.

**What this will feel like.** Beta goes from ~0.65-0.70 to ~1.0-1.1. Drawdowns will match or exceed SPY's.
There will be **more red days, not fewer** — beating SPY means more green than SPY over a year, and ten
weeks of a ~$13k book cannot distinguish skill from noise. Judge it on the **buys-only alpha** and the
**beta-adjusted** line, not the headline, and re-audit at 6-8 weeks.

## What this account is
- **••••3900 "Agentic"** — an **individual LIMITED MARGIN account**, the only one with
  `agentic_allowed: true` (the agent can place orders here; the other three accounts can't). Confirm
  with `get_accounts` — it reports `type: "limited_margin"`.
- **Upgraded from a cash account 2026-08-11 (v98).** Limited margin buys exactly one thing: **instant
  settlement** — proceeds from a closing order are spendable the moment the sell FILLS, so a rebalance
  no longer straddles two sessions. It adds **no borrowing and no leverage** (`get_portfolio` shows
  `unleveraged_buying_power == buying_power`), so everything downstream stays **unlevered, 1×**.
- **Still taxable, still short-term.** Every sell is a taxable event and the wash-sale rules are
  unchanged — the upgrade moved settlement, not tax treatment.
- **⚠️ PDT now applies — this is the cost of the upgrade.** A limited-margin account is a margin account
  for FINRA purposes, so **4+ day trades in 5 rolling business days** on a book under **$25,000** gets it
  flagged and restricted. This book is ~$5k and the executor runs hourly. A cash account had no such
  rule (it had good-faith/freeriding violations instead), so nothing in the system guarded against it
  before v98. The guard is absolute rather than a counter: **a name bought today is never sold today**
  (`accountActivity` in `agentic-deploy.mjs`). Zero round trips ⇒ PDT can't accrue; the only cost is
  that a same-day reversal waits a session, which the 5pp drift band already tolerates.
- Fractional + dollar-based market orders fill **regular hours only**; **fractional positions can't carry
  resting GTC stop orders** — stops/targets in the target are **monitor-and-alert**, not resting orders.
  **Stop breaks (2026-11-02, owner "A + B"):** a held **phase-out** name at/below its stop EXITS on the next
  executor pass (`agentic-deploy.mjs` 1b-2 — the research already dropped it once, so the stop break is its
  second strike). A held **active** name at/below its stop is NOT sold: `agentic-triggers.mjs` sets
  `refreshResearch` (`stopBreaks`), `agentic-due.mjs` now honours that flag in code (`applyTriggers`), and
  the next FETCH_ALL research run keeps or drops the name. No blanket price stop — under Mandate A that is
  market timing, and the 30-day wash block after a loss sale would keep the book out of a name that dipped.
  Targets (take-profit levels) still never sell; an overweight winner is trimmed by the 5pp drift band.

## The target is research-driven (`producer/agentic-target.json`)
The recommended portfolio for this account is **not** the cheap oversold-picks heuristic — it's the output
of the **deep multi-factor research** (`.claude/workflows/agentic-research.js`): momentum / quality /
growth / catalyst sleeves + a valuation factor → composite → sector-cap → **adversarial verify** (refute
each finalist) → synthesis into a sector-diversified, conviction-weighted, capped allocation.

- The committed `producer/agentic-target.json` is the **canonical target**. `build-data.mjs` reads it every
  run and attaches it as **`data.agentic.target`**; the **Agentic Portfolio card** (`renderAgenticCard`)
  renders drift against it (falling back to a live heuristic only if the file is absent).
- Shape: `{ asOf, method, book, driftTriggerPp, names:[{ticker,sector,weightPct,entry,stop,target,thesis}] }`.
- **Data gates before promotion (2026-12-01, owner-approved).** (1) `finalize-target.mjs` refuses to build or write
  when `research.staleFeed` covers more than 15% of the non-fund universe (SPY/VTI/VOO/IVV/SCHD/GLDM-type funds are
  excluded from both counts), or when any held (`--held`) or prior-target name is among them: exit 3 with
  `RESEARCH_INCOMPLETE: stale feed for <tickers> (<pct>% of universe) — target not promoted`; the committed
  target stays as it was (`staleFeedGate`, `agentic-evidence.mjs`). (2) `momentum.mjs` measures each symbol's newest
  bar against the latest completed NYSE session in trading days; more than 3 behind = no observed score
  (`STALE PRICES:` note, status `missing`). If more than 15% of requested symbols (or SPY) are stale it exits 4 with
  `STALE_BARS: newest bar <date> for <n>/<m> symbols — fetch live historicals`, so the task's momentum-agent
  fallback (live Robinhood historicals) runs. Thresholds are data-quality gates; no investment standard changed.

## Cadence (who updates what, when)
| Item | Cadence | Mechanism |
|---|---|---|
| Account **values / drift** (card `Now`) | **hourly** (each producer run, market hours — `35 * * * *` UTC) | re-priced every run from that run's quotes — in step with the main account (carry-forward re-pricing in `build-data.mjs`; the 8 holdings are index/leader symbols quoted every run) |
| Account **holdings** (share counts) | **daily** (full/open run) | re-fetched via `agentic-portfolio.json` / `agentic-positions.json` (resolved through `get_accounts`); they only change on a rebalance, which refreshes them in-session anyway |
| **Target** (`agentic-target.json`) | **weekly** | the deep research workflow (below) re-runs, and the new target is committed |
| **Rebalance execution (v96)** | hourly gate, market hours | the **executor** (below): auto ≤ $10,000 turnover, push + owner confirm above (`agentic-confirm.mjs`, or any Claude session); in-flight ticket in `agentic-pending.json`. Since **v98** a whole ticket (sells → buys) completes in ONE session — limited margin, instant settlement |
| **Event triggers (v93)** | every run (deposit / earnings gap) | `agentic-triggers.mjs` (in `build-data.mjs`) → `raw/agentic-triggers.json`: a **`deploy-cash`** push when idle/new cash crosses ~5% of book, and a **`refreshResearch`** flag that runs the research EARLY (before the weekly gate) on a deposit or a ≥6% held-name gap. So the account reacts to deposits + earnings, not just the 7-day clock. |

## The standing flow (owner-ratified 2026-08-11)
**Research builds the model → the legitimizer decides what's tradeable → the executor trades it → the
excess waits in cash (the high-yield sweep).** Concretely: the `agentic-research` workflow (split verdict: `businessOk` gates
inclusion, `entryQuality` sizes) proposes an allocation; `finalize-target.mjs` re-enforces the risk caps
deterministically and writes the canonical `agentic-target.json`; the executor's planner applies the
guards (earnings/policy/wash/PDT/entry-band) and places what clears; **whatever the guards hold back
waits in CASH** — the account's high-yield sweep — and is bought when its hold clears. **ACTIVE RULE
(owner, 2026-12-11, "Move to cash"): nothing new is parked in VTI, for any deferral reason, wash-sale
included** (`PARK_DATED_REASONS` is empty). The VTI already held on 2026-12-11 (3.344387 sh, parked for
NEM until 2026-12-20 and MSFT until 2027-01-08) is not force-sold: it keeps releasing to fund those
names as they clear, and any other sale of it needs the owner's OK first.
HISTORICAL: until 2026-09-03 every dated deferral parked in VTI; from 2026-09-03 (sweep turned on) only
wash-sale did, because the 08-26 park returned +$0.78 gross on ~$1,000 of turnover while paying a wider
spread than that; the Dec 9-11 wash-sale parks then bought VTI at $357-$363 and marked ~$348 two days
later, which ended the last case.

## Execution policy — **TIERED AUTO** (owner-approved 2026-08-07; supersedes confirm-everything)
The owner signed off on a two-tier policy so the account is **self-sufficient** for routine upkeep:
- **Auto tier:** a ticket with **turnover ≤ `AUTO_TURNOVER_CAP` ($10,000 — history: $500 → $1,000 on
  2026-08-11 (top-ups kept stalling on a confirm) → $10,000 on 2026-08-25, owner: "i dont like that i
  have to approve everything — make it all auto up to $10k")** may be executed **unattended**
  by the executor (below) — placed, logged to the decision ledger, and reported by PushNotification
  *after* the fact. On a ~$10k book that covers full-book rebalances, not just routine upkeep.
- **Confirm tier:** anything larger (today, only a ticket bigger than the whole book — e.g. deploying
  a large fresh deposit) goes out as a **push + the owner's confirm** — the ticket sits in
  `agentic-pending.json` as `proposed` until the owner confirms (one command:
  `node producer/agentic-confirm.mjs <id> --commit`, or in any session: "confirm the pending rebalance")
  or it goes stale (5 days → re-planned at fresh prices). It was described as a "one tap" from v96 until
  2026-09-02, when an audit found there had never been a tap — only a chat round trip.
- **Kill switch:** `PF_AGENTIC_AUTO=off` in the executor's environment idles the whole executor. The
  Routine itself can also be paused (`update_trigger enabled:false`) — done 2026-08-31 after the
  wrong-account snapshot below, and **re-enabled the same day** once the 20:42Z producer run republished
  both books correctly and the gate passed the identity check.
- **Snapshot identity check (2026-08-31).** Before any mode is printed, the gate runs
  `snapshotHoldingsSanity` (agentic-ledger.mjs) and idles if the snapshot's agentic book contradicts this
  system's own committed records — the parking ledger naming a vehicle the book doesn't hold, or none of
  the names we bought and never sold being present. It exists because a producer run published the
  SELF-DIRECTED book into `data.agentic` and the planner proposed a $61,962 liquidation of an account
  holding none of those names; `EXEC_PROPOSE` would have armed it behind a single owner tap without ever
  calling the broker. Ordinary rebalancing does not trip it (one surviving name is enough).
The trade-safety classifier still applies — the executor always names exact tickers + dollar amounts
when placing, and the auto tier never exceeds the cap the owner approved.

The ticket is built by the pure **`agentic-deploy.mjs`** planner (`planDeployment(...)`), which enforces the
tax/reg rules below AS EXECUTABLE CODE (not just prose) and defers — never silently drops — any name it
can't cleanly buy:
- **Earnings blackout:** never deploy NEW money into a name inside **~7 days** of its earnings report — a
  pre-print overnight gap can erase the edge. Wait for the number, then buy with full information.
- **Gap-through-entry re-verify:** a name **at/below its target stop** is a broken setup → defer; a name
  **below its planned entry zone** (e.g. it sold off after earnings, like GOOGL post-7/22) has a thesis in
  question → defer for a fresh look, don't reflexively "buy the dip".
- **Policy blackout (v95):** the same rule for a **scheduled policy decision** — a tariff ruling, PDUFA date,
  appropriations vote or antitrust judgment inside ~7 days, read from `producer/policy.json` via `policy.mjs`.
  Only `impact:"high"` events defer (a comment-period close is context, not a reason to sit out), and those
  require a source URL. The calendar ships **empty** and is maintained by the weekly research agent, so this
  is a no-op until events are added.
- **Macro blackout (v182):** book-wide — no NEW money on an **FOMC decision day** or the **trading day before a CPI
  release** (`producer/macro.json` via `macro.mjs`, loaded by the exec gate). One session, buys only; sells are never
  paused and the dollars wait in cash. The planner warns when the calendar is within 30 days of running out.
- **Wash-sale / settlement:** skip a rebuy inside the 30-day loss window; deploying new cash needs no sells,
  and any required trim is sequenced first so its proceeds fund the buys the same session (v98).
Deferred names keep their **target weight** — only the buy waits. The consumer's Agentic card shows the same
deferrals as amber badges so the card and the ticket always agree.

**v96 — the planner is FULL-BOOK** (it used to see only target names, which once left 40% of the book
sitting in names the research had dropped, with no ticket):
- **Off-target exits:** a held name absent from the target is an explicit **SELL-to-exit** — the research
  dropping it IS the sell signal; the proceeds fund the underweight target names.
- **Tax-aware ordering + estimates:** every sell (exit/trim/harvest) carries an est. realized ST P&L; the
  combined `sells` list is **losses-first**, and `taxSummary` nets the ticket's gains against its losses.
- **Tax-loss harvesting (owner-approved):** *harvest-on-sells always* (loss lots go first whenever we're
  selling anyway) **plus opportunistic**: a held target name underwater ≥ **max($200, 10% of cost)** is
  harvested whole (position-level — the MCP can't select lots), wash-blocked from the buy legs, and its
  target weight sits underweight until the 30-day window clears.
- **Cross-account wash guard — BOTH directions (v105):** the IRS window spans accounts and the **margin
  book trades the same names**. Direction 1 (v96): pass `crossActivity` (recent margin-account buys); a
  loss-sale on a name the other account bought within 30d gets its harvest **skipped** (no benefit) or
  its exit flagged `washRisk`. Direction 2 (v105): the wash-sale ledger itself now merges the margin
  book's realized LOSSES (`main-trades.json` → `recentLosses` entries tagged `account:'main'`), so an
  owner loss-sale in ••••0741 blocks the agentic executor from rebuying that name for 30 days. This
  direction was missing and it bit for real: the owner sold 35 NVDA at −$431.76 on 2026-07-29 and the
  executor bought NVDA back on 2026-08-11, partially disallowing the loss. The gate can't see margin
  orders newer than the snapshot, so **the executor fetches both accounts live** (step 3c below).
- **~~Two-leg T+1 ticket~~ — removed in v98.** Under limited margin the sale proceeds fund the buys in the
  SAME session, so there is one allocation pass over `cash + proceeds` and `buysT1` is always empty (the
  field survives only to carry tickets written under the old model through to `done`). Sells still lead:
  instant settlement means spendable once a sell **fills**, not before, so the executor places the sells,
  confirms the fills, then places the buys.
- **The wash-sale ledger is REAL trades (v98), not an inference — and spans BOTH taxable accounts (v105).**
  On every light and full refresh, follow the cursor and page file instructions in `PRODUCER.md`
  step 2 for both accounts. Only complete history can replace that account’s unexpired holds.
  The builder updates `data.agentic.recentLosses` from `producer/raw/agentic-trades.json`
  (`get_pnl_trade_history`, span `3month`) PLUS `producer/raw/main-trades.json` (the self-directed ••••0741
  book, span `3month`) — actual closing trades, losses only, rolling 31 days, each entry tagged
  `account: 'agentic' | 'main'`. The agentic portion used to be *inferred* from position diffs, which
  booked five phantom losses on 2026-08-03 and blocked a real NVDA buy for 30 days off one of them. The
  main portion exists because the single-account ledger missed a REAL cross-account wash: NVDA sold at a
  loss in ••••0741 on 2026-07-29, rebought by the executor on 2026-08-11. If you ever see a wash-sale
  hold you can't tie to a closing trade, check `data.agentic.lossCoverage` first. If coverage is incomplete,
  `data.agentic.lossSource` can say `trades` for carried and newly observed losses. The value
  `inferred` means the agentic portion fell back (Railway) and the entry deserves a second look (the
  main portion is only ever broker trades or a carry-forward of them — never inferred).

## Flow & Positioning sleeve — in BURN-IN (v95)
The research has a fifth sleeve (**flow**: analyst revision momentum, insider Form 4 clusters, earnings
surprise, federal contract awards — `producer/flow.mjs`, surfaced on the Plan page's 🏛️ card). It is
**switched off**: `FLOW_WEIGHT` in `.claude/workflows/agentic-research.js` is `0`, so the composite is
byte-identical to v94's and a name with no flow read is never penalised for the silence.

`FLOW_WEIGHT` gates **every** path from flow data into the allocation — the composite, the sleeve line and
notes in the adversarial verify prompt, and the sleeve scores handed to synthesis. At 0 the layer is
genuinely inert. This matters: if flow leaked into the model's judgment while nominally "off", the
burn-in would not be a control and there would be no clean before/after to evaluate at the decision point.
(Verified by running the workflow with stubbed agents and asserting no flow string reaches any prompt.)

The owner signed off on it taking **10%** *after* a **4-week display-only burn-in**, so the signal can be
judged on real accumulated data first. To switch it on: set `FLOW_WEIGHT = 0.10` — nothing else changes
(the other five sleeves scale proportionally). To judge whether it earned its keep, read the `drivers:[]`
tags `finalize-target.mjs` writes onto each target name against the Rebalance Log's graded outcomes.

**Congressional disclosures are excluded from this permanently** — they enter the adversarial verify prompt
as explicitly-labelled weak context and nothing else. See `producer/PROPOSAL-flow-signals.md`.

## Risk-aware target weighting (v93)
The research proposes conviction weights; **`riskweights.mjs`** (enforced by `finalize-target.mjs` before the
target is committed) disposes, adding two caps conviction alone ignored:
- **Correlation-cluster cap** — the megacap-tech/AI complex (NVDA/AVGO/AAPL/MSFT/GOOGL/META/AMZN/ORCL/NFLX)
  is capped at **≤48% combined** (GICS "sector-diversified" labels hid that these co-move as one bet);
  payments (V+MA) ≤20%, staples ≤25%; SPY/index ballast is uncapped.
- **Vol-scaled single-name cap** — a wider 52wk range → a smaller max weight for the same conviction, so
  10% in LLY (a single drug stock into an earnings print) isn't sized like 10% in SPY.

### The singleton loophole, closed (v124)
A ticker absent from `CLUSTERS` falls through to its own `single:<SYM>` cluster, which carries **no
correlation cap at all**. That is right for a genuinely idiosyncratic name, but the list only ever held the
fourteen names the research universe happened to contain — so a high-multiple AI name that co-moves with the
complex tick for tick (**TSLA, PLTR, NOW, CRWD, ANET, MU, TSM, SMCI**…) counted **zero** against the 48% cap.
A book could sit at 44.8% direct megacap and stack more of the *same bet* on top while reporting itself
compliant. Membership is now about **co-movement, not GICS labels or market cap** — TSM is a semi, TSLA an
automaker and NOW a software firm, and all three trade as the AI bet. Adding a name can only ever *tighten*
a cap, so err toward inclusion. Defensive clusters (`utilities`, `reits`, `telecom`, `low-vol`) were added at
the same time; every one of those names used to be an uncapped singleton too — the mirror image of the hole.

## Gold diversifier + index look-through (2026-08-25, two owner decisions)
> **RETIRED AS A MANDATE (Mandate A, 2026-09-08): `AG_DIVERSIFIER_MIN` is now 0.** Bullion has no cash
> flow and no expected equity alpha, so a forced 5% sleeve is 5% that cannot contribute to beating SPY;
> measured live it was −5.0% over the two weeks to 2026-09-08, about half the total ballast drag. The
> CEILING (`AG_DIVERSIFIER_MAX` 10%) and every measurement helper are UNCHANGED, the injection code in
> `finalize-target.mjs` is unchanged and still gated on the floor, and gold remains fully holdable if the
> research picks it on merit. Restoring the sleeve is a one-constant change. The rationale below is kept
> because it is the argument you would need to re-read before doing that.

**Gold sleeve — `AG_DIVERSIFIER_MIN` 5% / `AG_DIVERSIFIER_MAX` 10%, vehicle GLDM.** The book's first
non-equity holding. Every other downside control here is either equity ballast or reactive: the defensive
floor buys staples and pharma, which still fall in a drawdown (~0.5-0.7 correlation to SPY), and the
drawdown breaker only acts once the book is already −8%. Gold's equity correlation is ~0 and typically
goes negative in exactly those episodes. Context: across BOTH accounts the household held zero commodity
exposure while ••••0741 was five names of one AI/compute bet at ~1.6× and ••••3900 was 40.7% megacap-tech.

It is placed by mandate, not by the model, because **the research cannot select it**: quality, growth and
catalyst are meaningless for bullion, so gold scores the "no data" 5.0 on three of five sleeves and tops
out at a 5.72 composite against a ~6.8 marginal finalist. `finalize-target.mjs` injects it structurally,
the way SPY is handed to the synthesis as ballast.

It has its **own floor**, not a share of the defensive one — gold's range/price (~0.47) fails the 0.42
equity vol gate, and loosening that gate to admit it would also re-admit LLY at 0.48, the bug fixed the
same morning. Exempt from the vol-scaled single-name cap (which would shrink the hedge hardest exactly
when volatility makes it useful) but bounded by its own ceiling so it never becomes the overflow sink.
Never a donor to the defensive floor. Never fabricated — an absent sleeve is reported. GDX is excluded on
purpose (an equity, with the beta this sleeve exists to avoid); SLV is far too volatile to be ballast.

**Look-through: reported, not enforced.** The cluster caps now bind on DIRECT weight. An index is a
different kind of holding from a single-name sector bet, and charging a broad-market diversifier against a
sector cap penalises diversification. The true direct/look-through/total split is still computed and
disclosed in the notes and on the Plan card — only what BINDS changed. The trade: at the 48% megacap cap,
direct can reach 48% with ~8-9pp more inside SPY/VTI, about 57% true. `LOOKTHROUGH_ENFORCE = true`
restores the v121 behaviour.

## Entry bands are derived from the verdict, not from the prose (2026-08-25)
`entryQuality` sizes a position — that is the v102 design and it is right. What it did NOT do was change
**when** the name is bought. The zone came from the model, and the v102 prompt (correctly) demands
*reachable* zones, so the model sets zones that BRACKET spot; the deploy planner's `above-entry` deferral
then never fires and a 3/10 entry executes at market exactly like a 9/10 one.

Measured on the 2026-08-25 run: **all 16 verdicts scored 2-5, ten of them exactly 3**, against a tape that
really was extended (25 of 60 universe names in the top quartile of their 52-week range; V/MA/KO/JNJ at
97-99% of theirs). Every entry zone still enclosed spot. Five new positions would have opened on one day.

`finalize-target.mjs` now computes the ceiling deterministically — `AG_ENTRY_Q_OK` 6 / `AG_ENTRY_Q_STEP`
1.5% per point / `AG_ENTRY_Q_MAX` 8% — and rewrites the zone, so a poor entry defers and parks instead of
buying. Guards: **bounded** (a deep zone reads as never-buy), the **idle-cash deadline still backstops it**
(delays a buy, never vetoes one), **never loosens** the model's own tighter zone, **defensive-floor names
are exempt** (parked weight goes to VTI at 100% equity beta — deferring ballast is backwards), and
**absent ≠ zero** (an unscored name keeps its zone rather than drawing the maximum haircut).

Read the distribution with care: ten identical scores means the LEVEL is informative and the RANKING is
not. Use it to judge the tape, never to rank which name has the better entry.

## The screening funnel — bench, cut, and the challenger quota (2026-08-25)
Six committed research cycles (2026-06-29 → 08-18) selected **14 distinct names in seven weeks**. Seven of
them appeared in five or more of six targets — SPY/GOOGL/NVDA/JPM in **all six**. The apparent variety at
the tail (MA, VTI, AAPL, UNH, one appearance each) was mostly the 08-05→08-12 churn incident, not discovery.

**This was neither proof the screen worked nor proof it was broken, and that is the actual problem.** A
landslide tells you nothing when one name is on the ballot: "these are the best names available" and "these
were the only names shown" produce identical evidence. Three narrowing steps all pulled the same way:

| step | what it was | why it biased |
|---|---|---|
| bench | `leaders.mjs`, 19 names | 16 of 19 megacap or large-growth |
| composite | m .22 · q .24 · g .22 · c .14 · v .18 | momentum+growth **0.44** vs valuation **0.18** — a cheap stable name cannot out-rank an expensive fast one |
| cut | top 10, max 2/sector | the sector cap was the *only* diversity rule |

Widening any one alone got absorbed by the other two — a 2.4× wider universe moved **2 of 10** finalist
slots. The accumulated cost was concentration nobody chose: on 2026-08-24 the book was **46.0%** one
AI/big-tech bet (37.5% direct + 8.5% inside SPY/VTI) against a 48% ceiling, and **2.9%** defensive against
the 15% floor. No individual pick was wrong; the total was never a decision.

**The fix widens what is EVALUATED, never what is HELD.** Turnover is expensive here (short-term rates) and
a stable core of good names is a legitimate outcome for this mandate — the churn governor exists precisely
to protect it. So:
- **`producer/research-universe.mjs`** — a wide screening bench (137 names / 20 sectors) with a
  sector-balanced `universeSlice(n)`. `leaders.mjs` is untouched and keeps its own job (the consumer's
  Plan-page bench, quoted every run). The Routine reads this instead — PRODUCER.md step 7.2.
- **`producer/finalists.mjs`** — the cut goes **10 → 16**, and **5 of those 16 slots are RESERVED** for
  names in neither the current book nor the prior target (`CHALLENGER_SLOTS`). Challengers share the same
  per-sector budget, so five of them from one sector can't trade one concentration for another. If too few
  non-incumbents qualify, the slots **backfill on merit** rather than shrinking the cut, and the shortfall
  is reported. On the live ranking this took fresh names reaching adversarial verify from **1/10 to 7/16**
  and sector coverage from 7 to 11 — **with every previous finalist still in the set**.
- **Allocation is 10-12 names** (7-9 before v124, then 12-15 to make room for the defensive floor, now
  **10-12 under Mandate A** — the floor is gone and conviction has to be expressible: 14 names at ~7%
  each is a closet index, and this account is paid to differ from the benchmark. Floor weight ~6%.

Nothing here buys or sells anything. The adversarial verify, the incumbency framing ("displace an incumbent
only when MATERIALLY stronger"), the 14-day min-hold and the re-entry cooldown all still decide what trades.
The point is to make the incumbents' win **falsifiable**: if the seven are genuinely best they keep winning
and that now means something; if they are not, it surfaces cheaply.

**Universe size has a hard arithmetic ceiling — do not pad it.** The sleeve prompts fall back to "score 5.0,
no data" for a name they cannot fetch, and such a name's composite tops out at `0.82×5 + 0.18×9` = **5.72**
against a marginal finalist around **6.5-6.9**. It is *arithmetically incapable* of clearing the cut, so
extra names beyond what can be scored only thin each sleeve's attention. Valuation is free at any size
(pure code over px/pe/hi/lo); momentum is Robinhood-batched and cheap; **quality/growth/catalyst are the
constraint at Alpha Vantage's 25/day free cap**. Hence the default slice of 60. To go meaningfully wider,
feed fundamentals in via `args` — the pattern the flow sleeve already uses, and `extfund.mjs` already
normalizes Finnhub/FMP into the same COMPANY_OVERVIEW shape (quotas ~250/day and 60/min vs AV's 25/day).
**That work is not done.**

## Defensive floor — the book's only FLOOR (v124)
Every risk control above is a **ceiling**. Until v124 there was no floor of any kind, and that asymmetry was
the gap: the caps stop the book over-owning the AI complex, but **nothing ever made it own a stabilizer**.
The only downturn responses that existed were reactive and cash-based — the drawdown breaker pauses buying at
−8% and raises cash at −12%, i.e. *after* the book is already down, and regime pacing only slows deployment.
Neither rotates. So a target could legitimately hold 0% staples, 0% utilities and 0% healthcare in perpetuity
and the composite would never object: momentum + growth carry **0.44** of the weight against valuation's
**0.18**, so an expensive fast name structurally outranks a cheap stable one.

> **RETIRED AS A MANDATE (Mandate A, 2026-09-08): `AG_DEFENSIVE_MIN` is now 0.** The reasoning that
> built this floor was sound for a capital-preservation book and is the wrong trade for a beat-SPY one:
> SPY itself carries ~9% defensive weight, so a book forced to 15% is structurally SHORT the benchmark's
> growth names by ~6pp before it picks a single stock. Measured on the live book (JNJ 8% + KO 7%) it cost
> **−0.54pp in two weeks with zero realized protective benefit**, against a breaker that has never fired
> (deepest drawdown ever recorded: −3.47%). **The measurement survives** — `isDefensive`,
> `defensiveExposure` and `target.defensive` all still compute, exactly as `LOOKTHROUGH_ENFORCE=false`
> kept look-through measured after it stopped binding. Defensive names remain fully eligible on merit.
> What replaces it as downside control: the **relative** drawdown breaker (below) and the **correlation
> cluster caps**, which were NOT loosened. Restoring the floor is one constant. The vol-gate rationale
> below still governs what would COUNT if it were restored, and is kept for that reason.

**`AG_DEFENSIVE_MIN` = 15% of book** (owner-set mandate dial, ••••3900 only), enforced in
`riskweights.mjs` and applied by `finalize-target.mjs` — the same "workflow proposes, this disposes" contract
the caps use. The synthesis prompt *asks* for defensive weight; this is the **guarantee**.

- **What counts.** Cluster membership (`staples · utilities · telecom · reits · health-svc · pharma · low-vol`)
  names the candidate set; a **vol gate** makes it honest. A name must also trade no wilder than a normal
  large-cap (`DEFENSIVE_MAX_VOL` = 0.42 range/price, the same reference the vol-scaled caps use). **LLY is the
  case that matters**: GICS healthcare, in the `pharma` cluster, but a ~0.54 range — counting it as ballast
  would let the floor be satisfied by exactly the kind of position it exists to offset.
- **Index sleeves count only partially**, through `LOOKTHROUGH`, so a big SPY core cannot satisfy the floor on
  its own (~10% of the sleeve is defensive). Those fractions are deliberately rounded **down** — under-crediting
  the index makes the floor demand more explicit ballast, which is the safe direction to be wrong in.
- **It moves weight, it never creates it.** Donors are the non-defensive, non-index names, floored at
  `FLOOR_PCT`. The index sleeve is deliberately **not** a donor: it carries defensive look-through itself, so
  trimming it would partly undo the top-up being made.
- **It never breaches a ceiling.** The floor runs *after* the cluster caps, and receiver capacity is pooled
  **per cluster** — two staples names each see the whole staples headroom, so summing their name-room would
  overshoot the 25% cap.
- **It never fabricates a holding.** If the allocation contains no qualifying defensive name, the shortfall is
  **reported** (`target.defensive.shortfall`, a `DEFENSIVE SHORTFALL:` note in `method`, and the Plan tab's
  Guardrails row) — never invented. That failure mode points at the real fix: the **universe** the research was
  shown. The fallback universe in `.claude/workflows/agentic-research.js` previously contained zero utilities,
  zero REITs, zero telecom and one staples-ish name, so "hold some ballast" was not an answer the process could
  physically give. A defensive block is now carried there, and **any fresh `args.universe` must carry one too**.

Measured against the live 2026-08-18 target, the book was **2.4% defensive** (all of it look-through from
SPY/VTI; zero explicit) against a 15% floor. Set `defensiveMin: 0` to disable the floor entirely — that
restores pre-v124 behaviour exactly.

## Decision ledger — the account's own track record (v93)
Every owner-confirmed deploy/rebalance is appended to **`producer/agentic-decisions.json`** (`makeDecision`
in `agentic-ledger.mjs`: `{date, kind, trades:[{sym,side,dollars,priceAt,drivers}], spyAt, rationale}`). **Always pass
`target` (the committed `agentic-target.json`)** — `makeDecision` stamps each BUY leg with that name's
`drivers`, which is what the sleeve attribution below measures. It must be stamped AT DECISION TIME: a leg
looked up later against whatever target is current would be attributed to a thesis that did not pick it, so
legs written without it are excluded from attribution rather than reconstructed. `build-data.mjs`
grades each vs live quotes + SPY (dollar-weighted contribution, alpha, ahead/behind/open) and attaches it as
`data.agentic.decisions` for the consumer's **🧾 Rebalance Log** card — so we learn whether each allocation call
actually worked, the same way the picks screen grades its Track Record. **When you place a confirmed rebalance,
append the record** (record `spyAt` = SPY's price at decision time so alpha can be graded).

## Momentum-off paper shadow (2026-11-17, owner-approved) — PAPER ONLY
Sleeve attribution cannot say whether momentum earns its 22%: `drivers` tags a buy with every sleeve that
scored ≥7, and 34 of the first 37 momentum-tagged buys also carried quality, so the tag is not a separate
allocation. `producer/momentum-shadow.mjs` runs the test that can. At every research refresh,
`finalize-target.mjs --write` appends one frozen cohort to **`momentumShadow` inside `agentic-target.json`**
(carried forward from the committed file, so the Routine's "commit only the target" step persists it; it is
outside `targetIdentity`) from the same
`ranking` the live composite used: `live` = top 10 single names by the live composite, `noMomentum` = top 10
with momentum weight 0 and the other sleeves renormalized (index vehicles excluded from both; equal weight;
refresh price). `gradeShadow(ledger, quotes, asOf)` marks both baskets; the number that matters is
`noMomentum − live`. Rules: a cohort is never edited or replaced; fewer than `SHADOW_MIN_COHORTS` (4) graded
cohorts is `thin` and is **not a finding**; it isolates composite SELECTION only (no verify, no allocator
sizing). **Nothing reads `momentumShadow` for allocation** — `FACTOR_WEIGHTS` changes only on an owner decision
after the shadow has enough cohorts. A shadow failure logs a warning and never blocks the target write.

## Tax & regulation rules the rebalancer MUST follow
1. **Minimize realized gains.** All lots opened 2026-06-29 are **short-term until ~2026-06-30** of the next
   year (taxed as ordinary income). Prefer **cash-flow rebalancing** — steer new deposits/dividends into
   underweight names (no sale) — and only **trim** when a name is materially over target (drift > trigger).
2. **Wash-sale guard.** Never realize a loss and rebuy the same (or substantially identical) security within
   **30 days** either side. Check recent orders (`get_equity_orders`) / `get_realized_pnl` before any loss sale
   or any rebuy of a recently-sold loser.
3. **Settlement / day trades (v98).** Limited margin settles instantly, so a rebalance completes in one
   session: still **sequence sells before buys** (proceeds are spendable on FILL, not on placement), but
   there's no T+1 wait and no freeriding rule to trip. What replaced it is **PDT** — never sell a name
   this account bought earlier the same day; that's the one way an hourly executor could walk into the
   4-day-trades-in-5-days restriction on a sub-$25k book. The planner enforces this; the executor must
   supply it live (step 3c below).
4. **Drift band, not daily churn.** Only rebalance a name when |drift| ≥ `driftTriggerPp` (5pp) or a
   stop/target/earnings level triggers — turnover is tax drag.
5. **Prefer long-term lots** for any necessary trim once lots age past 1 year. **TLH is formalized (v96):**
   losses sell first on every ticket, and standalone harvests fire at ≥ max($200, 10% of cost) — raised from
   $75/5% on 2026-09-08 because a harvest sells the WHOLE position and the wash guard then blocks the rebuy
   for 30 days, which at the old floor was a de-facto −5% hard stop with a forced month out of a name the
   research still wanted; the ~$19 of tax saved on a $75 loss does not pay for that. See the
   planner's TLH + cross-account wash rules above.

## Fundamentals cache — SEC-only (2026-12-03; owner: Alpha Vantage and FMP removed for licensing reasons, Dec 2 2026; "Remove from live too", Dec 3)
- **Agentic research data sources are Robinhood + SEC filings only.** Ladder: Robinhood `get_financials` → the fundamentals cache (`args.fundamentals`, SEC-sourced) → Robinhood SEC tools (`get_sec_filing_index` → newest 10-Q/10-K or earnings 8-K with `has_content` true → `get_sec_filing` / `get_sec_filing_facts`) → else `missing` with a note starting `STALE FEED:` naming the sources tried. Missing stays missing — never a neutral or default value. The sleeve and retry prompts say: "Do not call any Alpha Vantage or FMP tool, even if loaded (owner licensing decision, Dec 2 2026)." The stale-feed retry agent uses SEC tools only. No window (120d), rubric or standard changed.
- `producer/fundamentals-cache.json` holds public quarterly figures only (revenue, net income, cash flow, debt, equity; each row has `source` and `periodEnd`). Never account data. Older rows from FMP / Alpha Vantage may remain (nothing was deleted); research IGNORES them (`isRemovedSource`: evidence falls back to the next older SEC-sourced quarter, else the ticker is treated as uncached); purging them needs Jack's separate approval; they are no longer refreshed and new FMP/AV raw files are rejected by `--ingest`.
- **Who fills it now (Dec 24 2026):** the SEC cache publisher, with Claude's no-ping merge, per `docs/sec-refresh.md`. HISTORICAL, off since its Dec 18 run: a daily "Fundamentals fill · Agentic" task: `fundamentals-fill.mjs --plan` prints one list `sec[]` (tickers needing a newer quarter; held/prior names first, then oldest data; funds SPY/VTI/VOO/IVV/SCHD/GLDM/QQQ/DIA/IWM are excluded) → fetch each via Robinhood SEC tools into `<raw dir>/<TICKER>.sec.json` → `--ingest` → commit only the cache file. The scheduled-task prompt is server-side: it must be updated to this plan shape (no `fmp[]`, no AV step).
- The research workflow takes `args.fundamentals` + `args.asOf`. A name with a cached quarter **inside the same 120-day window** goes to the QUALITY and GROWTH sleeves as "CACHED FILINGS" (cite source + periodEnd) and skips the stale-feed retry.
- **Report-date rule (Jack, Dec 24 2026): a company's numbers count as current until its next report is due.** Once it has reported, the 120-day limit applies again, so a late feed like NVIDIA's on Dec 1 is still caught. Quality and growth evidence only. A quarter more than 120 days old counts when all three hold: the company's next unreported date in Robinhood is the run date or later; exactly one reported result (`eps.actual` not null) is dated after that quarter's end; the quarter is at most 160 days old. If the dates are missing or unclear, or do not reach back to a report on or before the quarter's end, the 120 days decide alone.
  - Input: `args.reportDates` = `{SYM:{reported:[dates], next:"date"}}` from Robinhood `get_earnings_results`, only for the stocks that `node producer/fundamentals-fill.mjs --report-dates --universe A,B,C --asof YYYY-MM-DD` lists as `needed`. The workflow returns the dates and `finalize-target.mjs` judges by those same ones; it prints `REPORT_DATE_RULE:` and saves `research.reportDateRule`. With no dates every result is the one the 120 days give.
  - One function, `quarterStillCurrent` in `fundamentals-cache.mjs`, copied by hand into the workflow; `agentic-cache-proof.test.mjs` checks that the two agree. The 15% limit, the held-or-listed block and the 14-day and 30-day windows are unchanged.

### One-time owner override of the stale-share hold (2026-12-03)
- `node producer/finalize-target.mjs <file> … --owner-override-stale "<note>"` waives ONLY the ">15% of the non-fund universe is STALE FEED" clause of `staleFeedGate`. A held or prior-target name that is STALE FEED **still blocks**. It never defaults on, is owner-approved and **one-time** (Jack, Dec 3 2026: "One-time run past the hold"); the next run must not pass the flag unless Jack approves again.
- When used it prints `STALE_OVERRIDE: <pct>% stale (<tickers>) — owner-approved one-time run` and writes `research.ownerOverride = {asOf, note, waived:"stale-share", staleShare, staleTickers}` into the target.

## Weekly job — wired into the existing producer (no separate trigger)
Rather than a new scheduled trigger, the weekly refresh is **step 7 of the producer** (`PRODUCER.md`),
which runs on the existing durable triggers. It's **best-effort, post-publish, weekly-gated** — it can
never disturb the daily `data.json` publish (same isolation as the watchlist syncs). Each FETCH_ALL run:

1. `node producer/agentic-due.mjs` → `AGENTIC_DUE` (target ≥ 7d old / missing) or `AGENTIC_NOT_DUE`
   (skip; ~zero cost). The gate keys off `agentic-target.json`'s `asOf`, so it fires ~once a week and
   self-heals if a run is missed.
2. On DUE: assemble a fresh universe — **`node producer/research-universe.mjs --symbols --max 60` ∪ the
   ••••3900 holdings, and nothing else** (2026-08-25). NOT `leaders.mjs` (that is the consumer's Plan-page
   bench, 19 names / 16 megacap — screening it produced 14 distinct names in seven weeks), and NOT the
   Daily Picks (20% social — self-directed only). Use `research-universe.mjs`'s sector labels rather than
   Robinhood's, since `sec` is the co-movement budget behind the max-2-per-sector finalist rule.
   Run the **`agentic-research`** workflow (`args:{universe, book, held, priorTarget, flow, polClusters}` —
   `held`+`priorTarget` are NOT optional: they are the churn governor AND they drive the challenger quota),
   then pipe the **WHOLE return** through **`finalize-target.mjs`** — not just `.allocation`, because its
   `ranking` array carries the px/hi/lo that both the defensive vol gate and the verdict-derived entry
   bands need — and commit + push `agentic-target.json`.
   While reviewing catalysts, add any newly-confirmed dated policy event to **`producer/policy.json`**
   (schema + rules in `policy.mjs`; high-impact entries need a source URL) and commit it in the same change.
3. Compute drift vs the new target, apply the **Tax & regulation rules** above, and **`PushNotification`
   the owner a rebalance proposal** — placing nothing (alert, then the owner's confirm).

Because the producer's trigger prompt is "follow `producer/PRODUCER.md` exactly", this needs **no web-UI
change** — the existing schedule picks it up. (If a live trigger uses an older prompt that doesn't defer to
PRODUCER.md, re-paste the prompt in `SCHEDULING.md` once.)

**On demand (any session):** just ask to "rebalance" — same flow in one go: run the `agentic-research`
workflow → pipe its `allocation` through **`finalize-target.mjs`** (risk-caps enforced) → commit the new
`agentic-target.json` → build the ticket with **`agentic-deploy.mjs`** (earnings/gap/wash-sale deferrals) →
propose it for confirmation. On confirm + place, **append the decision** to `agentic-decisions.json`
(`makeDecision`, with `spyAt` **and `target`** — the target supplies each buy leg's `drivers` for sleeve
attribution) so the Rebalance Log can grade it.

## Book-level drawdown breaker (v121)
The only guard here that looks at the WHOLE book — everything else (stops, entry bands, min-hold) is
name-scoped. `drawdown.mjs` reads the recorded, **deposit-adjusted** equity series; `build-data.mjs`
publishes it as `data.agentic.drawdown` and `agentic-exec-gate.mjs` feeds it to the planner.

**RELATIVE TO SPY since Mandate A (2026-09-08).** v121 measured the book against its own peak. That was a
tail guard on a ~0.65-beta book and never fired. Mandate A takes beta to ~1.0-1.1, where an absolute −8%
fires in an ordinary correction and the −12% tier would **raise 20% cash into the hole** — selling the
bottom of a routine pullback and sitting out the rebound. That is market timing wearing a risk-control
costume, and the mandate forbids it. The question is not "is the book down?" but **"is the book down more
than the market?"** A market-wide fall is beta a beat-SPY book is paid to carry; a fall the market did not
share is the model failing, and only that is acted on.

| tier | trips at | what changes |
|---|---|---|
| `soft` | ≤ **−5pp** behind the benchmark since the book's own peak | Every new buy defers with reason `drawdown`. Deferred dollars stay in **cash — not parked in VTI** (the placeholder is 100% equity beta, so parking "the market is falling" money there is backwards). The idle-cash deadline is paused; its clock keeps running. |
| `hard` | ≤ **−8pp** relative | Soft, plus `drawdown-raise` sells lifting cash to **20% of book, losses first**. |
| backstop | ≤ **−20% absolute**, whatever the market did | `hard`. A purely relative breaker would let the book fall indefinitely so long as SPY fell with it; this is deep enough that no ordinary correction reaches it, so it cannot smuggle the old behaviour back in. |
| clear | back **above −3pp** | Not at −5pp: the gap is hysteresis, or the breaker chatters and redeploys into what it just refused. |

**The benchmark must be FRESH or it is not used.** `data.hist.day` goes stale PER SYMBOL, and a stale SPY
series reads as "the market did not move" — which turns every market-wide fall into an apparent
idiosyncratic one and trips the breaker on exactly the case it exists to ignore. A bench more than
`DD_BENCH_STALE_DAYS` (5) behind the book's last recorded point is **refused**, and the module falls back
to the absolute backstop alone (`basis: 'absolute-only'`). `agentic-exec-gate.mjs` passes
`data.hist.day.SPY`; the result carries `dd`, `ddBench`, `relDd` and `basis` so the card can show the
comparison rather than a bare number.

Load-bearing details: **sells, exits and TLH are never blocked** — de-risking must always be possible.
The breaker does **not** override the PDT day-trade guard or the 14-day min-hold; it warns when the cash
floor cannot be reached rather than forcing past them. It **fails open** below 5 recorded points (the
equity series cannot be backfilled, so a young account is thin by definition, and a breaker that stopped
on thin data would freeze a new book forever). Tier CHANGES — including recoveries — are pushed to the
owner by `alerts.mjs` through the normal producer push path, so the executor should not re-push them.

## The executor — the self-driving loop (v96)

> **PRE-AUTH (none active).** To pre-approve one above-cap ticket without a chat round trip, replace this
> block with: PRE-AUTH &lt;YYYY-MM-DD&gt; — ticket &lt;id or "next EXEC_PROPOSE"&gt;, max turnover $N, expires
> &lt;date&gt;, guard: applies only if `agentic-target.json` asOf ≥ &lt;date&gt;. Spent once; the executor deletes
> it after execution and notes the id.

A **separate scheduled Claude session** (hourly during market hours — cron `20 14-20 * * 1-5` UTC, its own
trigger, NOT the data producer) that keeps ••••3900 on target without the owner having to notice drift.
Cheap by construction: every run starts with the deterministic gate and exits immediately when idle.

**Why the executor is a fresh session per fire (2026-09-02).** It is stateless by design — every run does a
`git checkout -f` from `origin/main`, and all the state it carries lives in the three committed files
(`agentic-pending.json` / `agentic-decisions.json` / `agentic-parked.json`), so a resumed conversation adds
nothing but cost. From 08-10 it was bound to ONE persistent session, and that accumulated **128M cached
tokens / ~$74 over ~115 mostly-idle fires** — the gate prints `EXEC_IDLE` and stops on nearly every pass,
yet each fire re-loaded the whole conversation. Worse, a persistent session can get *stuck*: this one sat
blocked in a "needs input" state over a question about a **different** Routine, which is exactly the
chat back-and-forth the owner was seeing. And a persistent-bound Routine **cannot use completion push notifications**
(the API rejects them), which is why "say what failed" always turned into a chat message the owner had to
go and read. Fresh-session-per-fire fixes all three. **Status 2026-09-02:** the replacement trigger exists ("Agentic executor
(••••3900 rebalancer) — fresh session") but is DISABLED until the owner attaches Robinhood to it in the
claude.ai Routine UI, enables it, and disables the persistent one — the API cannot attach connectors.

**Runbook (the trigger prompt is: "follow AGENTIC.md §executor exactly"):**
1. `node producer/agentic-exec-gate.mjs` → mode. **`EXEC_IDLE` (exit 30) → stop, ~zero cost.** Otherwise
   `producer/raw/agentic-plan.json` holds the plan/ticket. The gate handles: kill switch, market hours,
   stale/missing snapshot (trading **fails safe**), in-flight ticket sequencing, and dust plans (< $25).
   **Not re-nagging an outstanding proposal is the in-flight branch's `await-confirm` idle** — a ticket
   still sitting in `proposed` owns the run and the gate never reaches the planner, so it cannot propose
   again. (There used to be a second planHash comparison at the bottom for this; it was unreachable and
   was deleted 2026-09-02.)
2. **`EXEC_PROPOSE`** — write the ticket (`makeTicket`, status `proposed`) to `producer/agentic-pending.json`,
   commit + push to `main`, and PushNotification the owner a summary (sells → buys, turnover, est
   ST tax net) **naming both confirm paths**. Place nothing. Confirming is either
   `node producer/agentic-confirm.mjs <id> --commit` (the one-command path — moves `proposed → confirmed`
   through `advanceTicket`, writes the file and pushes it) or telling any Claude session
   "confirm the pending rebalance". Either way the next executor pass places it.

   > **ALWAYS build the ticket with `makeTicket` — never hand-write it (v126).** Since v126 the ticket
   > carries `blockedSells` and `warnings` alongside the legs: the sells the planner WANTED to make and
   > the guard that stopped each (min-hold / PDT), with the unlock date. `raw/agentic-plan.json` is wiped
   > every run, so the ticket is the only thing that carries them to the Plan tab's "💸 Sells held back"
   > list. Hand-writing a ticket, or copying only `legs`, silently reverts the 08-25 failure mode: a
   > deposit-funded, buys-only ticket with the suppressed exits explained nowhere, which reads to the
   > owner as the sells having failed. `advanceTicket` spreads the whole ticket, so every later
   > transition preserves them for free — only a hand-built one loses them.
   > **When the push summary's sell leg is empty but `blockedSells` is not, SAY SO in the notification**
   > ("2 sells held by the min-hold to Aug 26"). A buys-only ticket arriving right after a deposit is the
   > exact shape that looks broken.
3. **`EXEC_AUTO` / `EXEC_TRADE`** — live pre-checks, then place:
   a. Re-fetch the account (`get_portfolio`/`get_equity_positions`) + fresh quotes; abort if the book moved
      > 5% from the plan's basis (re-plan next pass). **Also check the buys against live `buying_power`,
      and STOP if a `PLANNER BUG` warning is on the plan** — the 5% test compares BOOK value, which barely
      moves when cash converts to equity, so it cannot see a funding gap (2026-08-26 near-miss: a −0.07%
      book move alongside a stale $1,380 plan against $23.75 of real cash). Buying power is the check that
      actually catches it, and on 2026-08-28 it did: a $26.94 buy against $0.90. Placing anyway just earns
      a broker rejection; report the gap instead and leave the ticket alone.
   b. `get_earnings_calendar` for the buy names — drop any reporting ≤ 7d (the gate's plan has no earnings
      map; this is where the blackout is enforced).
   c. `get_equity_orders` on **••••3900** for today (**PDT guard, v98**) and on the **margin** account
      (…0741) over a 30-day window. Today's ••••3900 fills feed `accountActivity` — **drop any sell of a
      name bought earlier today** (a day trade; this book is under $25k), and **overlay them onto the
      gate's ledger-derived buy/sell dates** (2026-08-12 churn governor: the gate already passed
      `{SYM:{lastBuyDate,lastSellDate}}` from `agentic-decisions.json`; your live fills cover anything
      placed since its last append). **Do NOT re-apply a per-name 14-day test to the sells.** Since 2026-09-09 the
      min-hold is PER LOT: the planner has already sized every sell to the shares held OUTSIDE the
      window, and a partial sell of a name with a recent top-up is legitimate (the row carries
      `partial:true`, and the locked remainder is in `blockedSells` with its unlock date). Re-blocking
      it by name would re-freeze exactly the lots the planner just freed — the $200 SPY top-up that
      locked a $2,265 position. The only per-name sell test that survives here is the PDT one above: a
      name bought TODAY is dropped, because FINRA counts a day trade per security. A BUY of a name sold
      <14d ago is still dropped on the re-entry cooldown as before — unless the plan explicitly carries
      the business-broken drop or deep-loss override. A recent margin-account buy of
      the same symbol kills a harvest (keep exits, flag `washRisk`). The gate can see neither, so this is
      the only place both are enforced. **Also (v105): `get_pnl_trade_history` on the margin account
      (…0741, span `month`) — drop any BUY of a name that account realized a LOSS on within 30 days**
      (cross-account wash; keep the target weight, defer like the gate's own wash deferral). **Owner
      waiver (2026-11-10): a name in `WASH_WAIVED` (`agentic-deploy.mjs`, currently NVDA) is exempt from
      this live check too — do not drop or defer its buy for a wash-sale reason.** The
      snapshot's merged ledger covers losses up to the last producer run; this live call covers a loss
      the owner books between that run and this executor pass — the exact gap that let a Jul-29 NVDA
      loss in ••••0741 get partially disallowed by an Aug-11 agentic rebuy.
   d. Place **sells first** (losses first, then smallest gain), **confirm they FILL**, then place the buys
      — instant settlement makes the proceeds spendable on fill, so the whole ticket goes in one session.
      Fractional **dollar-market** orders via `review_equity_order → place_equity_order`, regular hours.
      If a sell is still pending, leave the ticket at `sells-placed`; the next pass places the rest.
      **A sell carrying `partial:true` is a per-lot min-hold split (2026-09-09): place it for the dollars
      on the row — that is already only the shares held outside the window — and say "partial" in the
      push, naming the locked remainder's unlock date from the matching `blockedSells` entry. Placing the
      FULL position there would sell shares the guard is holding.**
   e. Advance the ticket (`advanceTicket` → `sells-placed`, then `buys-placed`/`done`), **append the
      decision** to `agentic-decisions.json`, commit + push both files,

      > **`makeDecision` takes `spyAt` AND `target`. Both. Every time.**
      > `target` is the committed `agentic-target.json` — and the exec gate already hands it to you:
      > `producer/raw/agentic-plan.json` carries it as `target`, so pass that straight through. It
      > stamps each BUY leg with the name's `drivers[]`, which is the only input the Rebalance Log's
      > sleeve attribution has. **Omit it and that rebalance is invisible to attribution permanently** —
      > the stamp is decision-time only and cannot be backfilled, because a leg matched against a later
      > target would be credited to a thesis that did not pick it. Nothing errors when it is missing;
      > `makeDecision` logs a loud warning instead, so check the run output.
      > (The executor Routine's own prompt predates this and says only "with `spyAt`". **This runbook
      > wins**, exactly as that prompt instructs. The old claim here — that the prompt "cannot be edited"
      > because the Routine was bound to a persistent session — is **wrong as of 2026-09-02**: the trigger
      > was updated on 08-31, and since 09-02 it is a fresh-session Routine, so `update_trigger` edits its
      > prompt in place like any other. The code-level guards stay anyway, as belt and braces: the gate
      > writes `target` into `raw/agentic-plan.json`, and `makeDecision` warns loudly when either `target`
      > or a positive `spyAt` is missing. Prefer a code guard to prompt wording for anything load-bearing —
      > prompts are server-side and drift out of sight of this repo.)

      **Also stamp `completedAt` (ISO, the last fill's timestamp) on the ticket when you close it.**
      The gate reads it to refuse re-planning against a snapshot that predates those fills. Caught live
      2026-08-25: minutes after a $1,380 ticket filled, the next pass printed `EXEC_AUTO` for the
      IDENTICAL $1,380 plan — the producer had not republished, so the snapshot still showed pre-trade
      cash (live cash was $23.75). **The 5%-book-move abort does NOT catch this**: converting cash to
      equity barely moves book value (-0.07% in that case) while deployable cash collapses, so the check
      that guards against a moving market is blind to a ticket you just executed. Without the stamp the
      gate falls back to a coarse "closed today" test — that only costs idle passes, never a bad trade.

      PushNotification the fill report.
   f. **PARKING LEDGER (v102) — do not skip this.** If the plan carried a `parking.parked` leg (a buy
      flagged `parked: true`) or a `parking.released` leg (`kind: 'park-release'`), rewrite
      **`producer/agentic-parked.json`** from the plan's `parking.after` once those orders FILL, and
      commit + push it alongside the other two files. This is the **third and only other committable
      file** for the executor — `data.json` stays off-limits, and `raw/` is wiped every run, so this
      committed file is the sole system of record for the waiting ground. **Skipping it silently breaks
      the mechanism**: the ledger would read $0 while the vehicle is actually held, so the next pass
      sees an unexplained position, can't release it to fund a cleared name, and — because the
      off-target-exit exemption keys off the SAME `parkVehicle` — would leave real money stranded in a
      placeholder nothing knows about. Set `dollars`, `forNames` (the deferred names it stands in for),
      and `since` (first park date); append a `{date, action, dollars, forNames}` row to `history`.
4. **`EXEC_BUYS`** — a carried buy leg (a ticket whose sells were placed on an earlier pass, or one written
   under the pre-v98 two-leg model, **or — since 2026-11-04 — a ticket left at `sells-placed` with
   unplaced `buysNow` because a pass's buys were refused**; place `buysT1` + `buysNow`, checking
   `get_equity_orders` first so nothing already queued is placed twice). If a buy is refused by a
   session permission check (not a broker reject), push the owner AT ONCE: "Buys blocked — reply
   'place the buys' in Claude to place META $x / VTI $y", and leave the ticket at `sells-placed`; the
   next pass retries, and after TICKET_STALE_DAYS it re-plans instead. Never let a refused leg sit silently: verify buying power actually covers it, place the orders, advance to
   `buys-placed` → `done`, append/extend the ledger record, commit + push, push the report.
5. Never gate or touch the data producer's publish. On ANY placement error: stop, leave the ticket state
   as-is (idempotent — the next pass re-checks open orders via `get_equity_orders` before re-placing),
   and push a failure note instead of improvising.

**Files the executor may commit — the complete list:** `producer/agentic-pending.json` (the ticket),
`producer/agentic-decisions.json` (the graded ledger), and — since v102 — `producer/agentic-parked.json`
(the waiting ground). Nothing else, and **never `data.json`**: the producer owns that file, and the
executor writing it would race the publish. Any executor state must therefore live in one of these three.

## The churn governor (2026-08-12)
Added after a real 48-hour whipsaw: the 08-05 target dropped GE/LLY/AMZN/MSFT (all exited 08-10, buying
AAPL/UNH/V), then the 08-11 target re-included the four and dropped the three (all reversed 08-12) — a
near-total book flip with every leg short-term taxable, driven by nothing but two weekly research runs
disagreeing at the margin. The research is memoryless and the planner executed the full delta; neither
priced the cost of changing its mind. Four rules now stand between a target refresh and the trades:

- **Two-strike phase-out** (`finalize-target.mjs`): a held name dropped by ONE refresh is retained at its
  prior weight (`phaseOut:true` — zero trades; the planner holds it but never adds). **Exception (2026-11-02):** a
  phase-out name at/below its target stop exits now — the stop break counts as the second strike. Dropped by TWO
  consecutive refreshes → a real off-target exit. An explicit `businessOk:false`/`avoid` verdict skips the
  grace period (`target.dropped`, reason `business-broken`).
- **Min-hold** (`agentic-deploy.mjs`, 14d): a name bought inside the window is not exited or trimmed.
  Overrides: business-broken drop, a position down ≥10% (risk control outranks churn control), TLH
  harvests and park-releases (own floors/purpose). Day 0 remains the harder PDT day-trade block.
- **Re-entry cooldown** (14d): a name this account sold inside the window is not rebought; the weight
  waits in cash until the window clears. (The wash-sale ledger already blocks
  loss-sale rebuys 30d — this covers gain-sells, which is what the 08-10 exits were.)
- **Dust floor** ($25): no more $1.80 orders.

The research workflow is also handed the current book + prior target (`args.held` / `args.priorTarget`)
and told the current book is the null hypothesis — the deterministic layer is the backstop, but the
cheapest churn is the churn never proposed. As the book grows, these same rules scale: the toll is
proportional (ST tax + spread on every flipped dollar), so what was a ~$240 annoyance at $10k becomes
real money at $100k — which is why the governor is code, not prose.

## Entry discipline, the idle-cash deadline, and the waiting ground (v102)
Three linked rules the planner enforces, all added 2026-08-11 after a live re-verification exposed them:

- **Symmetric entry band.** A buy defers only when price is more than `ENTRY_TOLERANCE_PCT` (2.5%) *below*
  the entry floor or more than `ENTRY_PREMIUM_PCT` (2.0%) *above* the ceiling. Previously there was no
  tolerance (a 0.2% miss parked a whole position) and no upper bound at all, so a target whose zones were
  set deliberately below spot would have been bought straight through. `below-stop` is deliberately **not**
  banded — at/below the stop is the genuine thesis-broken signal and stays absolute.
- **Zones expire.** Past `ENTRY_ZONE_STALE_DAYS` (7 days from `target.asOf`) the bands go advisory and are
  skipped. Zones are written against the prices of the day the research ran; when most of the target reads
  "out of band" at once, the guard is measuring its own staleness, not the companies.
- **The waiting ground (`PARK_VEHICLE` = VTI) — RELEASE-ONLY since 2026-12-11.** ACTIVE RULE: deferred
  dollars wait in cash (the high-yield sweep); `PARK_DATED_REASONS` is empty, so the planner writes no
  new park leg. What follows describes the VTI still held from earlier parks, which is only ever
  released. The releasable pool is the ledger's dollars **capped at what the VTI position is worth**
  (`parkedNow = min(ledger, held value)`), so a release can never ask for more shares than exist and the
  pool reads zero once the last share is sold. Ledger reconciled against the broker 2026-12-11: it read
  $940.85 for 3.344387 sh worth $1,164.82 (lot cost $1,217.04) — 0.817769 sh were a former target stake
  that left the ledger on 2026-08-18, and releases had been booked at proceeds rather than lot cost.
  HISTORICAL design: deferred dollars were parked in a broad-market placeholder
  rather than left in cash, and released to fund each name as it clears. VTI rather than SPY so the
  placeholder is visibly separate from the target's SPY ballast (and the two aren't substantially identical
  for wash-sale purposes); not QQQ, which would concentrate into the capped megacap-tech cluster. The
  vehicle is **exempt from off-target exits** — it is absent from the target by design, and without the
  exemption the orphan rule would sell it every pass while parking rebuilt it. Releases are taxable ST
  sales: floored at `PARK_MIN` ($100), sized to the actual shortfall, PDT-guarded, losses-first ordered.
  **And the floor is INHERITED BY THE BUY (2026-08-28).** The funding pool counts the waiting ground, but
  a release can legitimately decline to fire — shortfall under `PARK_MIN`, the parked block itself under
  it, or the day-trade guard bouncing the leg — and the buys were still sized as though those dollars had
  been freed. Live that day: $485.99 parked against $0.90 of cash, a $26.94 JNJ top-up needing $26.04 of
  release, the floor correctly suppressing the dust sale, and the buy shipping anyway with
  `buysNeedProceeds:false` and a "fully funded to target" warning both swearing it was covered. The
  planner now re-sizes the buys against cash + proceeds alone, so a sub-floor top-up simply waits; a
  0.23pp drift correction is not worth a taxable ST sale of the placeholder, which is the same judgement
  `PARK_MIN` already makes about the sale itself. A hard invariant backs it — **spend must never exceed
  cash + proceeds + an actual release leg** — and a breach pushes a `PLANNER BUG` warning rather than
  shipping quietly.
- **Deposit tranching (Mandate A, 2026-09-08).** Fresh cash is rationed for `DEPOSIT_TRANCHE_DAYS` (3)
  at `DEPOSIT_TRANCHE_PCT` (50%) per pass, above `DEPOSIT_TRANCHE_MIN` ($500). Every deposit to date was
  deployed IN FULL at market the day it landed — 8/11 $5,000, 8/25 $1,400, 9/8 $1,815 — into names the
  model already wanted more of, and the model's buys land at ~the 85th percentile of their observed
  range. That is the maximum-variance way to add money and is exactly what made every deposit feel like
  it went straight into the red (post-8/25 buys marked −2.27% on average vs pre-8/25's +0.19%; n=5 events,
  so this is a variance argument, not a signal one). It reuses `cashIdleDays`, so it needs no new fetch,
  no new committed state and no Routine prompt change. **One tranche per day** — the executor runs hourly
  and `idleDays` only advances at midnight, so without that gate the remainder was re-rationed every hour
  and a $2,000 deposit was fully deployed in ~3 hours (caught in verify). Once any buy has been placed
  today, fresh cash waits for the next trading day; the split floor decides whether to split, never
  whether to wait. Schedule on a lump: ~50% day 0, ~25% day 1, ~12.5% day 2, the rest by day 3. Sale
  proceeds are NOT rationed (a rebalance is already in motion), and the idle-cash deadline still forces
  the remainder in — **this can delay a buy and can never veto one.**
- **Idle-cash deadline (backstop).** If cash still sits past `CASH_IDLE_DEPLOY_DAYS` (**5** since Mandate
  A — cash is drag on a book whose job is to beat a fully-invested benchmark; was 10, tracked by
  `data.agentic.cashIdleSince`), the bands are waived and the balance deploys in thirds, **one slice a
  day**. Waiting indefinitely is a decision too, and cash drag is a loss that never shows up as one.
- **One slice a day (Jack, 2026-12-23: "One slice a day").** The deadline used to take
  `CASH_IDLE_TRANCHE_PCT` of what was left on every hourly pass. On Dec 23 that put $1,816.29 in over six
  passes between 10:21 AM and 3:21 PM, the same flaw deposit tranching lost on 2026-09-08. Now a buy
  placed today means no more cash goes in today, whether the cash is fresh, 3 or 4 days old, or past the
  deadline. Earlier slices are counted from the lots in `accountActivity`, so the three days are true
  thirds: 34%, then half of the rest, then all of it. A stressed tape takes six smaller slices.
  `CASH_IDLE_SWEEP_FLOOR` or less goes in at once. Sale proceeds still move the same day.
- **No outsized slice (2026-12-23).** A day's slice is never more than the larger of (a) one tranche of
  today's free cash and (b) 1.1 times the biggest idle-cash day already in this run. A day's idle cash is
  its `buys` less its `sells` in `accountActivity`, so nothing new is saved. Example: $1,500 lands on
  slice day 3 of a $1,200 backlog. The days go $408, $396, $645, $709, $542, not one $1,896 buy.
- **Cash on hold (Jack, 2026-12-23).** A deferral with a date (wash-sale, re-entry, earnings, policy or
  macro day) keeps its dollars: `heldCash` is taken out before any buy is sized, and the ticket names the
  name, the date and any shortfall. When the date passes the money is free again and goes to the largest
  gaps first by share. Cash that is only on hold is not idle, so it neither starts the forced buying nor
  waives the entry bands.
- **Known limits.**
  1. `cashIdleSince` counts all cash, so money that lands while a hold is running is overdue from its
     first day. It goes in as slices, not by the 50% deposit rule, and the entry bands are waived for it.
     All of it is in by the third buy day after it lands, sooner when buys in the last 7 days already
     count as slices, and not always in even thirds.
  2. A big day in the last 7 raises (b) for the days after it, for example an order placed by hand.
     2026-12-23 ran under the old rule, so it is left out of the count (`OLD_RULE_DAY`).
  3. A sale missing from `agentic-decisions.json` counts that day's buys as idle cash and raises (b) the
     same way. Record every sell leg.
  4. A VIX jump that moves the deadline ends the run early. The rest is then ordinary cash and can go in
     whole the next day, only at prices inside the entry bands.
  5. Cash 3 or 4 days old that was never sliced can go in whole in one pass, also only inside the bands.
  6. The gate passes no earnings or policy dates (step 3b drops those names live), so in a live run only
     wash-sale, re-entry and Fed/CPI dates hold cash.

## Robinhood writes from this account
The **executor** (above) is the only thing that places orders here: unattended within the **auto tier**
(≤ $10,000 turnover/ticket since 2026-08-25), owner-confirmed above it. The **data producer** remains READ-ONLY on ••••3900
(it only fetches for display; its only Robinhood writes anywhere are the two watchlist syncs).
