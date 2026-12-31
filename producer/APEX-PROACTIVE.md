# Proactive Apex

The existing broker-connected refresh owns private checks. Follow the private task and
[scheduled contract](REFRESH.md). No change in notification authority. This code alone cannot start a job,
deliver a push, verify the broker or provide continuous monitoring. Keep the hourly
refresh and protective notifications running independently. No second research writer, paid feed, credentials change or trade.

## Before the normal encrypted build

1. Compare the current `data/apex-live-v29.json` bytes on main and Pages.
   Only active picks from that frozen weekly selection can enter the private
   review. Withhold entries when copies disagree, the scan is stale or validation
   fails. Keep `data/apex-targets.json` for dated held plans and theme coverage.
   Preserve existing exits, owner-managed names, urgent protection and history.
   Never source entries from that older file, simulations or alternatives.
2. Include each selected symbol in the regular quote fetch, even when unheld. Preserve
   Robinhood's regular `venue_last_trade_time` and matching `last_trade_price`
   together. The build maps that time to `last_trade_at` and also accepts an
   explicit regular trade time in that field. For repeated symbols the build
   uses the newest complete quote. Ambiguous, stale or halted observations
   cannot verify a regular trade. Never substitute the fetch time, an extended
   trade or the ask timestamp. Check timestamped session lows since the last
   successful check for missed touches. For breakouts, verify the trigger sequence
   against original source times. Equal rounded timestamps alone cannot establish
   the sequence. Respect holidays, early closes and gaps. Keep missed touches for evaluation. A prior low,
   stale trade, after-hours print or unverified breakout sequence cannot authorize Ready.
3. **Code runs the review (owner, December 10 2026).** "Claude should supply the
   facts. Code should apply the rules." The run saves raw Robinhood results
   verbatim in ignored `producer/raw/`. `producer/apex-evidence.mjs` derives every
   check, time and share count inside the normal build. The reviewer writes no
   row, timestamp, size or pass mark.

| Raw file (saved verbatim) | Tool and arguments | Feeds |
| --- | --- | --- |
| `portfolio.json`, `positions.json` | Existing EVERY-RUN reads of ••••0741, all linked position pages per [PRODUCER.md](PRODUCER.md) | account, buyingPower, sizing, oldest page time |
| `main-open-orders.json`, `main-orders-incremental.json` | Every run, every linked page | allOrders, noConflict, resting buy commitments |
| `main-all-orders-<TICKER>.json`, one per pick | Active regular-session selection only. `get_equity_orders { account_number: ••••0741, symbol: <TICKER> }` with no other filter, exact request and complete payload per [PRODUCER.md](PRODUCER.md). Reports name the group `main-all-orders.json` | older GTC and partial executions, advanced legs, for that ticker |
| `quotes.json` | Existing read, with every selected name | regular trade, `ask_price`, `venue_ask_time` |
| `apex-tradability.json` | `get_equity_tradability { account_number: ••••0741, symbols: [selected] }` | tradable, instruments |
| `apex-earnings.json` | `get_earnings_calendar { symbols: [selected], days: 14 }` saved as `{ "request": {...same arguments...}, "payload": <entire response> }` | earnings |
| `main-trades.json`, `agentic-trades.json` | Existing EVERY-RUN reads | wash (existing cross-account ledger), account identity |

| Check | Passes only when |
| --- | --- |
| account | The trade history echoes an account ending 0741 and no position row names another. Read inside five minutes |
| allOrders | All three reads reconcile, every cursor is linked and the oldest page is inside five minutes |
| noConflict | No resting buy in the name and no buy filled since the scan |
| exposure | Whole proposed book plus every resting buy stays at or under cruise leverage, and the name at or under the per-name cap (`Apex.C`) |
| buyingPower | Robinhood buying power covers the whole proposed book plus every resting buy |
| earnings | The saved calendar request covers the name and shows no unreported date inside the earnings guard |
| wash | Both trade files were read and the 31-day cross-account ledger has no loss in the name |
| thesis | The frozen weekly pick is not withdrawn (owner, December 10: "Pass unless withdrawn") |
| tradable | Robinhood reports the name active, tradeable for an individual account, with no halt |
| exits | No risk-guard sale is open and the book is not above the leverage cap |

4. Times are measured, never typed. `askAt` is Robinhood's `venue_ask_time`.
   `accountAt`, `ordersAt` and `tradableAt` are the oldest save time of their files
   less a 30-second write allowance (`WRITE_ALLOWANCE_MS`). `checkedAt` is the build
   clock. Fetch portfolio, positions, all required order files, tradability and quotes last,
   together, then build at once. The five-minute expiry is unchanged.
5. Missing, incompletely paged, mislabeled or unreadable evidence never passes. The private
   worksheet reports it as `evidence` (unfinished verification, counted as skipped)
   and lists each file it could not use with one fixed reason (`unusable`). The
   app shows the same gap in plain words. A restriction the evidence actually
   shows is a recorded block under its own check name. Read
   `raw/apex-review-private.json` after every build.
6. Withdrawals persist in the encrypted book. To withdraw a name on confirmed
   invalidation write `{ "schema": 1, "scan": "<asOf>", "withdrawn": ["SYM"], "rows": [] }`
   to `raw/apex-checks.json`. Nothing else belongs in that file on this path.
