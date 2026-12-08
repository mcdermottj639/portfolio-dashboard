# Independent Apex price alerts

[Set up the free accounts, install the monitor and pair the phone](setup.md).

The dashboard button alone cannot run a background job. The optional Worker
runs on Cloudflare, including when the dashboard and PC are closed. It uses
zero AI calls per poll. It follows the existing weekly selection. If that
selection goes stale, it stops issuing new observations. It never needs a
Robinhood login, portfolio passphrase, Claude session or order permission.

## What you receive

A generic notification opens **Apex → Price alerts**. Unlock Portfolio for the
symbol, watched limit and observed IEX minute. A touch can be old, withdrawn by
a private review, already covered by an order, or outside the range by the time
you see it. Verify the current price, order history and full account separately.
Only the existing private checks can establish eligibility. Keep protective
alerts running independently.

[Alpaca Basic](https://docs.alpaca.markets/us/docs/about-market-data-api)
covers one exchange. Prices and coverage can differ from Robinhood. The Worker
checks identical weekly files on main and Pages, verifies regular trading hours
and scans completed one-minute IEX bars for selected symbols. Breakouts require
an earlier trigger bar. It never infers the path between the high and low. It
replays the session to catch brief or late-reported touches. Missing bars,
expired data, exits and uncertain outcomes cannot become recommendations.
Private-only withdrawals and open orders are invisible to this independent
feed. It does not write to any broker, dashboard data, trade model or research.

## Usage and privacy

- A normal session has 78 five-minute intervals. One additional check five
  minutes after close catches late bars. A batch usually covers every symbol.
  Pagination is bounded. The calendar skips holidays and shortens early closes.
  The UTC timer also fires inexpensive clock checks outside the session to
  accommodate daylight saving. Delivery and exact timing are never guaranteed.
- Use only [Workers Free](https://developers.cloudflare.com/workers/platform/limits/)
  and the [SQLite Durable Object free allowance](https://developers.cloudflare.com/durable-objects/platform/pricing/).
  Confirm the plan before setup. Other activity shares limits. A quota, CPU or
  data-provider limit can interrupt checks. Do not upgrade automatically.
- The private object stores one revocable subscription, signing keys, hashed
  credentials, the last check, the latest 50 observations and per-setup
  suppression records. Ambiguous delivery stays reserved. A provider acceptance
  does not establish phone receipt. An app disconnect revokes the device and
  keeps the suppression history. Treat the subscription endpoint as a secret.
- The device stores a wrapped, revocable token in origin storage. Other scripts
  on the same GitHub Pages origin must be trusted. Pair only with your own Worker.
  Never put secrets in GitHub, shared notes, screenshots, links or chat.

## Commissioning and single-sender handover

The initial mode is **shadow**. It records observations and permits a deliberate
device test. No automatic price notifications go out. Keep the existing hourly
ChatGPT price watcher until the following checks succeed.

1. Pair the phone. Send one test and close the dashboard. On receipt, open the
   notification or refresh the inbox and confirm receipt. This channel needs its
   own test, independent of Claude's earlier test. Verify that the device shows
   the confirmation. Check the last run and IEX coverage during an open session.
   Resolve errors, compare observed times and check actual free-tier CPU usage.
2. Coordinate a single sender in the private Portfolio handoff. Keep Claude
   entry dispatch in shadow. Do not give Claude the ownership marker while
   independent price pushes are active. Pause and verify the hourly GPT entry
   task, let any active run finish, and record the transition. Leave all unrelated
   tasks and protective alerts alone. The Worker cannot read the private handoff
   or pause another service. The GPT/Claude marker alone cannot disable it.
3. Prefer switching between weekly scans, before the next open. For a midweek
   switch reconcile every previously alerted or uncertain setup. Set the
   **secret** PRICE_SUPPRESS to their comma-separated lowercase setup hashes,
   computed as in feed.mjs deliveryKey and apex-ready.mjs. If reconciliation
   is incomplete, defer switching. Past shadow touches are never replayed.
4. In the dedicated Worker's Settings → Variables and Secrets, set
   PRICE_OWNER_FROM to a future whole UTC hour after phone confirmation, in
   the format YYYY-MM-DDTHH:00:00Z. Deploy that change. Leave PRICE_DISABLED
   absent. Use an upcoming hour before trading starts to avoid a coverage gap.
   Check **Refresh** in the inbox after that hour. Verify live mode and a recent
   market check. Only observations from that time onward can trigger a push.
   A replacement subscription requires fresh receipt and a new future hour.
5. Record the first real observation, phone receipt and next check without a
   duplicate. An empty session proves no delivery. Keep observations separate
   from actual executions. Never manufacture an order to exercise the system.

## Stop or recover

Set PRICE_DISABLED to 1 and deploy to stop new checks and pushes. Remove
PRICE_OWNER_FROM before re-enabling checks in shadow. Verify the state in the
inbox and reconcile outstanding observations before restoring another sender.
In particular, never resume the hourly watcher for the same setups without
carrying prior suppressions forward. If in doubt, wait for the next weekly
selection. Turning off the dashboard alone cannot stop the server. To retire
the service completely, remove its cron trigger and revoke the paper key.
Preserve the private suppression history. Never delete the object to retry
a notification. A code rollback uses the repository's reviewed release process.
