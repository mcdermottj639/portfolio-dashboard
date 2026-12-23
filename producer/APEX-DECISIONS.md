# Apex entry, hold and exit contract

For new entries follow [Apex v2.9 weekly publication](APEX-LIVE.md) and
[private readiness](APEX-PROACTIVE.md). Older version references below describe
the origin of individual account safeguards and the legacy comparison.

Implemented in the dashboard in v216. Applies only to the self-directed Apex
model. The separate agentic model and brokerage execution are outside this change.

For weekly coverage, missed candidates and quarterly evidence, run the private
[screen audit](APEX-SCREEN.md). It has no effect on the live rules.

## Entry review in v284

The ticket groups research by distance, condition and review status. A plain
limit at least 10% below either a verified original prior close or the fresh
quote is a deep pullback while above the limit. At or below the limit, check
execution. A quote at a stop or target calls for immediate review. No label
proves a fill, changes the order book or tells the broker to cancel.

- Preserve optional `top5[].firstRecommendedAt` with its zone across unchanged
  carryovers. Without it the clock uses scan time and may understate age.
  Include `priorClose` only with verified original regular-session evidence
  and redistribution rights. Retain entry rationale, source times and revisions privately.
- In the private account feed preserve actual trade timestamps with zones
  (`last_trade_at` and/or `last_extended_hours_trade_at`) beside their matching
  prices. Never substitute download time or quote-record update time. The
  adapter requires this run's fetch stamp and a timely trade and snapshot.
  Missing evidence displays an unknown gap. Dated receipt gaps remain historical.
- Review after the fifth regular session close if still unfilled. Count the
  scan session when published before its close. Verify broker duration and
  expiry independently. Preserve the original date and review record privately
  across new weekly exports. The screen follows the displayed scan only.
