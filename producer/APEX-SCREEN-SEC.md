# Review quarterly growth from SEC filings

Use this offline check to distinguish public evidence from what a scan actually received. It reads JSON from stdin, prints a private report and never fetches, publishes, changes a score or approves a trade. Keep inputs and outputs outside the public repository.

```sh
node producer/apex-screen-sec.mjs < "$PRIVATE_REQUEST"
node producer/apex-screen-sec.test.mjs
```

For example, the following request reads the bundled public filing examples.

```json
{"asOf":"2026-12-07T07:13:00-05:00","symbols":["EW","PTC"]}
```

Supply an explicit time zone and seconds. An optional integer `maxAgeDays` limits age from quarter end in UTC calendar days. Without it the report shows age and applies no freshness threshold. An optional `records` array replaces the examples entirely. Use the structure in [the SEC pairs](apex-screen-sec.json). These examples are a small reviewed sample, with no guarantee of complete filing or amendment coverage.

## How to review a pair

1. Check issuer identity, ticker history, SEC accession, acceptance time and Exhibit 99.1 against EDGAR. Use the two three-month columns in the consolidated statements. Normalize reported revenue to USD millions and GAAP diluted EPS to USD per share. Exclude annual and year-to-date figures, adjusted EPS, organic growth, constant currency measures and recurring revenue. PTC illustrates a fiscal fourth quarter and a divestiture that affects comparability. EW reports continuing operations separately.
2. Enter both fiscal years, quarter numbers and actual end dates. Inspect period lengths, reorganizations and restatements manually. The helper checks matching quarter numbers in consecutive years, end dates 350–380 days apart to allow retail calendars, the basis label and matching SEC citation paths. These checks cannot establish economic comparability or authenticate the transcription.
3. Include only information available at the decision. Each pair must come from the same accepted exhibit. Keep revisions separately. The helper excludes timestamps at or after the cutoff, uses the latest supplied period then available and flags conflicting values for that period. Resolve conflicts against the contemporaneous filing before using the numbers. No silent fallback to an older complete period.
4. Read `status` for revenue and `epsStatus`, when present, for EPS. Growth is 100 times the current-to-prior ratio minus 100, computed before display rounding. Missing values and nonpositive prior bases yield null. EPS growth reflects the issuer's rounded per-share figures.

An available result establishes arithmetic on supplied evidence only. Check the latest eligible filing, source permissions, actual scan receipt, exact metric definition and applicable strategy version independently. Keep the original scan unchanged. Record any corrected research separately with its timestamp and source.