7. The scheduled builder always requires the code-only path. Manual evidence,
   malformed withdrawals and extra fields cannot grant approval. Breakouts stay
   watch-only. No use of legacy reviewer rows, instruments or clock helpers.
   The app rechecks its own model and expires the display. Withhold on any mismatch.

## Run-time duties (owner, December 9 2026)

Jack, December 9: regular Claude owns the private refresh, the entry trigger and
recovery, with actual Ready tickets carrying exact shares in Portfolio. These
duties add evidence. They never loosen a check, an expiry or ownership.

1. The existing hourly refresh is the only encrypted publisher and the only Claude
   ticket sender. No other watcher or parallel run. A separate December 9
   "Apex entry trigger" task is disabled. GPT price-only notices are unchanged.
2. On every refresh between 9:30 AM and 4:00 PM ET on a market day, in either fetch
   mode, save `apex-tradability.json` and `apex-earnings.json` for every picked,
   non-withdrawn selection, held or not and in range or not.
3. Read the account, every order page, tradability and the quotes last,
   immediately before the build, so the five-minute evidence window covers the
   build and publication.
4. After publication, poll the served `data.json` (up to six tries, 30 seconds
   apart) until its bytes equal the commit. Authenticate it in memory only and
   confirm the published quantity and levels for each approved row. Record checked,
   served and expiry times privately, and whether the row was served before expiry.
5. In the private report, a block by an unchanged rule is a valid block, separate
   from a missing check, a publication failure or an expiry before serving.
6. Recovery never backdates. A missed run stays missed.

## Private delivery

Use only the existing private [dispatch protocol](apex-dispatch.md) and the
routine's authorized private documents. GPT price alerts remain separate. This
publisher never sends them. Check only the exact verified entry owner using
the exported parser with the original paragraph order and spacing. Never edit
markers or the handoff. A prior test was attempted. Do not repeat it.
Stay in shadow unless all existing commissioning, receipt, identity, ledger,
authorization and exclusive-ownership checks pass. No live reservation in shadow.
Preserve all verified or uncertain reservations. Treat unreadable ownership or
ledger evidence as a stop for dispatch. Nothing here commissions a sender.

On a permitted live send recheck account, orders, publication, current decision,
all terms and expiry at each existing gate. Keep the durable reservation,
revision guard, exact readback, suppression and acknowledgment sequence.
The private task alone specifies operational incident routing and recovery.
Never publish raw inputs or delivery state. Preserve held protection and ordinary
publication during an entry gap. No task, channel, ownership or permissions changes.

### Time-sensitive publication (December 9)

The existing publisher may use `node producer/run.mjs "<label>" --no-av --no-extfund --apex-fast` after staging
normal core inputs, protective checks and complete fresh broker evidence. It
defers local picks and options rebuilds. Keep timestamps
honest. Preserve normal coverage and resume deferred work with fresh inputs
and a clean checkout based on the published revision. Never overlap writers.

Immediately run `node producer/apex-readback.mjs`. It checks the exact encrypted
publication against main and Pages, authenticated terms, shares and expiry.
Read only the new private raw/apex-readback-private.json. Check `snapshot.state` separately. Exit 2 means no complete
ticket match, including a normal run with no candidates. Exit 1 means no usable result. Recheck time before use. This is evidence
only. Continue to follow apex-dispatch.md for actual delivery. Do not wait for
optional work before the authorized notification. Report missing or expired
evidence separately. main.apexDiagnostics inside the encrypted book contains
bounded reasons only. No client diagnostic can authorize an order.

Every build also writes ignored raw/apex-review-private.json. Read it immediately,
including on light runs. An in-range observation without an approved row requires
a specific explanation or fresh review. Never report an instruments-only build
as verification. The range flag compares a recorded trade with the price band
only. Check its age, session, order type and all private evidence independently.
reviewOnlyQty is the model's worksheet amount. Never send it, copy it to a public
file, or treat it as proof. On the code-run path the same build already checked the
whole proposed book at those quantities: resolve an `evidence` status on the next authorized
fresh run. Never repeat a denied action. Only approved, still-current
quantities may appear in actionable tickets. Do this before optional history,
picks and options work. Preserve original timestamps for carried data.

Readback shares one download per attempt across candidates. It retries deployment
lag within the remaining evidence window. A denied Pages request, missing setup
or differing main revision requires correction. Never claim delivery from readback.

The build also counts in-range names with no usable review row (missing, stale,
future or mismatched evidence) as `skipped` in the private worksheet. run.mjs
writes only that count into the snapshot commit subject. The Apex review watchdog
Action opens an issue on a skip and closes it after a complete review. A recorded
block is a completed review. The marker is a count: no symbol, size or account
detail. Never edit a commit subject to clear it. Only a fresh review can.
A skipped check also adds one line to the commit body, never the subject:
`apex review cause: timing 2, account 1`. The four classes are timing (a reply older than five
minutes or no recent ask), files (not saved, unreadable, incomplete history), coverage (a reply
that does not cover every pick) and account (an order or account detail the check cannot use).
A third line names the saved reply with one fixed word (owner, Dec 30 2026):
`apex review files: quotes (too old), apex-earnings (misses a pick)`. File names only: no symbol,
size or account detail, and an order or account reason is only the word `account`. A pick that is
in the quote reply but last traded outside the window counts as timing, not coverage.
