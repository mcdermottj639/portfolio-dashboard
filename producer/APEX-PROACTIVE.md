# Proactive Apex

The existing broker-connected refresh owns private checks. Its server-side prompt and
notification permission must be updated separately. This code alone cannot start a job,
deliver a push, verify the broker or provide continuous monitoring. Use the current
refresh cadence. No second research writer, paid feed, credentials change or trade.

## Before the normal encrypted build

1. Use the authentic current weekly file and the existing read-only self-directed book.
   Compare the served scan with main. Track only selected, tradable targets. Ignore paper,
   alternatives and owner-managed names. Keep existing exits and urgent protective
   alerts independent. Retain the first recommendation time across carryovers.
2. Include each selected symbol in the regular quote fetch, even when unheld. Preserve
   actual regular trade time in last_trade_at and its matching last_trade_price. Check
   timestamped session lows since the last successful check for missed touches. Respect
   holidays, early closes and gaps. Keep missed touches for evaluation. A prior low,
   stale trade, after-hours print or unverified breakout sequence cannot authorize Ready.
3. Only when a current trade is in range, obtain the live executable ask and recheck
   the whole proposed book together. Use the unchanged Apex rules and exact whole-share
   sizing. Verify available funds after pending commitments, margin and maintenance,
   concentration, exposure, risk/reward at the original limit, earnings, wash restrictions,
   tradability, thesis and independent exit priority. Reconcile all open orders including
   older GTC, advanced legs, partial fills, cancellations with fills, and actual executions.
   Verify account identity, order coverage, paging and the absence of conflicting orders.
   Follow existing tax restrictions. Keep other books and IRAs out of sizing.
4. Start each run with fresh ignored inputs. Write producer/raw/apex-checks.json only
   from verified private evidence. If uncertain, omit the row. Never manufacture timestamps
   or mark every check true by default. Keep source references in private task storage.
   Missing input produces no new ready entries. Private checks expire five minutes after
   the oldest evidence, or at regular close if sooner. This is a freshness limit, unrelated
   to the polling frequency. Refresh stale evidence before building. Do not extend it.
5. File format is an object with schema 1, scan (original asOf), withdrawn (array of
   invalidated symbols) and rows (array). Carry withdrawals forward for the same scan in
   task storage, including on runs with zero approvals. Withdraw on confirmed invalidation.
   A temporary missing input simply withholds readiness. Check the five-session review
   independently and never cancel an order. Each approved row requires all fields below.

| Fields | Evidence |
| --- | --- |
| book, symbol, scan, version | Literal Apex, ticker, scan asOf, rulesVersion |
| qty, limit, trigger, stop, tp1, orderType | Exact approved shares and unchanged research terms |
| ask, askAt | Executable ask and actual zoned quote timestamp |
| accountAt, ordersAt, checkedAt | Oldest underlying account and order read times, then review completion, all zoned ISO |
| triggerAt | For breakouts, proved trigger time before the in-range observation |
| account, allOrders, noConflict, exposure, buyingPower | Explicit true only with fresh evidence for each check |
| earnings, wash, thesis, tradable, exits | Explicit true only if each independent review passed |

The build recomputes the proposal using the current account and requires the same quantity.
Only accepted checks and paused symbols enter the encrypted account payload. The browser
rechecks its own complete model and expires the display. A mismatch means investigate
and withhold. Use the synthetic tests for examples. Never copy fixture values into a run.

## Private delivery and cutover

- Keep the existing hourly price watcher as the single entry notifier during shadow testing.
  Never forward the separate entry file through the unconditional protective alert loop.
  Confirm that the actual scheduled prompt reads this protocol and that it can access
  all required data, private durable storage and the existing phone push channel.
- After a successful verified publication, check the live scan, encrypted publication
  identity and generatedAt. Recheck the price, account and actual orders before dispatch.
  Withhold on any mismatch, closed market, missing coverage, changed terms, expired
  evidence, pending order or new fill. A fresh run can qualify again. Do not infer a fill.
- Maintain a single private durable delivery ledger across fresh checkouts. Serialize
  dispatch. Restore producer/raw/apex-delivery-private.json with schema 1, publishedAt
  equal to the verified generatedAt, and delivered and uncertain arrays of keys.
  Initialize once during setup. If later missing or unreadable, suspend new pushes.
  Run node producer/apex-notify.mjs. It reads the current ignored apex-ready-private.json
  and writes only unexpired, unsent candidates to ignored apex-send-private.json.
- Compare each candidate with the private whole-book decision. Verify dashboard parity
  during commissioning. Never send test trades or real test recommendations. Test a
  clearly labeled synthetic notification on the owner's closed app through the existing
  private channel. Confirm receipt, expiry, no duplicate on retry, and suppression on an
  open order, missed touch or stale input. If device receipt is unknown, stay in shadow.
- Follow the single-sender ownership marker in the shared handoff. Send only while the
  private producer owns entry notifications. Check ownership again immediately before
  sending. Reserve the key in durable uncertain storage before sending. Verify the
  reservation, freshness and session. Send the candidate once to the owner only.
  On confirmed delivery move its key to delivered. Retry a definite failure only with
  fresh evidence. Reconcile ambiguous delivery before retrying. Keep protective alerts.
- Keep timestamps for selection, first touch, check, alert, actual submission and fills,
  partial quantities, cancellations, missed entries and coverage gaps in private storage.
  Share a minimal dated summary in the existing private handoff for the Lab. Use the
  existing execution scorecard and forward comparison. Preserve frozen paper history.
  Never publish raw inputs, messages, account state or private ledger keys.
- If the connector lacks an ask timestamp, order detail or timely evidence, report the
  precise gap once and retain the hourly price-only fallback. Do not relax checks.
  A faster phase requires an approved timestamped feed and a way to trigger immediate
  private refresh. Test latency and cost first. Do not run a full AI scan every five minutes.

## Rollback

Stop only the new private entry sender, restore the fallback ownership marker and
remove optional proof input. Preserve protective alerts, research, order history and
the delivery ledger. A code rollback uses a reviewed revert with advanced shell version
and regenerated integrity.
