# Replay existing Apex research

Run locally on a private copy. Identify the first complete publication for the
Eastern Monday in the repository history and confirm its run identity. Use the
original failed revision to diagnose a skipped Monday. Never substitute a later
rank list, rewrite the official grades or put supplemental prices in Git.

```sh
git show "$MONDAY_SHA:data/apex-paper-v29.json" > "$PRIVATE_DIR/monday.json"
node producer/apex-replay.mjs --original "$PRIVATE_DIR/monday.json" --horizon 5
```

The default ledger is the checked-out `data/apex-paper-v29.json`. Pin it with
`--paper FILE` when reproducing an earlier result. Optional `--paths FILE`
accepts authorized supplemental observations in the ledger's paths shape,
keyed by original cohort timestamp, then symbol, then arrays of
`[date, open, low, close]`. Keep only missing rows. The tool neither downloads
prices nor establishes source provenance. Output contains research prices.
Keep output private.

The replay verifies the original weekly projection, frozen terms and observed
opens. It checks available return marks, reports missing closed sessions and
requires a common SPY endpoint. Results measure a fixed window from the next
session open through the D+5, 30, 60 or 90 close. D+30 remains the primary
official horizon. All variants use original weights with unused capital in cash
and the existing round-trip cost on invested weight.

| Diagnostic | Assumption |
| --- | --- |
| Hold | Next open to final close without stops |
| Paper with stops | Recorded next open and simulated stop handling |
| Opening within limit | Only enter if that open is at or below the original limit |
| First touch estimate | Enter on the first low at or below the limit, using the better of open and limit, through the common endpoint |

A daily low cannot prove execution, queue priority, order duration or broker
eligibility. Actual fills require broker records. Breakout triggers, ambiguous
touches and stops, missing observations, incomplete horizons, skipped weeks and
empty selections do not receive a zero return. A failed verification rejects
the comparison. These diagnostics never feed rankings, alerts or orders.
