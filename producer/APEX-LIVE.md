# Apex v2.9 weekly publication

Apex uses the week's original v2.9 selection for new research. The brokerage
account remains the record of actual positions, orders, fills and returns.
Publication grants no trading authority. Jack reviews each proposed order.

## The week (owner, December 23, 2026)

- The list is made by **Wednesday's** 7:52 AM Eastern scan. If that scan fails
  or is partial, the next complete scan on **Thursday or Friday** makes it.
- One list a week. It lasts through Tuesday 11:59 PM Eastern. Monday and Tuesday
  scans are research only and never make or change a list.
- The first such week began December 23, 2026. Earlier lists were made on Mondays
  and keep their original Monday weeks. No missed list is ever filled in later.
- `week()` and `listDay()` in `ui/apex-live.js` are the only copy of this rule.
  The app, scanner, publisher, monitors and price watcher all call them. Ask the
  code, not the clock: `node producer/apex-paper.mjs --week --asof <run time>`
  prints `makeList: true` when this run has to make the list.
- Why Wednesday: the Claude and ChatGPT weekly limits both reset on Wednesday,
  and the December 21 list was lost to a usage limit.

| Owner | Output | Responsibility |
| --- | --- | --- |
| Existing weekday v2.9 scanner | `data/apex-paper-v29.json` every weekday, plus `data/apex-live-v29.json` in the same PR on the run that makes the list | Run the existing screen once. Freeze a separate weekly selection from the same successful original scan. Keep measuring the simulation independently. |
| ChatGPT delivery check | `data/apex-live-v29.json` only when the scanner did not publish it | Verify the list on main and Pages on each list day. Publish it from the original scan if it is missing. Never scan or rebuild. |
| Legacy weekly research and [delivery](APEX-DELIVERY.md) | `data/apex-targets.json` | Maintain independently researched held levels and theme classifications. Keep v2.8 ranks solely for the historical comparison. |
| Broker-connected Claude refresh | Encrypted `data.json` | Quote holdings and the weekly list, verify actual orders and supply private evidence via [APEX-PROACTIVE.md](APEX-PROACTIVE.md). |
| App and existing alert readers | Read-only display and notifications | Require current research and independent account checks. Continue protective coverage during any publication or proof gap. |

## Weekly scanner and delivery

1. Use the existing scheduled scan, including its original Eastern timestamp,
   approved sources, complete coverage and checks. When `--week` prints
   `makeList: true`, also size with 60-day realized volatility and pass
   `--cohort --vols`. Otherwise leave both out. Keep each batch filename
   equal to its `apex-paper.mjs --print-batches` label before the extension. If
   a slice exceeds the scanner limit, cover both disjoint halves and append
   `-a` and `-b` to the parent label. Repeat for further splits. Keep the
   benchmark separate. Verify the actual filter ranges, full response counts,
   source rights, and original run identity privately. A matching label alone
   cannot establish coverage.
2. Start from current main. Check overlapping PRs and any list already made this
   week. Preserve the usual paper ledger and comparison checks. Then run these
   offline commands from the repository root using Node 22 and Python 3.

   ```sh
   node producer/apex-live.mjs
   node producer/apex-live.mjs --verify data/apex-paper-v29.json
   node producer/apex-live.test.mjs
   python3 scripts/validate-data.py data/apex-paper-v29.json data/apex-live-v29.json
   ```

   With no `--source` the publisher uses the paper file when it holds the week's
   original scan, otherwise it looks for that scan in main's last ten days. The
   `--verify` line is for the run that makes the list. On later days it prints
   "publication refused", because that day's file is not the week's original scan.

3. Review the diff and every free-text field for accuracy and privacy. On the run
   that makes the list, the scanner's normal data PR carries both files. The
   integrity workflow rebuilds the list from that scan and rejects any difference.
   A list the publisher would refuse never uses up the week: the scanner freezes
   no picks, logs the reason under `skipped`, and the next list day tries again.
   If `apex-live.mjs` still refuses, rebuild the paper file without `--cohort`
   before publishing it, and report the reason.
   The ChatGPT delivery check then verifies main and Pages, and publishes the
   weekly file from the original scan only when it is missing. Check for
   an existing publication before opening a PR. Keep evidence of the originating
   revision or run privately. No raw batches, account identifiers, broker proof,
   positions, balances, order details, credentials or private links in public
   files, logs or PRs. Public `checks` stays empty. Verify merge and identical
   Pages bytes before reporting delivery. The publication watchdog compares
   main and Pages separately for the v2.9 list and the held levels. Legacy v2.8
   gaps are printed without an alarm.
4. On later runs keep updating rankings and simulation evidence under the
   [locked evaluation](APEX-PAPER-EVAL.md). Leave the weekly selection unchanged.
   Never promote indicative reranks, inferred fills, price paths, performance,
   shadow controls or alternative names. A complete empty week is valid.

## Recovery

- If daily research has rolled, `node producer/apex-live.mjs` finds the week's
  original scan in main's history. A shallow clone needs `git fetch --unshallow`
  first. To use a file by hand, save that commit's paper file outside the checkout
  and pass it to `--source` and `--verify`. Leave current daily research intact.
  The integrity workflow checks changed selections against the original
  publication in recent base history or the accompanying paper file. Keep the
  original on main before publishing subsequent daily updates.
- A matching rerun preserves bytes, including withdrawals. A conflicting
  same-week selection, future scan, incomplete original, unavailable evidence
  or older decision cannot replace it. Investigate discrepancies privately.
  Never backdate a rerun or reconstruct from a later cohort. A confirmed public
  research withdrawal can only append a selected symbol to `withdrawn` through
  review. Account-specific withdrawals remain private.
- At the next Eastern Wednesday midnight, an expired or unavailable decision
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
Confirm the actual scanner and delivery check use the weekly commands and the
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
Investigate the source, retain missing evidence, and follow the weekly
backup and recovery rules above. Keep held reviews independent.
