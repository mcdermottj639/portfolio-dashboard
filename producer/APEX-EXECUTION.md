# Apex order fill scorecard

Run locally with Node 22 or later. Keep the source ledger, supporting evidence
and aggregate results private and outside this public repository. Pipe a
decrypted copy from approved private storage to stdin. The command reads no
broker connection and writes no files. It does not update orders, research
rules, the dashboard or the locked eval-1 experiment.

```sh
node producer/apex-execution.mjs < "$PRIVATE_LEDGER"
node producer/apex-execution.test.mjs
```

The test file has complete synthetic input examples. Run separate ledgers for
each method or rule version being compared. Preserve original evidence, prior
exports and corrections in versioned private storage. No automatic capture is
installed. The operator must verify sources, the completeness of the submission
list and the exchange schedule. A reference alone cannot establish authenticity.

## Input contract

Supply a JSON object with schema 1, book "Apex", mode "broker" or "simulation",
asOf, calendar and events. Use UTC strings such as 2026-12-07T14:30:00.000Z
for all instants. Exclude later evidence from historical exports. Never infer
a broker submission or fill from a recommendation, a quote touching the
limit, a holding change or a paper trade.

- calendar contains a source reference and days in continuous date order.
  Each day has an Eastern date (YYYY-MM-DD) and a close instant, explicitly
  null on weekends and closures. Include early closes and exceptional closures.
  Start on or before the earliest submission date. Include at least ten
  sessions after each submission, using scheduled times for future closes.
- events are sorted by occurrence. Each has a unique stable id, type, mode,
  at (effective time), knownAt (first documented availability, at or later
  and no later than asOf) and source (private evidence reference). Reuse the
  same underlying execution ID on replay so duplicates fail validation.
- recommend records rules and method labels. Link the original frozen decision,
  symbol, setup, levels, source timestamps and rationale in its supporting record.
  Use the original contemporaneous evidence time. Leave unverifiable calls
  outside this prospective ledger and count them separately as a coverage gap.
- submit references recommendation by id. Its own id identifies the order.
  Supply positive integer units. Use a common fixed scale per order for
  fractional shares. A replacement is another submission linked to the same
  recommendation. Reconcile the original order separately.
- fill references order by id and gives incremental units. Repeated partials
  accumulate. Retain exact prices and fees in private evidence.
- covered references order and affirms a complete reconciled history from
  submission through at. A single observation that an order is open is
  insufficient. Without coverage a mature unresolved order remains unknown.
- cancelled, expired and rejected reference order and require reconciled true.
  Record all earlier fills first. A fully filled order closes on its last fill.
  An unconfirmed cancellation request is never final.

## Interpretation

The unit is a submitted order. Replacements count separately. Recommendations
without a documented submission are counted separately and may lack evidence.
Day one ends at the first regular session close strictly after submission.
Count documented fills through that close inclusively, including any eligible
extended-hours execution since submission. Apply the same convention to closes
five and ten. Orders too young to reach a horizon are immature even if already
filled. Of mature orders, only those with reconciled evidence through the
horizon or a complete final history enter observed. A cancelled order with
a partial fill counts toward any and misses full. Rates divide by observed
and return null when it is zero. Always report unknown and immature alongside
the denominator. Missing histories can bias the rates.

This measures documented execution only. It cannot verify the evidence,
infer missing historical decisions, estimate returns, model slippage or
attribute idle capital. Simulated events need their own frozen fill assumptions
and dated market evidence. Preserve the separate live-versus-paper comparison.