- Check the [NYSE calendar](https://www.nyse.com/trade/hours-calendars) every
  January and on exceptional closures. Maintain ui/apex-entry.js alongside
  producer/market.mjs and rerun tests/apex-entry.test.cjs. Review dates
  beyond verified coverage (currently 2028) are unavailable.
- Follow [alternative publication](APEX-ALTERNATIVES.md) for the optional
  same-scan list and [private prospective comparisons](APEX-FORWARD.md) for
  frozen paper decisions. Both need original scanner evidence. Keep incomplete
  coverage explicit. Neither changes production ranks or the locked comparison.

## Decision rules

| Situation | Dashboard behavior |
| --- | --- |
| Valid new entry/add | Finite `0 < stop < limit < target`, R/R at the executable limit ≥ 1.5, supported order type, within the research maximum price, no earnings/wash/exit hold, and available allocation room |
| Underweight target | Same entry gates as a build; combined additions cannot exceed cruise room or the smaller of target weight and the 20% name cap |
| Held name absent from targets | Review / no add. Omission is not an exit instruction |
| Held name fails entry R/R | No add; independently evaluate its held exit plan |
| Missing/stale entry research | No new entry; retain independent protective rules. The weekly v2.9 selection expires at Wednesday midnight Eastern, including holidays ([the week](APEX-LIVE.md)) |
| Genuine hard stop, held research stop/target or maintenance trigger | One sell proposal per symbol, no opposing buy; quantity capped at the holding. Full exits supersede smaller optional sells |
| Mechanical +25%/+50% profit milestone | Review only until execution-backed milestone state is available. Position quantity alone cannot establish whether a trim already filled |
| Owner-managed core | No automated sell, trim or add proposal |
| Theme cap (v224, rules v2.8) | Tech (themes-v1: AI compute, AI and software, cyber, TSLA, AXON) may be at most 40% of the stock outside the core after the buy. At or over the cap: no tech buy or add; non-tech buys allowed; tech buys sized down to the room. Never a sell, never more leverage. The 45%-of-equity AI-compute cap stays a separate control. v226: a scan label never downgrades a built-in tech name, tech cluster labels normalize to tech, and an unclassified name counts as tech until classified |
| Account independence (rules v2.8.3, Jack Nov 30 2026) | Apex research never skips, scores down, caps or sizes a name because Agentic ••••3900 holds or targets it (the old "held ≥ $250 in ••••3900" skip and the 30% combined per-name cap are removed). Combined exposure across the two accounts is shown as information only. Cross-account wash-sale safeguards are unchanged. `scripts/validate-data.py` rejects a v2.8.3+ targets file that cites ••••3900 as a rejection reason |

Quote freshness remains separate from research freshness. The existing 75-minute
quote rule labels older prices as estimates. Every proposed order still requires
live confirmation. The leverage band is reload 1.75, cruise 1.90, cap
2.00 (v218, Jack Nov 11 2026; was 1.50 / 1.65 / 1.75). Existing owner wash waivers remain in the adapter.

`bookLines()` supplies the trade list, order count, Plan sell note and confirmation
prompt. Review rows are visible but are not counted as orders. Pending/partial
orders must be reconciled in live confirmation; the page does not claim to know
their current state.

## Research provenance

`data/apex-live-v29.json` supplies the frozen weekly timestamp, entry targets
and reviewed research terms. Trading eligibility, exact breakout triggers and
fresh account approvals require separate private evidence. Preserve review age
and the first recommendation across unchanged carryovers in private records.
The legacy `data/apex-targets.json` continues to supply independent held plans,
theme classifications and historical comparison data.

Keep `heldLevels` for every holding, including names outside the current buy
list. Held levels take precedence for exits and must not be overwritten by a new
entry's stop. Do not re-anchor a held stop to an updated entry price. A missing
held field stays missing until researched. The app may display an ATR estimate
when it detects an owner-entered stop, but that estimate cannot authorize a buy
or serve as a held research stop. Never adjust levels merely to meet the R/R floor.

Held-name entry plans (owner, December 9 2026). A holding bought on a v2.9
selection keeps those selection levels in the encrypted book
(`main.apexEntryPlans`, `producer/apex-entry-plans.mjs`), recorded once and never
overwritten. Until the weekly research publishes a `heldLevels` row for it, the app
and the private review use that original plan as its exit plan. Weekly research
reassesses every holding, including names off the buy list; its row then takes
precedence for exits, and the original plan stays visible. IREN is excluded. The
app compares research levels with open protective orders for display only and
never places, changes or cancels an order.

## Scheduled scan update still required

The dashboard confirmation prompt follows this contract. The independently
scheduled Claude morning routine is not stored in this repository, and its live
prompt was not accessible in this session. Publishing this document does **not**
update that routine. Its owner must read and update the actual routine, then
verify a preview run before claiming completion. Required prompt addition:

> Maintain separate entry eligibility and held-position decisions. Entry R/R
> below 1.5, rank changes, or omission from targets mean no add/review, never an
> automatic sell. Keep independently justified stop, thesis/trend, planned profit
> and maintenance exits. Publish held research levels with provenance for every
> holding and keep them separate from new-entry levels. Review discretionary
> rotations weekly and require a material same-horizon advantage after spread,
> slippage and other costs. Reconcile live positions, all open/advanced orders,
> partial fills, fills, cancellations and rejections before proposing one net
> action per symbol. Unknown order state requires reconciliation before a new
> ticket; preserve urgent protective alerts. Never mark a trim completed from
> a recommendation, approval click or a position-size guess. Preserve the
> owner-managed core, leverage band, account boundaries and owner wash waivers.

Verify the updated routine using the seven turnover regressions in
`producer/apex-turnover.test.mjs`, plus pending and partial-order scenarios.
Do not mistake the dashboard's review fallback for live order reconciliation.

## Execution ledger work still required

The current producer stores daily aggregate order history. It does not retain a
complete open-order set or link fills to a trim milestone. No ledger was invented
or backfilled in v216; automatic milestone trim tickets are intentionally paused.

The follow-up implementation needs durable position-cycle IDs, milestone IDs,
intended quantities, broker order IDs and fill IDs, filled quantities, pending
reservations, and timestamps/coverage. Initialize existing positions as unknown
until reconciled. Deduplicate fills, count partial fills once, retain filled
quantities after cancellation, and never reset a milestone on refresh or research
list changes. Reopen a cycle only from confirmed position lifecycle events.
Store account-specific state in the encrypted snapshot, not public research JSON
or browser localStorage. Test refresh/restart, multiple devices, partial fills,
cancellation/replacement, additions, and full exit/re-entry before enabling tickets.

## Verification

- `node producer/apex.test.mjs`
- `node producer/apex-turnover.test.mjs`
- All `producer/*.test.mjs` sequentially and `node --test tests/*.test.cjs`
- With `tests/preview.mjs`: `tests/brief-browser.mjs`,
  `tests/sd-plan-browser.mjs`, `tests/apex-browser.mjs`

The browser suites use synthetic data. They do not submit orders, access live
accounts, or overwrite the encrypted production snapshot.


## Weekly publication recovery

Recover the v2.9 selection only through [the weekly procedure](APEX-LIVE.md).
For the separate legacy comparison and held plans, follow the steps below.

Use the [private delivery procedure](APEX-DELIVERY.md) for a missing legacy copy. The account refresh can request recovery after its own publication. Only the authenticated scan owner or a reader with the original evidence can supply the source.

The account refresh, weekly research, website deployment and paper comparison
are separate steps. Run `node producer/apex-publication.cjs` from current main
to check Apex publication evidence. It reads the public
site, exits nonzero on discrepancies and never changes data. The existing hourly
watchdog uses the same check. A passing result cannot verify broker execution,
market inputs or calculations.

1. Recover the original dated scan from its owner. Check the actual
   run log and publishing step before enabling another writer. Preserve the
   source, receipt timestamp and rules version in private storage. Record each
   setup, quote time, bar dates, formula, support or trigger, ATR, stop, target,
   rounding and eligibility. Separate a verified empty scan from a failed run.
2. Validate the public export, open a data-only PR, verify checks and merge.
   Verify served bytes against main. Never refresh an old timestamp to clear
   an alert. Retry the same dated export after a transient copy failure.
3. Check the paper cohort on main before the next session opens. If pending,
   the paper owner must ingest the genuine same-day export before that open,
   publish, then verify inclusion and names. A targets merge alone is insufficient.
   Review open paper PRs before each refresh. Preserve pre-open captures by
   gate and symbol, retain later grades, and document any recovery with the
   original commit and receipt time. Without pre-open evidence leave it missing.
4. Recheck the dashboard, including an already open tab. Missing research
   pauses new entries. Keep independently validated held exits under review.
   For actual execution measurement see [the private ledger](APEX-EXECUTION.md).
