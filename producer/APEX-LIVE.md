# Apex v2.9 weekly publication

Apex uses the original Monday v2.9 selection for new research. The brokerage
account remains the record of actual positions, orders, fills and returns.
Publication grants no trading authority. Jack reviews each proposed order.

| Owner | Output | Responsibility |
| --- | --- | --- |
| Existing weekday v2.9 scanner and its authorized delivery task | `data/apex-paper-v29.json`, plus `data/apex-live-v29.json` on Monday | Run the existing screen once. Freeze a separate weekly selection from the same successful original scan. Keep measuring the simulation independently. |
| Legacy weekly research and [delivery](APEX-DELIVERY.md) | `data/apex-targets.json` | Maintain independently researched held levels and theme classifications. Keep v2.8 ranks solely for the historical comparison. |
| Broker-connected Claude refresh | Encrypted `data.json` | Quote holdings and the weekly list, verify actual orders and supply private evidence via [APEX-PROACTIVE.md](APEX-PROACTIVE.md). |
| App and existing alert readers | Read-only display and notifications | Require current research and independent account checks. Continue protective coverage during any publication or proof gap. |

## Monday scanner and delivery

1. Use the existing scheduled scan, including its original Eastern timestamp,
   approved sources, complete coverage, checks, 60-day realized volatility sizing
   and `--cohort` on the first complete Monday run. Keep each batch filename
   equal to its `apex-paper.mjs --print-batches` label before the extension. If
   a slice exceeds the scanner limit, cover both disjoint halves and append
   `-a` and `-b` to the parent label. Repeat for further splits. Keep the
   benchmark separate. Verify the actual filter ranges, full response counts,
   source rights, and original run identity privately. A matching label alone
   cannot establish coverage.
2. Start from current main. Check overlapping PRs and the first successful
   Monday revision. Preserve the usual paper ledger and comparison checks.
   Before the daily file rolls, run these offline commands from the repository
   root using Node 22 and Python 3.

   ```sh
   node producer/apex-live.mjs --source data/apex-paper-v29.json
   node producer/apex-live.mjs --verify data/apex-paper-v29.json
   node producer/apex-live.test.mjs
   python3 scripts/validate-data.py data/apex-paper-v29.json data/apex-live-v29.json
   ```

3. Review the diff and every free-text field for accuracy and privacy. The scanner publishes the simulation through its normal reviewed PR.
   The existing Apex research delivery job then publishes only the weekly live
   file in a separate tested PR from that immutable Monday revision. Check for
   an existing publication before opening a PR. Keep evidence of the originating
   revision or run privately. No raw batches, account identifiers, broker proof,
   positions, balances, order details, credentials or private links in public
   files, logs or PRs. Public `checks` stays empty. Verify merge and identical
   Pages bytes before reporting delivery. The publication watchdog compares
   main and Pages separately for v2.9 and the legacy comparison.
4. On later runs keep updating rankings and simulation evidence under the
   [locked evaluation](APEX-PAPER-EVAL.md). Leave the weekly selection unchanged.
   Never promote indicative reranks, inferred fills, price paths, performance,
   shadow controls or alternative names. A complete empty week is valid.

## How to report a scan

Use the Eastern week and report the weekly outcome first. A successful weekday
simulation cannot establish publication. Use the matching line below and include
the scan date. Keep the ordinary holdings review separate.

- **Weekly picks published** — list the surviving symbols only after the
  original complete Monday selection passes verification on main and Pages.
  Direct the reader to Actions for price and account checks. If none remain,
  say “Weekly list published with no active picks.”
- **Weekly picks pending** — a Monday cohort is recorded but a verified
  weekly publication is missing. Identify the delivery step and owner.
- **No new entries** — if the original scan failed, say which data was
  missing and when the next Monday scan is due. Keep held protections active.
  On an invalid or unavailable weekly file, report that uncertainty directly.
- **Daily research only** — identify simulated ranks and the scan timestamp.
  State that ranks can change and the refresh cannot add a midweek name.
  A later complete scan does not establish the missing Monday decision.

These labels describe the existing jobs. Updating these instructions does
not by itself change any external task or send an alert.

## Recovery

- If daily research has rolled, recover the original complete Monday paper file
  from its verified immutable main commit into a temporary directory. Use that
  JSON path for `--source` and `--verify`. Leave current daily research intact.
  The integrity workflow checks changed selections against the original
  publication in recent base history or the accompanying Monday file. Keep the
  original on main before publishing subsequent daily updates.
- A matching rerun preserves bytes, including withdrawals. A conflicting
  same-week selection, future scan, incomplete original, unavailable evidence
  or older decision cannot replace it. Investigate discrepancies privately.
  Never backdate a rerun or reconstruct from a later cohort. A confirmed public
  research withdrawal can only append a selected symbol to `withdrawn` through
  review. Account-specific withdrawals remain private.
- At the next Eastern Monday rollover, an expired or unavailable decision
  closes new entries. Continue the ordinary account refresh, simulated
  measurement and independent protective work. Report missing evidence.
  A dropped name alone creates no sell instruction. Maintain a separate held
  plan after each actual fill and flag any gap. Never repurpose a fresh entry
  stop as an existing holding's protection. Preserve the owner-managed core.

## Broker proof and external jobs

On **both** normal refresh modes compare the weekly file on main and Pages,
include `node producer/apex-quotes.cjs` names in the read-only quote request
even when unheld, and collect Robinhood instrument evidence. Preserve actual
trade times. Since December 10 2026 the build derives instruments and whole-book
reviews from saved raw Robinhood results (`producer/apex-evidence.mjs`). The
reviewer-written `producer/raw/apex-checks.json` rows remain accepted for
breakouts: record an exact, independently verified breakout trigger only where
applicable. Never infer it from the padded limit or a simulated fill. Leave
uncertain names unapproved. The encrypted snapshot
keeps `main.apexLiveChecks` separate from the time-limited whole-book reviews
in `main.apexChecks`. Follow [private readiness](APEX-PROACTIVE.md) for all
required checks, withdrawal persistence and notification ownership.

Repository changes cannot edit an external task prompt or authorize delivery.
Confirm the actual scanner and delivery owner use the Monday command and the
Claude refresh follows preflight on both modes. Verify one genuine publication,
the served bytes, and the next encrypted refresh before declaring those jobs
operational. If the optional Railway fetcher is active, rebuild its image to
include weekly quote coverage. Quotes alone cannot grant readiness. Leave
entry dispatch in its existing commissioning state and preserve urgent alerts.
No step here places, modifies or cancels orders.

### Source coverage before a weekly freeze

The scanner and weekly projector both check the configured plan. A split may
contain an empty child, but a whole configured parent returning zero rows
requires independent verification. With at least three earlier frozen cohorts,
a unique count below half the median of the latest three also marks the scan
partial. A full universe with zero qualifying selections remains valid.
These checks do not prove that the provider applied the requested filters.
Investigate the source, retain missing evidence, and follow the existing
Monday cutoff and recovery rules. Keep held reviews independent.
