> **Apex v2.9 is the sole source for new research.** Read [weekly ownership and recovery](APEX-LIVE.md). Follow [the private readiness and delivery protocol](APEX-PROACTIVE.md) on each refresh. Keep entry notifications in shadow until verified cutover. Preserve protective alerts.

> **2026-10-08 refresh recovery — overrides older full-order-only instructions.**
> Preflight requests one full recovery on first use of this schema, plus at most one retry
> per day for incomplete picks/holdings research. This prevents indefinite full-fetch loops.
> EVERY-RUN: run `node producer/main-order-plan.mjs` and fetch filled equity orders using
> its `createdAtGte`. Save `raw/main-orders-incremental.json` as
> `{ "mode":"incremental", "createdAtGte":"<actual requested date>", "payload": <entire response> }`.
> This new input explicitly disables sweeping: existing older history is retained. Do NOT
> write a short result to legacy `main-orders.json` or the full-window page files.
> Default is a 14-day overlap, expanded after a known refresh outage. This refreshes recent
> orders; it does not claim to backfill/reconcile all 120 historical days. Older GTC fills or
> corrections that cannot be reconciled safely preserve that day's existing record and warn.
> If even the planned recent request spills, report the blocker; do not access protected files.
> A full-window fetch remains an optional reconciliation path when supported.
>
> **Daily Picks screen (2026-11-30, owner choice): ONE `preview_scan` call.** `node producer/picks-scan.mjs`
> prints the exact read-only `Robinhood · preview_scan` arguments: the 68 named large caps (`UNIVERSE` in
> `picks.mjs`), market cap > $10B, daily regular-hours RSI(14) < 45. Write the reply as-is to
> `producer/raw/scan.json` (~6 KB; 21 rows on 2026-11-30), run `picks-select.mjs`, fetch fundamentals for the
> ≤12 finalists into `picks-fund.json` (compact rows with only symbol, pe_ratio, pb_ratio, sector,
> high_52_weeks, low_52_weeks, dividend_yield are fine), then `picks-build.mjs`. About 3 small calls in all.
> Regular-hours RSI means the pre-market run reads the last completed session; an intraday catch-up sees
> today's move so far. The 4:35 PM run on 2026-11-30 skipped the old path (~25 large replies to retype).
> Fallback only if `preview_scan` errors: `node producer/picks-local.mjs --plan`, saving each batch as a
> compact `picks-screen-compact-N.json` array of `{t,last,prev,rsi,rsiDate,cap}` (full replies still accepted).
> HISTORICAL (before 2026-11-30): FETCH_ALL ran the saved market-wide scanner and, when it spilled, used `node producer/picks-local.mjs --plan`.
> (It spills whenever the oversold set is large: 396 matches / ~73 KB on 2026-11-19. The 68-call
> history fallback was the likely reason Daily Picks froze at Nov 2; RSI now comes 10 names/call.)
> (2026-11-30: the planner no longer needs SPY's local history to be current. If most fetched RSI
> series end on a later completed session than SPY's last bar, that session is the reference; a name
> with no RSI for it is left out and named, never asked for twice. Before this, a lagging SPY bar made
> every `rsi:` batch print again on every pass, so the rebuild could not finish.)
> Execute its missing-input batches through the normal broker tools (fundamentals/quotes ≤10
> symbols; `rsi:` lines = ONE `get_equity_technical_indicators` call per line of ≤10 names with the
> exact arguments it prints, saved as `picks-screen-rsi-N.json`; `historicals:` = SPY only, 1 symbol
> over the last 3 months), preserving each full response at the printed filename prefixes.
> Repeat the planner until all inputs are present, then run
> `node producer/picks-local.mjs` (without --plan). It writes `scan.json` and `picks-fund.json`
> for the existing scoring pipeline. It uses 68 explicitly named large-cap candidates rather
> than the market-wide saved scanner; provenance is saved with Picks. It reuses fresh merged
> historicals and refuses to build from missing/stale inputs. No-match is a valid empty screen.
> Run `picks-build.mjs` BEFORE `options-plan.mjs`, so option ideas use the refreshed candidates.
> **Daily Picks: rebuild it on every FETCH_ALL you can, but publishing comes first.** Finish the
> planner batches (~19 calls on 2026-11-20) and `picks-build.mjs` before `run.mjs` when you can; a
> skipped rebuild leaves the Last scan stamp frozen (2026-11-20, 11-23). Never end a run without
> `run.mjs` because Picks or any other extra is unfinished (2026-11-24/25 runs did, freezing the whole
> dashboard): publish with what you have and name what was skipped.
>
> **Daily Picks CATCH-UP (2026-11-25).** A missed morning rebuild no longer waits for the next market day.
> On a FETCH_LIGHT run on a market day, if the published Daily Picks date (`data.picks.ts`, the date the
> app's "Last scan" stamp reads) is before today (ET), preflight prints `PREFLIGHT ALSO (FETCH_LIGHT, Daily
> Picks catch-up)`: do the same Daily Picks steps (one `preview_scan` → `picks-select` → finalist fundamentals → `picks-build`), once, after
> the every-run fetches and before `run.mjs`. One attempt per run, and it is required work: drop it only when a call errors or a result spills (name the call), never to save time (2026-11-30).
> `run.mjs` writes the outcome into the snapshot commit subject: `picks rebuilt <scored>/<picks>` or `picks FAILED`; with no rebuild, `picks current` (already built today), `picks stale since YYYY-MM-DD` or `picks date unreadable`.
> Publishing still comes first. If picks were built today, preflight prints nothing; an unreadable picks
> date is treated as stale (one attempt, with a `[preflight] picks catch-up: ... unreadable` note). Weekends and market
> holidays SKIP before this is considered. The prompt needs no change: it says to obey preflight.
>
> After quotes, `node producer/refresh-check.mjs --full` prints the exact top-14 holdings
> fundamentals batches. Save each whole response to `holdings-fund-1.json`, `-2.json`, etc.;
> the builder now merges them. Complete all batches, not just the first ten holdings.
> Live single-leg idea quotes are required attempts EVERY-RUN. Resolve each planned contract
> and quote it. If unavailable, name the symbol/reason and retain the explicit estimate label.
> Do not skip quotes merely to save effort. Defined-risk multi-leg ideas remain estimates.
> Before publishing, rerun `refresh-check.mjs --full` (omit --full on FETCH_LIGHT) and complete
> fixable missing inputs. Real provider failures may still publish fresh core data as partial.
> The builder stores `refreshInputs` and emits REFRESH_PARTIAL for missing research inputs.
> Report publication and input completeness separately. JSON parsing alone is not completeness.
> Save broker results verbatim; deterministic in-repo code owns any normalization.

# Producer runbook (scheduled agent)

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


This is the job that refreshes the dashboard. A scheduled Claude Code agent runs it **every ~30 min
during market hours on weekdays** (the day's first run is a full fetch; the rest are cheap light runs —
see `SCHEDULING.md`). It pulls live data through the
**Robinhood** (and optionally **Alpha Vantage**) MCP connectors, assembles `data.json`, and pushes
it to the GitHub Pages repo. The phone PWA then loads that `data.json`.

> **Cost discipline (read this).** The expensive part is the price **historicals** (5Y monthly +
> YTD daily for ~36 symbols ≈ 24 of ~30 calls). They barely change, so they are fetched only on
> the **day's first run**; later runs carry them forward from the prior `data.json`. **Step 0
> below (`preflight.mjs`) tells you which mode you're in — always run it first and obey it.**

> **Setting up the schedule?** See [`SCHEDULING.md`](./SCHEDULING.md) for the one-time
> Claude-Code-on-the-web setup (env vars, connectors, trigger, and the exact prompt).

**Secrets.** Two values are needed: the real Robinhood **account number** (for the live MCP
calls) and the dashboard **passphrase** (to encrypt `data.json`). Resolve them in this order:

1. **Environment variables** (preferred — used by the scheduled web runs, see `SCHEDULING.md`):
   `PF_ACCOUNT` = account number, `PF_PASSPHRASE` = passphrase.
2. **`producer/secret.local.json`** (git-ignored, for local/manual runs):
   ```json
   { "account": "<real Robinhood account number>", "passphrase": "<dashboard passphrase>" }
   ```

`PF_PASSPHRASE` is read directly by `build-data.mjs`/`emit.mjs` at build time. The account
number is used only by you (this agent) when calling the Robinhood tools — it never goes into
`data.json` (the keying uses the `ACCT` placeholder).

**Market symbols** — the Markets tab renders a fixed set of benchmark/risk/sector tickers
regardless of what the account holds. These come from `producer/markets.mjs`
(`MARKET_SYMBOLS`) and must be fetched **every run** in addition to the account's own
positions, otherwise the Markets tab shows "—" for everything you don't hold:

```
SPY QQQ DIA IWM            (indexes)
GLD TLT HYG IBIT           (risk gauges)
XLK XLC XLY XLF XLV XLI XLP XLE XLU XLB XLRE   (SPDR sectors)
EFA EEM                    (international: developed ex-US, emerging)
```
(`producer/markets.mjs` `MARKET_SYMBOLS` is the source of truth — keep this list in sync with it.)

**Leader symbols** — the Plan-page Ideal Portfolio (Action Center · Step 4) can recommend a bench of
mega-cap "leaders" beyond what you hold or today's Picks screen, but it needs a live price for each, so
they must also be quoted **every run** (folded into the same `get_equity_quotes` call). These come from
`producer/leaders.mjs` (`LEADER_SYMBOLS`) and `build-data.mjs` emits the list (with sectors) as
`data.leaders`:

```
NVDA MSFT AAPL AVGO ORCL    (Technology)
GOOGL META NFLX             (Communication Services)
AMZN HD                     (Consumer Cyclical)
LLY UNH                     (Healthcare)
JPM V MA                    (Financial Services)
COST WMT PG                 (Consumer Defensive)
XOM                         (Energy)
```
(`producer/leaders.mjs` `LEADER_SYMBOLS` is the source of truth. No historicals needed — quotes only.)

The full historicals plan can add one SPY-only daily request to the existing pinned batches when a recorded stock trade lacks a close beyond the 14-day repair window. It uses a month boundary and at most a year of bars. A missing older price leaves the matched comparison unavailable. Never fill gaps with a nearby trading date.

**Historicals symbols are NOT hand-computed any more (v141).** Run `node producer/hist-plan.mjs` and
fetch exactly the batches it prints. **Run it AFTER the positions rows have been written** — it reads
`raw/positions.json` + `raw/agentic-positions.json` for the live half of the bench (a missing file only
shrinks the list, never breaks it). Since v252 it ALSO takes holdings from the last published snapshot and
the v2.9 research names from `data/apex-live-v29.json` and the independent held plans from `data/apex-targets.json`, so a holding that is on no static bench (DXCM, ZS,
NET, SNPS on 2026-11-18) is seeded even when the planner runs first. It unions holdings (both accounts) → the agentic target →
`MARKET_SYMBOLS` → `LEADER_SYMBOLS` → the self-directed bench → the research bench → VTI/GLDM
(`producer/analyze-universe.mjs`, ~181 static names), reads the committed snapshot to see how far
each symbol's series already reaches, and splits the work three ways:

- **tail** — a series only a few days behind: ~7 bars, **8 symbols/call**, glued onto what we already
  hold by `histbars.mergeBars`. This is what keeps the whole bench fresh cheaply.
- **full** — a series we don't hold, or one too stale for a tail to bridge without leaving a gap:
  YTD, **as many symbols per call as the plan prints** (v252: sized by bars, ≈265 per call — 3 names in
  spring, ONE from about May; a three-symbol YTD call was 115,017 characters on 2026-11-18 and did not
  return inline), at most 12 calls and 30 symbols per run in priority order (the bench seeds over
  several FETCH_ALL days; the plan prints how many remain).
- **pick (v204)** — an OPEN Daily-Picks name (the grading universe) too stale for a tail: fetched from
  the day after its last bar (or the scan date / YTD), **≤3 symbols/call (fewer when the window is long;
  the plan prints the batch)**, OUTSIDE the 30-symbol YTD
  cap, file `hist-day-pick-<n>.json`. Before v204 these competed with holdings/target/shadow seeds for
  that cap and could stay deferred for a pick's whole 60-day life — the Nov 9 "Not graded" BAC/T/NFLX/
  CMCSA rows. Fetch every `pick` line the plan prints, like the others.
- **month** — 5Y monthly, **≤3 symbols/call**, capped at 15 per run. The Analyze tab's
  Multi-Timeframe card uses monthly bars for the holding's monthly trend row; without them it falls
  back to the 200-day daily average.

It also prints the **quotes bench** batches, so every name the Analyze tab can be asked about carries
a live price. Do not substitute your own symbol list — the old "top 15 holdings by value" rotation is
exactly why 142 of 191 daily series were stale on 2026-09-08, and a stale series does not lag, it
stops (usually at a high) and flips the direction of an Analyze call ~8% of the time at 10 stale bars.

## Steps

Work from the project root: `C:\Users\mcder\OneDrive\Documents\Claude\Projects\Portfolio Dashboard`

0. **Preflight — run this FIRST, before any MCP call:** `node producer/preflight.mjs`. It prints
   `PREFLIGHT <MODE>` on the first line and decides how much work this run needs (from the committed
   `data.json` — `raw/` markers don't persist across the fresh-clone runs). **Obey it:**
   - **`SKIP`** → stop now. Do nothing, fetch nothing, don't run anything else. (Weekend, or today's
     closing snapshot is already taken — a stray off-hours fire ends here for ~zero cost.)
   - **`FETCH_ALL`** → the day's first run. Do the full fetch: steps 1–3c below (historicals,
     fundamentals, AV, picks, options — everything).
   - **`FETCH_LIGHT`** → an intraday/close run. Fetch **only the EVERY-RUN items** — **both
     accounts'** portfolio + positions (your main account **AND** the ••••3900 agentic account —
     resolve it via `get_accounts`, see the callout below; the `agentic-*.json` rows are EVERY-RUN,
     **not** FETCH_ALL-only), plus **both** `get_pnl_trade_history` rows (the wash-sale ledger's
     source — also EVERY-RUN), the ••••0741 `get_equity_orders` row (the self-directed Rebalance
     Log's source — also EVERY-RUN), the ••••0741 open-orders row (v260, the Apex ticket's "Placed"
     marks — also EVERY-RUN), quotes, VIX, options, and (v252) any `PREFLIGHT ALSO: held names with no usable daily history` call preflight printed — one
     symbol per call, written to the `hist-day-held-<n>.json` file it names, plus (2026-11-30) any `PREFLIGHT ALSO: SPY daily history is missing …` call (one SPY call, `hist-day-spy-1.json`) — and **SKIP the FETCH_ALL-only items** (historicals,
     fundamentals, the AV daily refresh, and the picks rebuild). `build-data.mjs` carries those
     forward from the prior snapshot automatically. Then go straight to step 4.

1. **Create the scratch dir** `producer/raw/` (it is git-ignored, empty on every fresh run).

2. **Call the Robinhood MCP tools** and save each raw result verbatim into `producer/raw/`. The
   **Mode** column says when each is fetched (`FETCH_ALL` runs do all of them; `FETCH_LIGHT` runs
   do only the EVERY-RUN rows):

   > **Tools are named `Connector · tool_name` here, deliberately unprefixed.** The full MCP tool name
   > carries a **session-specific** server id — this doc used to spell it `mcp__claude_ai_Robinhood__…`,
   > while a session today sees `mcp__1ad8dd47-…__get_portfolio` — so a prefix copied out of a runbook
   > matches no tool that exists and reads as "the connector is missing". Match on the tool NAME
   > (`get_portfolio`, `get_equity_positions`, …) against whatever the session actually offers. Same
   > reason `allowed_tools` on a Routine must never enumerate MCP tool names (see `SCHEDULING.md` §5).

   | MCP tool | arguments | save raw output to | Mode |
   |---|---|---|---|
   | `Robinhood · get_portfolio` | `{ account_number: <account> }` | `producer/raw/portfolio.json` | EVERY-RUN |
   | `Robinhood · get_equity_positions` | `{ account_number: <account> }` | `producer/raw/positions.json` | EVERY-RUN |
   | `Robinhood · get_portfolio` | `{ account_number: <agentic acct …3900> }` | `producer/raw/agentic-portfolio.json` | EVERY-RUN |
   | `Robinhood · get_equity_positions` | `{ account_number: <agentic acct …3900> }` | `producer/raw/agentic-positions.json` | EVERY-RUN |
   | `Robinhood · get_equity_quotes` | `{ symbols: [all position symbols + all market symbols + all leader symbols + agentic-account holdings + agentic-target tickers + VTI **+ the Daily Picks quote list + every v2.9 symbol from `node producer/apex-quotes.cjs`, including unheld names awaiting checks**] }` | `producer/raw/quotes.json` | EVERY-RUN |
   | `Robinhood · get_equity_quotes` | `{ symbols: [each QUOTES batch `hist-plan.mjs` prints] }` | `producer/raw/quotes-bench-<n>.json` | **FETCH_ALL only** |
   | `Robinhood · get_equity_historicals` | `{ symbols: […], interval, start_time }` — **exactly the batches `node producer/hist-plan.mjs` prints** | `producer/raw/hist-day-tail-<n>.json`, `hist-day-pick-<n>.json`, `hist-day-full-<n>.json`, `hist-month-<n>.json` | **FETCH_ALL only** |

   > **The Daily Picks quote list** = `node producer/pickgrade.mjs --symbols` (a comma list, possibly
   > EMPTY — then add nothing). **v277 (2026-12-01):** it now leads with the CURRENT candidates and top
   > picks, then the grading universe below. Since #320 the screen is one preview_scan, which records no
   > quotes, so a name new to the list showed an old carried-forward quote as its "Live price" (Dec 1:
   > MS $184.30 vs $173.70 pre-market). On a rebuild run `picks-build.mjs` also prints ONE
   > `get_equity_quotes` call for the NEW list → `producer/raw/quotes-picks.json`. build-data stamps every
   > quote fetched by the run with `_fetchedAt` = generatedAt; the app calls a pick price live only with
   > that stamp (else it shows the scan price). The grading universe names are the archived Daily Picks whose outcome is **still being
   > graded**: the Track Record card can only say "hit its target" or "stopped out" for a name whose
   > daily closes we actually kept receiving, and `data.hist.day` goes **stale per symbol** — the
   > rotation only bar-fetches today's holdings/markets/candidates, so a pick's series used to freeze
   > within days of the scan that named it. On 2026-09-08 that left **12 of 44 episodes graded over
   > ZERO bars** and the card reporting a **0% hit rate** it had no evidence for. The list is small and
   > **SELF-DRAINING** — a resolved outcome is frozen into the snapshot and never asks for a price
   > again, and an episode past its 60-day horizon drops out — so it does not grow without bound
   > (capped at 30 either way). **`hist-plan.mjs` folds this list into the historicals batches it
   > prints** (it reads the same committed snapshot, and the list sits right after holdings + target in
   > its priority order), so you never add it to a historicals call by hand — only the EVERY-RUN quotes
   > row above still takes it explicitly. If it is ever skipped nothing breaks: those episodes simply
   > report "can't be graded" instead of a made-up outcome, and the build log says which names it wanted.
   > **v204:** `build-data.mjs` also adds each open pick's official dated close from that run's quote
   > (`previous_close` + `previous_close_date`) as a daily bar, so the series advances on every run that
   > quotes the name, and the planner's `pick` group backfills any gap.
   > **Dec 9 2026 (no new fetch, no prompt change):** the planner also pins an open pick whose series is
   > current but BEGINS after its scan (a hole where the grade needs prices), an ungraded episode past its
   > 60 days keeps asking until it grades (backfill), and a pick with NO series is started from the quote
   > close of the first session after its scan. Every ungraded pick now says why — `pending` (no session
   > closed yet), `missing`, `stale` — and the snapshot commit subject carries a counts-only coverage marker
   > (`grades 31/34 2 pending was 28/34`) written by build-data to `raw/picks-grades-marker.json`.
   | `Robinhood · get_index_quotes` | `{ instrument_ids: ["3b912aa2-88f9-4682-8ae3-e39520bdf4db"] }` (VIX) | `producer/raw/index-quotes.json` | EVERY-RUN |
   | `Robinhood · get_pnl_trade_history` | `{ account_number: <agentic acct …3900>, span: "3month" }` — every page, including December history in January | `producer/raw/agentic-trades.json` | EVERY-RUN |
   | `Robinhood · get_pnl_trade_history` | `{ account_number: <account>, span: "3month" }` — every page, including December history in January | `producer/raw/main-trades.json` | EVERY-RUN (also the option-expiry evidence, step 3c) |
   | `Robinhood · get_equity_orders` | `{ account_number: <account>, state: "filled", created_at_gte: "<main-order-plan.mjs date>" }` | `producer/raw/main-orders-incremental.json` (request wrapper above) | EVERY-RUN |
   | `Robinhood · get_equity_orders` | `{ account_number: <account>, state_group: "open" }` (READ-ONLY; v260 — the Apex morning ticket marks a row Jack already placed. OCO / TP-SL legs come back as ordinary open orders, so no advanced-orders call. Never place, review or cancel anything.) | `producer/raw/main-open-orders.json` | EVERY-RUN |
   > For both histories keep page one verbatim in the listed file. Follow every cursor.
   > Write each continuation to `main-trades-page-002.json` or `agentic-trades-page-002.json`,
   > then 003 and so on. Use `{"request":{"account_number":"…","span":"3month","cursor":"…"},"payload":<entire reply>}`
   > with the exact arguments and unedited reply. Code joins only a complete, ordered chain
   > in memory once the last page has no remaining cursor. Keep both accounts separate.
   > Never delete a cursor or merge by hand. Gaps withhold Apex entry approvals. Observed losses from
   > partial history can add to the existing guard but cannot remove an unexpired loss.

   > **v267 — buys are marked placed from the two equity order files; there is NO extra fetch.** `build-data.mjs` reads the ••••0741 `main-open-orders.json` (open buys) and `main-orders-incremental.json` (filled buys, 14-day-overlap window) through `summarizeBuyOrders` (`producer/open-orders.mjs`) and publishes `main.placedBuys` = symbol → `{ at, state }` only (no prices, sizes or ids). Cancelled / rejected / expired orders, sells and any order tagged with another account never count. The ticket compares `at` with the research timestamp. A run without either file publishes `null` (every buy stays a to-do).
   | `Robinhood · get_realized_pnl` | `{ account_number: <account>, start_date: "<Jan 1 this year>", end_date: "<today>", asset_classes: ["equity"] }` | `producer/raw/realized-main.json` | **FETCH_ALL only** |
   | `Robinhood · get_realized_pnl` | `{ account_number: <account>, start_date: "<Jan 1 this year>", end_date: "<today>", asset_classes: ["option"] }` | `producer/raw/realized-main-opt.json` | **FETCH_ALL only** |
   | `Robinhood · get_realized_pnl` | `{ account_number: <agentic acct …3900>, start_date: "<Jan 1 this year>", end_date: "<today>", asset_classes: ["equity"] }` | `producer/raw/realized-agentic.json` | **FETCH_ALL only** |

   > ### 💵 Realized P&L is BROKER-REPORTED, per account (v98)
   > `asset_classes` is **required** — omitting it errors with `un-specified asset class`. The agentic
   > ••••3900 account has no options level, so there is no `realized-agentic-opt.json` row; add one only
   > if that changes. These four rows are what make the Income & Tax card's **Realized — YTD** tile real
   > and account-attributed. Before v98 it was a hand-typed `producer/realized.json` that (a) froze at
   > whatever was last entered, since it is carried forward every run, and (b) covered the margin book
   > only — ••••3900's realized gains were nowhere in the dashboard.
   >
   > `agentic-trades.json` is **EVERY-RUN** and does double duty: it is the authoritative source for the
   > ••••3900 **wash-sale ledger** (`data.agentic.recentLosses`). That ledger used to be *inferred* by
   > diffing positions between snapshots, which mis-booked five losses on 2026-08-03 for an account with
   > no closing trades that week — and wash-sale blocked a real NVDA buy for 30 days off one of them.
   > Only complete history replaces this account’s ledger. Partial history retains unexpired losses.
   >
   > `main-trades.json` is also **EVERY-RUN** (v105) — the SELF-DIRECTED account's closing trades feed
   > the SAME wash-sale ledger, tagged `account:'main'`. The IRS window is per taxpayer, not per account:
   > on 2026-07-29 the owner sold 35 NVDA at a −$431.76 loss in ••••0741, and on 2026-08-11 the agentic
   > executor bought NVDA back inside the 30-day window because its ledger only read ••••3900's (empty)
   > trade history — a real cross-account wash sale this row exists to prevent. `span: "3month"` (not
   > `ytd`) so the 31-day window stays covered across a year boundary.
   > ### 🧾 `main-orders.json` feeds the SELF-DIRECTED Rebalance Log (v127)
   > The agentic account's Rebalance Log is fed by its executor, which appends a record to
   > `agentic-decisions.json` every time it confirms a rebalance. ••••0741 has no executor — the owner
   > places its trades by hand — so a ledger waiting to be hand-appended on that side would be a card
   > that stays empty forever. Its decisions are instead **DERIVED from this row**: every filled equity
   > order, grouped into one record per ET trading day by `producer/maindecisions.mjs`, stamped with
   > SPY's close that day, then graded through the **same** `gradeDecisions` the agentic side uses. Same
   > card, same alpha, same ahead/behind/open verdicts.
   >
   > **Orders, never a position diff** — the lesson `agentic-trades.json` above records. A filled order
   > is a fact with a price and a timestamp; a diff between two snapshots is an inference that goes
   > catastrophically wrong the moment one fetch returns the wrong account. If this row fails, build-data
   > derives NOTHING and carries the prior log forward; it never falls back to inference.
   >
   > **This endpoint PAGINATES, and that is load-bearing.** A live 120-day fetch on ••••0741 returned
   > 200 orders reaching back only ~78 days, with a `next` cursor for the rest. The snapshot log sweeps
   > out any in-window record the fresh fetch no longer reports (a cancelled or corrected fill), so a
   > sweep keyed to the 120 days *requested* would have deleted six weeks of real, correctly-recorded
   > history on every run. `deriveLog()` therefore keys the sweep to what the payload actually COVERS,
   > and when a `next` cursor is present it also discards the payload's oldest day (the page boundary
   > can fall mid-day, leaving that day's legs incomplete) in favour of what an earlier complete fetch
   > already recorded. Widen `created_at_gte` freely; the code no longer depends on it being exact.
   >
   > **LEGACY INPUT ONLY: NEVER NARROW IT, THOUGH — the "if the result is too large, fetch a smaller batch" rule in the
   > ⚠️ CRITICAL callout below does NOT apply to this row.** The sweep is safe only because a full
   > 120-day fetch comes back TRUNCATED (200 orders + a `next` cursor), which makes `deriveLog` discard
   > the oldest day and sweep from the day after it. A *narrower* window returns few enough orders to
   > fit one page, so it comes back UNTRUNCATED — while `build-data` still passes
   > `sinceDay = asOf − FETCH_DAYS` (120) — and the sweep then deletes every in-window record the short
   > payload doesn't report. Live on 2026-09-03: the 120-day fetch exceeded the inline size limit, a
   > 30-day refetch looked clean and correct, and the build logged
   > `self-directed decision log SHRANK 36 → 20` — 16 real records gone. It reads as an ordinary
   > successful run; nothing else in the output moves.
   >
   > **For large results, retain the 120-day lower bound and use supported smaller pages.**
   > Inspect the connector schema; only use page-size/cursor arguments if actually exposed.
   > Write each inline response to `raw/main-orders-page-001.json`, `002.json`, etc., as:
   > `{ "createdAtGte": "<same 120-day lower bound>", "requestCursor": null, "payload": <untouched response> }`.
   > Page 1 uses null; later pages record the exact cursor used in that request. The builder
   > validates the chain, deduplicates broker IDs and retains the last outstanding `next` cursor.
   > An unfinished chain protects its boundary day and older history. Gaps, shortened windows,
   > conflicting IDs or malformed pages preserve the prior log. Page files take precedence over
   > legacy `main-orders.json`; do not mix different fetches.
   >
   > If smaller inline pages are unsupported and the saved-result reader is denied, do not
   > access the protected file through another command/runtime/transport. Record the exact denial
   > and leave order input absent. Core portfolio updates may still publish with `REFRESH_PARTIAL`
   > and encrypted `main.orderHistoryRefresh.status = "carried-forward"`. Restoring order coverage
   > requires supported connector/result access in the host; repository edits cannot grant it.
   >
   > **Empty-response protection (2026-10-01):** no usable decision days means unknown coverage,
   > so `deriveLog()` disables sweeping entirely and carries the saved log forward (normal retention
   > still applies). This also covers malformed, filtered-only and out-of-window rows. A warning
   > names any in-window history protected; fetch the full 120-day window to restore coverage.
   > An empty result is never evidence that previously recorded decisions should be deleted.
   >
   > A failure on any of these rows is not fatal — build-data falls back to the prior snapshot's figures.

   > ### 🔑 Resolve the agentic account number FIRST (don't skip the agentic-* rows)
   > The agentic account number is **not** in an env var, so before the two `agentic-portfolio.json` /
   > `agentic-positions.json` rows, **call `get_accounts` and use the `account_number` of the account
   > with `agentic_allowed: true`** (the …3900 limited-margin account, nickname "Agentic"). Pass that real number
   > to `get_portfolio` / `get_equity_positions` for those two rows — do **not** treat `<agentic acct
   > …3900>` as a literal or skip the rows because the number "looks missing." Only skip them if
   > `get_accounts` returns **no** `agentic_allowed` account. Also fold that account's holdings into the
   > `get_equity_quotes` symbol list so each gets a live price. (Without this the Agentic Portfolio card
   > shows the target with `$0.00` live holdings — exactly the bug this note prevents.)
   >
   > ### ⚠️ DON'T TRANSPOSE THE TWO ACCOUNTS
   > There are now FOUR account-scoped reads in this step — `positions.json` / `portfolio.json` for the
   > MAIN account (`PF_ACCOUNT`, ••••0741) and `agentic-positions.json` / `agentic-portfolio.json` for
   > ••••3900. On 2026-08-31 the two `get_equity_positions` calls were made with the account numbers the
   > wrong way round, and each account's cash and totals were still correct — so **nothing about the
   > output looked wrong**. `build-data` then re-derived ••••3900's equity as `cash + Σ(the OTHER book)`
   > = $31,800 against a real $11,551, the deploy planner produced a **$61,962 ticket** (5× the book) to
   > liquidate names the account did not hold, and the deposit inference booked ±$20k of phantom
   > transfers into both accounts' `cumFlow` — the one thing here that is NOT undone by the next good
   > snapshot, and which needed a producer migration to repair.
   > **Before writing each file, check the response is the account you asked for**: the ••••3900 book is
   > ~12 diversified names sized in the hundreds of dollars; ••••0741 is ~5 concentrated high-beta names
   > and carries a NEGATIVE cash balance (margin loan). If those are the wrong way round, STOP and
   > re-fetch — do not build. `snapshotsanity.mjs` will abort the publish anyway, but that costs a stale
   > hour and a watchdog issue; catching it here costs nothing.

   > **Also fold in (every run): every ticker in the committed `producer/agentic-target.json` and the
   > parking vehicle `VTI`** (see `PARK_VEHICLE`, agentic-deploy.mjs). A research refresh can introduce a
   > name the account has never held (2026-08-11: SHEL) — with no quote it prices as $0 in the deploy
   > planner and defers as a phantom "below-stop", and an unquoted VTI silently disables index parking.
   > Both are one extra symbol in the SAME batched quotes call — never a separate fetch.

   > ### ⚠️ CRITICAL — how to save raw files (or the scheduled run hangs)
   > A scheduled run is unattended. Host checks can reject an action; preserve the exact reason.
   > Broad allow settings or a Node wrapper do not guarantee approval.
   >
   > **What actually prompts is copying OUT of Claude's own state directory
   > (`/root/.claude/projects/…`), not shell variables** — measured 2026-09-04, and the earlier
   > claim here that "shell-variable expansion is flagged unsafe" was **wrong**. Verified in a live
   > session: `cp` inside the workspace *with* `$VARS` is allowed, while
   > `cp /root/.claude/projects/<project>/<session>/tool-results/<f> …` is refused by the auto-mode
   > classifier — which surfaces on the owner's phone as a `Bash wants to run: cp …` approval card.
   > Getting the cause wrong matters: a session that believes the hazard is `$VARS` will happily
   > write a literal-path `cp` and stall the run anyway. That is what happened on 2026-09-04.
   >
   > **How you get there:** an MCP result too large to return inline is **spilled by the harness to a
   > file** under `/root/.claude/projects/<project>/<session>/tool-results/` and only its path comes
   > back. The payload was never in context, so `Write` has nothing to write — and `cp` looks like
   > the only way to land it in `producer/raw/`. It is not; it is the trap. **Re-fetch smaller so the
   > result comes back inline.** (Same if a *subagent* made the call: the spill lands in the
   > subagent's session dir and the parent never sees the payload — so have the subagent `Write` the
   > raw file itself, and return only a confirmation.)
   > - **Never use `cp` or `mv` to place raw files** — above all never out of
   >   `/root/.claude/…`. (Shell variables are not the hazard, but there is no reason to reach for
   >   either here.)
   > - **Save every result with the `Write` tool**, writing the JSON straight to its path (e.g.
   >   `Write → producer/raw/quotes.json`). Inline-returned results save this way with no prompt.
   > - **Fetch historicals in the batches `node producer/hist-plan.mjs` prints**, and `Write` each
   >   result to the exact filename on its line. The planner already applies the size rule: **full
   >   YTD batches carry as many symbols as it prints (ONE late in the year, v252), monthly batches
   >   ≤3**, while a **tail batch carries 8** — the constraint is
   >   PAYLOAD SIZE, not symbol count, and a 7-bar tail is ~1/20th of a YTD series, so eight symbols
   >   of tail is smaller than one three-symbol YTD call.
   > - If a result is *still* too large to read inline, fetch a smaller batch — do **not** copy a
   >   protected temp file. Smaller requests remain subject to host permission checks.

   Notes:
   - "all position symbols" = every `symbol` from the positions response.
   - The VIX instrument id above is stable; if it ever 404s, re-resolve it with
     `get_indexes { symbols: "VIX" }` (or `search` asset_type `market_index`). `build-data.mjs`
     turns this quote into the macro card's VIX value — free, every run (AV's VIX is premium).
   - "all market symbols" = the `MARKET_SYMBOLS` list above (indexes + risk gauges + sectors).
   - Historicals symbols and batch sizes come from `node producer/hist-plan.mjs` — do not
     hand-compute a "top 15 holdings" list any more. `build-data.mjs` merges all `hist-day*.json` /
     `hist-month*.json` by symbol, and since v141 it merges at the BAR level (`histbars.mergeBars`),
     so a tail batch is glued onto the series already held rather than replacing it.
   - Save the **entire** tool result object as returned (the assembler unwraps
     `structuredContent` / `content[].text` automatically — do not hand-edit it).

2c. **Holdings fundamentals (FETCH_ALL only — skip on `FETCH_LIGHT`, it carries forward)** —
   `Robinhood · get_equity_fundamentals`
   for the **top 14 holdings by market value** (the same set AV would cover; batch ≤10/call)
   → `producer/raw/holdings-fund.json`. `build-data.mjs` turns these into sector + dividend
   data (synthesized `COMPANY_OVERVIEW`) so **Allocation-by-Sector and Income/Dividends work
   without Alpha Vantage** — AV (when not capped) still overrides with richer growth metrics.

2e. **Predict settled payouts — EVERY-RUN, best-effort, never gates the run (2026-11-03).**
   Runs on **FETCH_LIGHT too** — preflight prints a `PREFLIGHT ALSO:` line saying so (2026-11-03,
   after the first Gmail-attached run skipped it). Gmail tools are often **deferred** in a scheduled
   session: run ToolSearch `gmail search_threads get_message` before deciding they are missing. Only
   if no **Gmail** tool (`search_threads`, `get_message`) is found, skip this step silently — the
   encrypted ledger carries forward and the app shows when the mailbox was last read.
   1. `node producer/predict-mail-plan.mjs` → prints `PREDICT_MAIL QUERY <query>` and
      `PREDICT_MAIL KNOWN <ids>`.
   2. `Gmail · search_threads { query: "<QUERY>", pageSize: 50, view: "THREAD_VIEW_METADATA_ONLY" }`
      → `Write` the whole result verbatim to `producer/raw/predict-mail-search.json`.
   3. For each message `id` in that result that is **not** in `KNOWN`:
      `Gmail · get_message { messageId: "<id>", messageFormat: "PLAIN_TEXT" }` → `Write` verbatim to
      `producer/raw/predict-mail-<id>.json`. Do not edit, summarise or re-type the message.
   `build-data.mjs` parses them with `prediction-settlements.mjs` (sender must be
   `noreply@robinhood.com`, subject a payout notice) into `data.predictionSettlements` — encrypted
   only, append-only by Gmail message id. Read only; never label, archive, forward or reply.

3. **Alpha Vantage — ONCE PER DAY only** (powers Macro Signals + Fundamentals + Earnings).

   > **Prefer the automatic path.** If `ALPHAVANTAGE_KEY` is set in the environment **and**
   > `www.alphavantage.co` is in the network egress allowlist, `run.mjs` calls `av-fetch.mjs`
   > automatically (plain HTTP, no MCP, once per ET day) for macro + company overviews, and you
   > can **skip the manual AV tool calls below entirely**. It never overwrites a good snapshot on
   > a throttle/cap, and respects the 25/day limit. The manual MCP steps below remain the fallback
   > when no key is configured. (Earnings stays on the MCP/agent path — `av-fetch` skips it.)

   No separate API key step (manual path): the **Alpha Vantage MCP connector is already authenticated**
   (same as Robinhood), so you just call the tool. The connector uses a **free** key, capped
   at **25 requests/day**, so AV is *not* fetched on every 15-min run — only on the **first run
   of the trading day**. On every later run, skip this step entirely; the existing
   `producer/raw/av-src/` files are replayed unchanged.

   **Decide whether to fetch:** look at `producer/raw/av-src/.fetched` (a file containing the
   last fetch date in ET, `YYYY-MM-DD`). If it is missing or not today's date, do the daily
   fetch below; otherwise skip to step 4.

   **Daily fetch:**
   1. Print the plan (auto-computes which holdings to cover from the raw files saved in step 2):
      ```
      node producer/av-plan.mjs
      ```
      It lists the calls and confirms the budget. ~19 calls is typical (4 macro — 10yr + 2yr
      Treasury for the 2s10s curve, CPI, Fed Funds — + 1 earnings + up to 14 fundamentals) —
      comfortably under 25.
   2. For each printed line, call the Alpha Vantage MCP tool
      `Alpha Vantage · TOOL_CALL` with `{ tool_name: "<tool>", arguments: "<args JSON>" }`
      and save the **verbatim** result object to the printed path
      `producer/raw/av-src/<id>.json`. **Pace the calls ~1/second** — the free tier throttles
      bursts (a too-fast call comes back with an "Information" rate-limit message instead of data).
   3. Write today's ET date (`YYYY-MM-DD`) into `producer/raw/av-src/.fetched`.

   Notes / known free-tier limits (verified against the live connector):
   - **VIX is premium-only on Alpha Vantage** (`INDEX_DATA` returns "not yet entitled to index
     data access"), so it is **not** fetched from AV. Instead the VIX macro value comes from the
     free **Robinhood** index quote saved in step 2 — no AV call spent on it.
   - The economic indicators return CSV; `COMPANY_OVERVIEW` returns a JSON object — the PWA
     parses both.
   - If AV is unavailable or you skip it, those sections simply show "—"; everything else still
     works. `build-data.mjs` maps the saved files to the correct replay keys automatically
     (no hand-keying) and prints how many AV snapshots it embedded.
   - **News sentiment (OPTIONAL).** If AV budget remains after the required calls, you may
     fetch `NEWS_SENTIMENT { tickers: "<SYM>" }` for a few **top holdings** and save each raw
     result to `producer/raw/news/<SYM>.json`. `build-data.mjs` aggregates these into
     `data.news` for the Analyze tab's News card. It's rate-limited, so this is opt-in and
     never required — the card hides when absent. The **EARNINGS_CALENDAR** call you already
     make powers the Analyze tab's per-ticker Earnings countdown (no extra call needed).
   - **Social / retail sentiment (AUTOMATIC + OPTIONAL boost).** `build-data.mjs` fetches retail
     buzz from **ApeWisdom** (`https://apewisdom.io`, free + keyless) in-process every run — no
     MCP call, no agent action. It powers the Analyze "Social Pulse" card, the Markets "Retail
     Buzz" card, and Action-Feed buzz/crowding alerts. **Requirement:** `apewisdom.io` must be in
     the environment's network **egress allowlist**; if it's blocked the fetch returns nothing and
     all social UI hides gracefully (build still succeeds — it logs `social: ApeWisdom unreachable`).
     *(Optional boost)* You may also save the Robinhood "100 most popular" watchlist items, in
     rank order, to `producer/raw/popular.json` so Social Pulse can show a retail-popularity rank:
     `get_popular_watchlists` → find "100 most popular" (id `e8ef4c1f-244f-4db5-a582-c4c37f3c8e8e`)
     → `get_watchlist_items { id: "<that id>" }` → save raw to `producer/raw/popular.json`. Optional;
     omit it and the rank line simply doesn't show. Note: this `data.social` block is the DISPLAY
     layer (Analyze/Markets cards); the Picks composite separately folds its own social/buzz score
     in at **20%** (`picks.mjs`, fed by `picks-build.mjs`'s own `fetchSocial` call).

3b. **Daily Picks — ONCE PER DAY** (the Picks tab). Like AV, only on the day's first run
   (gate on the same `.fetched` date, or a separate `producer/raw/picks-built` marker). Fully
   Robinhood-driven; AV is optional enrichment for the finalists only.
   1. `node producer/picks-scan.mjs` → make the ONE read-only `Robinhood · preview_scan` call it prints
      (68 named large caps, cap > $10B, daily regular-hours RSI(14) < 45) and Write the reply as-is to
      `producer/raw/scan.json` (any shape is fine — bare payload or the MCP envelope; `picks.mjs` unwraps it.
      If `picks-select` prints `PICKS_SCAN_UNREADABLE`, re-save and re-run, never continue with 0 finalists).
      If preview_scan errors: the `picks-local.mjs --plan` fallback above. HISTORICAL: this step ran the saved
      market-wide scanner `run_scan { scan_id: "17e8f5a7-…" }`, which spilled (396 matches) and froze Picks.
   2. `node producer/picks-select.mjs` → prints the ~12 most-oversold finalist tickers.
   3. `Robinhood · get_equity_fundamentals { symbols: [those finalists] }` (≤10 per call)
      → `producer/raw/picks-fund.json` (P/E, P/B, sector, 52-wk range, dividend; compact rows with only those fields are fine).
   4. *(hybrid, optional)* If AV budget remains, call `COMPANY_OVERVIEW` for each finalist and
      save to `producer/raw/av-src/overview-<SYM>.json` (revenue growth + forward P/E). Skip if
      the 25/day cap is hit — scoring degrades gracefully to value-only.
   4b. **For the Analyze tab** — so picks/recommendations are analyzable: `get_equity_quotes`
      and `get_equity_historicals` (interval=day, Jan 1 this year) for the **pick candidate
      tickers + any non-held option-idea underlyings** → `producer/raw/quotes-picks.json` and
      `producer/raw/hist-day-picks.json` (build-data merges all `quotes*.json` / `hist-day*.json`).
   5. `node producer/picks-build.mjs` → writes `producer/raw/picks.json` (scored candidates +
      top 3 with thesis). `build-data.mjs` embeds it as `data.picks`; the dashboard reads it
      directly (the old Kyle note is retired). It **also** emits
      `producer/raw/picks-watchlist.json` (the composite top-10 tickers) — the target for the
      Robinhood watchlist sync in step 5 below.

3c. **Options page** (the Options tab) — **EVERY-RUN** (cheap; run it on `FETCH_LIGHT` too).
   Fully Robinhood-driven; can run every snapshot
   (cheap) or once/day with picks.
   1. **Option orders — run `node producer/option-fetch-plan.mjs` FIRST and obey its one line.**
      - `OPTION_ORDERS FULL` (only until the snapshot records a full backfill — a one-time cost):
        `Robinhood · get_option_orders { account_number: <account> }` with NO `created_at_gte`, then
        call again with `cursor` = the response's `next` until `next` is empty. Merge every page's
        `orders` into ONE file and write `producer/raw/options-orders.json` as
        `{"fullHistory": true, "data": {"orders": [ …all pages… ]}}`. Only write `fullHistory: true`
        when you really fetched every page — it is what switches later runs to incremental.
      - `OPTION_ORDERS SINCE <date>` (every run after that): `get_option_orders { account_number:
        <account>, created_at_gte: "<date>" }`; follow `next` only if it is non-empty; write
        `{"data": {"orders": [ … ]}}` with **no** `fullHistory` key. The window covers every order
        that can still change (it reaches back to any retained working order); everything older is
        final and already retained in the encrypted snapshot, merged by order id.
      Either way this file also feeds the pending-order cards (legs carry strike/type/expiry/premium).
   **Settlements need NO extra call.** The Robinhood connector exposes no option-event endpoint.
   Expirations are read from the self-directed `main-trades.json` (`get_pnl_trade_history`, already
   EVERY-RUN): an expiry arrives as a row with the ticker, an EMPTY `side`, `price` "0" and a 20:00Z
   timestamp on the expiration date, `realized_gain` = the opening premium (e.g. IREN 3 × $50C,
   2026-09-11, +876). `option-history.mjs` accepts it only when it reconciles exactly — one retained
   contract of that underlying expiring that ET day, same open quantity, realized equal to the
   retained opening cash to the cent, and no same-day equity trade at the strike (assignment
   evidence) — then stores it in the snapshot as a confirmed zero-cash expiration, so it survives
   after the 3-month window drops the row. Anything that does not reconcile stays "Settlement record
   missing" and is warned by name in the options-build log. A Railway-style
   `producer/raw/options-events.json` (`{data:{events:[{id, option_id, type, state, quantity,
   event_date, total_cash_amount, equity_components}]}}`) is still accepted when a producer has it.
   Never substitute open positions or a disappeared position for settlement evidence.
   `option-history.mjs` retains source orders AND settlements in the encrypted snapshot, matches exact
   single-leg contracts, and leaves assignment/exercise P&L uncalculated (the proceeds belong to the
   stock transaction). Broker YTD stays separate from same-year matched results; historical years never
   enter the current-year subtotal. A browser refresh cannot fetch broker data.
   2. `Robinhood · get_option_positions { account_number: <account>, nonzero: true }`
      → `producer/raw/options-positions.json` (open contracts; may be empty).
   2b. **Live quotes for YOUR contracts:** collect the `option_id` of every pending order leg
      (from step 1) and every open position (step 2), then `get_option_quotes { instrument_ids:[…] }`
      and save the raw result to `producer/raw/option-pos-quotes.json`. `options-build.mjs` uses
      these for live mark / P&L / Greeks / assignment odds on your positions.
   3. **Live idea premiums:** `node producer/options-plan.mjs` prints the idea contracts to
      price (each with a **target delta** as well as a strike). For each, `get_option_instruments
      { chain_symbol, expiration_dates, type }` → pick the contract nearest the target **delta**
      (fall back to nearest strike) → `get_option_quotes { instrument_ids:[id] }`, and append one
      normalized object to `producer/raw/option-quotes.json` (a JSON array):
      `{ underlying, optionId, strike, expiration, mark, bid, ask, breakeven, iv, delta, theta, vega, gamma, openInterest, volume, popLong }`
      from the quote's `mark_price / bid_price / ask_price / break_even_price / implied_volatility /
      delta / theta / vega / gamma / open_interest / volume / chance_of_profit_long` — and set
      **`optionId` to the instrument UUID you just resolved** (the same id passed to
      `get_option_quotes`); it's the contract the options-watchlist sync (step 6) adds. (Attempt every planned single-leg quote; explicitly report unavailable contracts.) Only the single-leg ideas are priced live — the defined-risk
      structures (call debit spread, collar) are estimate-only and need nothing here.
   4. `node producer/options-build.mjs` → writes `producer/raw/options.json`
      Open positions use fresh broker quantities and exact-contract metadata from both the current
      order batch and retained `incomeHistory.orders`; older open contracts survive incremental fetches.
      If the build reports missing contract metadata, fetch all option-order pages without a date
      filter and retry. Never remove a live position to make the build pass.
      (analyzes your contracts — covered/naked, DTE, breakeven, moneyness, full greeks, concrete
      roll suggestions — builds the directional + defined-risk ideas using live quotes when present
      else estimates, and emits the portfolio `exposure` roll-up + `ivObserved`). `build-data.mjs`
      embeds it as `data.options` and maintains the rolling `ivHistory` → `ivRank`. Needs
      `positions.json`, `quotes.json`, and (for ideas) `picks.json`. Estimate premiums are priced off
      a per-symbol realized-vol proxy (`optvol.mjs`) built from `hist-day*.json` **and the prior
      committed snapshot's `data.hist.day`** — the snapshot half is what makes it work on a light run
      and on a day of 7-bar tails, so `PF_PASSPHRASE` being set matters here. A symbol with neither
      falls back to a flat 0.55/0.60 default and is NAMED in a `WARNING` line; that warning means the
      fix is upstream, in keeping that symbol's daily bars in the fetch.

   **Apex before step 4, both fetch modes.** Follow [private readiness](APEX-PROACTIVE.md).
   Use only this week's verified `data/apex-live-v29.json` for new entries. Quote every
   selected name. **Code runs the review (December 10 2026):** save
   `get_equity_tradability { account_number: <account>, symbols: [selected] }` verbatim to
   `producer/raw/apex-tradability.json` and `get_earnings_calendar { symbols: [selected], days: 14 }`
   to `producer/raw/apex-earnings.json` as `{ "request": {...same arguments...}, "payload": <entire response> }`.
   Write no rows, times, sizes or pass marks. Read portfolio, positions, both order files,
   tradability and quotes last, together, then build at once. Keep all broker evidence private.
   Continue independent stop and target coverage for actual holdings even without a current
   selection. After the build read `raw/apex-review-private.json`; status `evidence` means a
   raw file is missing. Missing entry evidence must never interrupt the normal build.

4. **Build + validate + publish — ONE command.** Once every raw file from steps 2–3c is in
   `producer/raw/`, run the orchestrator. It does everything deterministically (optional AV
   fetch → picks → options → encrypted build → validate → commit → push) with **no improvised
   shell**. Host permission checks still apply; never reroute a denied action:
   ```
   node producer/run.mjs "Jun 18 2026, 3:45 PM ET"
   ```
   where the argument is the snapshot label shown in the phone's freshness bar. `PF_PASSPHRASE`
   must be set in the environment (it is, for scheduled runs) — `run.mjs` **refuses to push** a
   plaintext `data.json`; a missing key or undecryptable prior snapshot aborts before building. The repo is
   public; the passphrase lives only in the environment, never in git.

   What `run.mjs` does, in order (each step guarded — a missing optional input is skipped, a hard
   failure aborts **before** any commit):
   - **Market gate** — deterministic US-session check (Mon–Fri 09:30–16:00 ET, minus the NYSE
     holidays/half-days hardcoded in `market.mjs`; half-days close 13:00). By default it
     builds + pushes anyway so social/news stay fresh; pass `--require-open` to skip when closed.
   - **Alpha Vantage** (optional) — if `ALPHAVANTAGE_KEY` is set, `av-fetch.mjs` pulls macro +
     fundamentals over plain HTTP (no MCP call), once per ET day. See step 3's AV note.
   - **Supplementary fundamentals** (optional) — if `FINNHUB_KEY` and/or `FMP_KEY` is set,
     `extfund-fetch.mjs` pulls per-holding fundamentals over plain HTTP (once per ET day) and writes
     `producer/raw/ext-fund/overview-<SYM>.json` in AV's overview shape. **AV stays primary**:
     `build-data` only uses these to fill fields AV is missing for a name, or to cover holdings AV's
     25/day cap skipped. Needs `finnhub.io` / `financialmodelingprep.com` on the egress allowlist.
   - **picks-build / options-build** — run only if their raw inputs exist.
   - **build-data** — writes the encrypted `data.json`. Optional owner editorial: a hand-maintained
     `producer/notes.json` (a plain string, or `{ "risk": "…" }`) is embedded as `data.notes` and
     rendered in the dashboard's Risk card; absent → carried forward from the prior snapshot, so it
     persists across fresh-clone runs like `realized.json`/picks.
   - **validate** — mandatory replay-contract gate; failure prevents publication.
   - **commit + push** — only encrypted `data.json`, through an detached Git worktree with no forced
     checkout/reset. Concurrent code changes survive; changed remote snapshot data aborts the run.
     Permission/auth/push failures stop without retries. Success verifies the remote commit.

   Useful flags: `--no-push` (dry run / local build), `--no-av` (skip the AV fetch),
   `--no-extfund` (skip the Finnhub/FMP supplementary fetch), `--require-open`.
   Only `data.json` changes on a normal run; GitHub Pages serves it within a minute (the PWA's
   service worker is network-first for `data.json`, so the next open shows it).

5. **Sync the Picks watchlist — FETCH_ALL only, best-effort, AFTER `run.mjs` succeeds.** This is the
   *one* place the producer **writes** to Robinhood (everything else is read-only). It keeps a custom
   watchlist — **"Dashboard Top 10 Picks"** (`list_id 3f8c0634-f4ac-4265-8824-85e25bae4886`) — in step
   with the Picks tab's composite top 10. Run it only if `producer/raw/picks-watchlist.json` exists
   (it's written by `picks-build.mjs`, so present on FETCH_ALL and absent on FETCH_LIGHT — on a light
   run the picks carried forward and the list is already correct, so do nothing).

   1. Read the live list: `get_watchlist_items { list_id: "3f8c0634-f4ac-4265-8824-85e25bae4886" }`
      and **`Write` the raw result to `producer/raw/watchlist-current.json`**.
      - If that call **404s** (the list was deleted), call
        `create_watchlist { display_name: "Dashboard Top 10 Picks", icon_emoji: "📈", display_description: "Auto-synced daily from the portfolio dashboard's top 10 oversold picks." }`,
        note the new `list_id`, and `Write` `{"items":[]}` to `producer/raw/watchlist-current.json`.
        Use the **new** id for the add call below (and update `WATCHLIST_ID` in `picks.mjs` next code change).
   2. `node producer/sync-watchlist.mjs` → prints the deterministic diff: a `LIST <id>` line plus
      `ADD <syms…>` / `REMOVE <syms…>` (or `IN SYNC`). It only *prints* — it never calls Robinhood.
   3. Execute exactly what it printed, using that list_id:
      - `ADD …`    → `add_to_watchlist { list_id, symbols: [those tickers] }`
      - `REMOVE …` → `remove_from_watchlist { list_id, symbols: [those tickers] }`
      - `IN SYNC` / `NO-OP` → nothing to do.

   This step is **best-effort and must never gate the run**: `data.json` is already published by the
   time it runs, so if a watchlist call fails (e.g. the connector lacks write approval and returns a
   403/404, or any blip), **just stop — do not retry, do not improvise git/MCP recovery**. The list
   simply re-syncs on the next FETCH_ALL run. (Writes were verified to go through unattended; a hard
   403/404 means the Robinhood connector needs write/"always allow" approval re-granted.)

6. **Sync the options watchlist — FETCH_ALL only, best-effort, AFTER `run.mjs` succeeds.** Same idea
   as step 5 but for the Options tab's single-leg Trade Ideas (long calls, covered calls, cash-secured
   puts). The account has **one** options watchlist (the tools take no `list_id`); `options-build.mjs`
   wrote the desired contracts to `producer/raw/option-watchlist.json` — present only on FETCH_ALL and
   only for ideas that resolved to a live contract UUID this run (estimate-only and the multi-leg
   debit-spread/collar structures are excluded — the watchlist holds single-leg contracts). Run this
   only if that file exists.

   1. Read the live list: `get_option_watchlist` (no args) and **`Write` the raw result to
      `producer/raw/option-watchlist-current.json`**. (If it errors with "no options watchlist found",
      options trading isn't enabled — skip this whole step.)
   2. `node producer/sync-option-watchlist.mjs` → prints `ADD <option_ids…>` / `REMOVE <option_ids…>`
      (or `IN SYNC`). It only *prints* — it never calls Robinhood.
   3. Execute what it printed, **always with `position_type: "long"`** (the watchlist read-back doesn't
      expose side, so the producer adds/removes long-only for a deterministic diff):
      - `ADD …`    → `add_option_to_watchlist    { option_ids: [those ids], position_type: "long" }`
      - `REMOVE …` → `remove_option_from_watchlist { option_ids: [those ids], position_type: "long" }`
      - `IN SYNC` / `NO-OP` → nothing to do.

   Best-effort, same rule as step 5: `data.json` is already published, so on any failure **just stop**
   — it re-syncs next FETCH_ALL. (Verified end-to-end against the live account: add → read-back →
   remove all succeed unattended.)

7. **Weekly agentic-account research + rebalance alert (best-effort, post-publish, FETCH_ALL only).**
   The agentic account (••••3900) target is the output of the deep multi-factor research, refreshed
   ~weekly. After the watchlist syncs:
   1. `node producer/agentic-due.mjs` → `AGENTIC_DUE` (exit 0) or `AGENTIC_NOT_DUE` (exit 20). **Also read
      `producer/raw/agentic-triggers.json`** (written this build by `agentic-triggers.mjs`): if its
      `refreshResearch` is true (a deposit landed, a held name gapped ≥6% — earnings/news — or, since
      2026-11-02, a held ACTIVE target name broke its research stop), treat the step as DUE even on NOT_DUE.
      **Since 2026-11-02 `agentic-due.mjs` reads that file itself and prints `AGENTIC_DUE` ("event trigger
      this build")**, so a prompt that only checks the gate's output still honours it. If NOT_DUE **and** `refreshResearch` is false, **skip the rest** (~zero cost).
      Separately, if the file has a **`deploy-cash`** trigger, `PushNotification` its `msg` (idle/new cash
      ready to deploy) — that push is independent of whether research re-runs.
   2. If DUE: assemble a fresh candidate **universe**. **Start from the research bench, NOT `leaders.mjs`:**
      `node producer/research-universe.mjs --symbols --max 60` prints a comma-separated ticker list
      (sector-balanced across all 20 sectors; `--max all` for the full 137, `--stats` to see the split).
      Union that with the current ••••3900 holdings (`agentic-positions.json`) — **and nothing else** —
      then fetch live quotes/fundamentals for sector/PE/52wk → `[{t,sec,px,pe,hi,lo}]`.
      (`--symbols` appends **GLDM** after the slice — keep its row in the universe you pass. Under
      **Mandate A** (2026-09-08) `AG_DIVERSIFIER_MIN` is **0**, so no gold sleeve is injected by default
      and the row is normally inert; it stays because the injection code is unchanged and gated on that
      constant, so the day the sleeve is restored the row must already be there or it lands unpriced.)
      **NO SOCIAL, and that means the Daily Picks too (owner decision, 2026-08-25).** The picks composite
      is **20% social** (retail buzz via ApeWisdom — `picks.mjs`, `tech .33 + fund .28 + rr .19 + social .20`)
      and it serves the SELF-DIRECTED swing book, where retail attention is a legitimate 4-8 week signal.
      It has no place in the guarded, churn-governed ••••3900 model — **not in the scoring, and not in
      deciding which names the screen is even shown**, since a screen can only pick what it sees. The
      agentic sleeves are momentum .22 / quality .24 / growth .22 / catalyst .14 / valuation .18 (+ flow,
      weight 0); none of them reads social, and seeding the universe from a social-ranked list would put it
      back in through the side door.
      **Sector labels come from `research-universe.mjs`, NOT Robinhood's.** RH files REITs (O/AMT/PLD) under
      "Finance" — which would drop them into the same 2-slot budget as JPM/V/MA — and files GE under
      "Electronic Technology" when it is aerospace. `sec` exists to be a *co-movement* budget for the
      max-2-per-sector finalist rule, so the module's labels are the right ones for that job.
      **Why this changed (2026-08-25):** the bench used to be `leaders.mjs` — 19 names, 16 of them megacap
      or large-growth. Six research cycles over seven weeks selected **14 distinct names total**, seven of
      them in five-or-more of six targets. The screen wasn't re-confirming convictions, it had almost
      nothing else to look at. `leaders.mjs` stays what it is (the CONSUMER's Plan-page bench, quoted every
      run); `research-universe.mjs` is the wide, weekly-only screening bench.
      **Size discipline:** a name the sleeves can't fetch data for scores 5.0 and tops out at a **5.72**
      composite, against a ~6.5-6.9 marginal finalist — i.e. it is arithmetically unable to make the cut,
      so padding the list past what can be scored thins every sleeve's attention for nothing. 60 is what
      today's Alpha Vantage 25/day cap supports; raise it only alongside feeding fundamentals in via
      `args` (see the ceiling note in `research-universe.mjs`).
   3. Run the **`agentic-research`** workflow **by name** — it is a repo workflow
      (`.claude/workflows/agentic-research.js`), and the Routine prompt asking for it explicitly is what
      authorizes the Workflow tool for that run; the **`agentic-research` Skill** is the equivalent entry
      point where a session offers that instead. Pass
      `args:{ universe:<that list>, book:<••••3900 equity from agentic-portfolio.json>,
      held:<[{t,w}] from agentic-positions.json — ticker + current % of book>,
      priorTarget:<the committed producer/agentic-target.json> }` — `held`/`priorTarget` power the
      incumbency framing (2026-08-12 churn governor: the current book is the null hypothesis).
   4. Pipe the **whole workflow return** through **`node producer/finalize-target.mjs <raw>.json
      --book <equity> --held <SYM,SYM,… from agentic-positions.json> --write`**
      (or `import { finalizeTarget }`) — this RE-ENFORCES the `riskweights.mjs` correlation-cluster + vol
      caps, applies the **two-strike phase-out** (the CLI auto-reads the committed target as the prior and
      the return's `verdicts` for business-broken drops — a held name dropped by one refresh is retained
      `phaseOut:true`, not exited), and writes **`producer/agentic-target.json`** (shape per `AGENTIC.md`), then
      `git add producer/agentic-target.json && git commit && git push origin main` (next run's
      `build-data.mjs` embeds it as `data.agentic.target`).
      **Index-cap consistency (2026-10-07):** evidence-v1 construction and final validation share the
      **10% combined index limit**. The proposal plus retained holdings is scaled to 100% before caps;
      cluster trims, remaining-weight allocation and cent rounding all respect the index budget.
      If the selected names lack enough capacity under the limits, finalization still fails and leaves
      the prior target intact. Never raise the cap or bypass validation to make a run publish.
      A failed run may retry its saved full workflow output after loading the updated code only while
      its evidence remains fresh; otherwise run fresh research. A code fix alone does not update a target.
      **Check `target.dropped` after writing, and expect it to be non-empty whenever a name left the book.**
      Drops are detected by diffing against `prior.names`, and the CLI reads the COMMITTED target as prior —
      so a SECOND finalize run the same day (fixing a band, adding a sleeve) sees a prior that already lacks
      the dropped name and would once have written `dropped: []`, erasing the record. Since v126 a prior
      record is carried forward while the name is still held and still absent, tagged `carried:true` with its
      original `since`. If you re-run finalize, re-check that the drop reasons are still there — a
      `business-broken` entry is the only thing that unlocks the deploy planner's 14-day min-hold, so losing
      it strands a broken thesis in the book for two more weeks. (This bit us on 2026-08-25: three runs that
      day left JPM/GE dropped with no recorded reason.)
   5. Build the rebalance ticket with **`agentic-deploy.mjs`** (`planDeployment` — applies the **Tax &
      regulation rules** in `AGENTIC.md` as code: earnings-blackout, gap-through-entry re-verify,
      wash-sale, cash-flow-first, sells-before-buys, and the v98 PDT day-trade guard). If `.buys`/`.trims` are non-empty,
      **`PushNotification`** the owner the ticket.
   6. **Place NOTHING** — execution is alert, then the owner's confirm (`node producer/agentic-confirm.mjs
      <id> --commit`, or telling any Claude session to confirm the pending rebalance). On a
      confirmed placement, **append the decision** to `producer/agentic-decisions.json` (`makeDecision`,
      with `spyAt` **and `target`**, so each buy leg carries its `drivers` for sleeve attribution) so the
      Rebalance Log grades it.

   Best-effort, same rule as steps 5–6: `data.json` is already published, so on ANY failure (workflow
   error, rate-limit, push blip) **just stop** — the existing target stands and it retries next week. This
   step NEVER gates the core publish. Full flow + tax/reg rules: `AGENTIC.md`.

8. **Level-crossing alerts (EVERY run, best-effort, post-publish, ~zero cost).** `build-data.mjs`
   already computed these during the build (`alerts.mjs` — transitions between the prior snapshot and
   this one: an agentic holding crossing its research **stop/target**, a top pick hitting its published
   **TP1/TP2/stop**, a held name crossing **±7% on the day**) and wrote them to
   `producer/raw/alerts.json`. After `run.mjs` succeeds:
   1. Read `producer/raw/alerts.json`. If `alerts` is empty (the usual case) — done, skip this step.
   2. Otherwise **`PushNotification`** the owner ONE message: each alert's `msg` on its own line.
      These brackets are monitor-only (no resting stops at the broker), so the push IS the stop.
   Best-effort like steps 5–7: the crossing detection is transition-based so nothing needs retrying —
   if delivery fails, the moment has passed; just end the session. Never gates the publish. (The
   Railway producer has no push channel — its runs only log alerts, so pushes fire on agent runs.)

9. **Private Apex entries, only after a verified publication.** Follow
   [the separate dispatch procedure](apex-dispatch.md) only after all commissioning
   gates and sender ownership pass. Otherwise keep shadow results private. Never
   forward these candidates through step 8. Continue tracking actual executions and
   missed touches as described in [private readiness](APEX-PROACTIVE.md).

## Failure handling
- `run.mjs` aborts (no commit) if core `portfolio.json`/`positions.json` are missing, the build or
  validation fails, the encryption key is missing, or authenticated encryption fails. A stale
  snapshot is always preferred over a broken one — the freshness bar shows the data is old.
- If a core portfolio/positions call fails, stop without building. Unavailable optional order
  history carries forward as described above; do not fabricate its contents.
- **If `run.mjs` exits non-zero — including a push failure (403 / proxy / egress) — STOP.** Do not
  attempt manual git recovery, alternate push methods (GitHub MCP, etc.), branch surgery, or file
  searches. Preserve the exact error. Permission denials are not transient network failures;
  later runs are not guaranteed repairs. `PUBLISHED <sha>` confirms a verified remote commit;
  `NOT_PUBLISHED` does not. Report `REFRESH_PARTIAL` separately from publication. For a denied
  tool call before Node starts, capture its actual classifier reason from the transcript.
- The **freshness watchdog** (`.github/workflows/freshness.yml`) opens a GitHub issue if
  `data.json`'s commit goes **>90 min without a refresh while the market is open** (holiday/half-day
  aware via `market.mjs`), and auto-closes it on recovery — so a stalled run never goes unnoticed. It
  was 3h until the threshold was tightened; real 60–105 min scheduler gaps were passing as healthy.

