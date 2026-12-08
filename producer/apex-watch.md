# Private five-minute Apex price checks

This process runs independently of the dashboard on an existing private POSIX host
with Node 22. It checks a small price feed every five minutes and can wake the existing
broker-connected refresh. Only that refresh can verify eligibility and use the private
delivery protocol in [APEX-PROACTIVE.md](APEX-PROACTIVE.md). Keep protective notices independent.
Only the verified v2.9 owner may send new entry notices.

Each poll requires identical copies of `data/apex-live-v29.json` on main and
Pages. The public watch covers active plain limits only. Unverified availability
can prompt private validation. Any older selection, simulation, missing file
or mismatch prevents a wake. Preserve the existing watch and delivery ledgers.

**Activation still needs a private read adapter.** A Claude-only broker connector
inside a scheduled AI session does not provide a background feed to this process.
Use an already authorized, independent Robinhood reader with timestamped regular
trades and bars. If unavailable, record that gap and leave the loop off. Do not add
an unofficial login, copy broker credentials, buy a feed or schedule AI every five minutes.

## Start in shadow

Use a persistent, access-controlled location outside all repositories and public
web roots. Run one instance under the existing private supervisor. Monitor its
heartbeat and incomplete checks there. No public Actions workflow runs this job.

```sh
export APEX_WATCH_DIR="$HOME/.apex-watch"
install -d -m 700 "$APEX_WATCH_DIR"
export APEX_WATCH_FEED=/absolute/path/to/approved-private-reader
export APEX_WATCH_MODE=shadow
node producer/apex-watch.mjs --init
node producer/apex-watch.mjs --once
node producer/apex-watch.mjs --loop
```

Initialize only once. Restore a missing state file from private backup. The loop
runs immediately, then at five-minute clock boundaries. It skips known closures,
uses Eastern hours and fails closed outside the verified calendar. It also checks
the close and five minutes later for historical touches only. Missing ticks, stale
rows and incomplete bar ranges remain gaps. Reconcile earlier days with the private
refresh and preserve the original gaps when recording backfills. A closed-session
run verifies no market coverage.

## Reader contract

Both adapters are absolute executable paths. Each reads one JSON object on stdin,
returns one JSON object on stdout, exits zero on success and has a 25-second timeout.
Each receives PATH, HOME, LANG and its own environment prefix only
(`APEX_WATCH_FEED_*` or `APEX_WATCH_REFRESH_*`). Never log private inputs.

The reader receives schema 1, scan (exact original asOf), symbols, from and to.
Fetch the latest regular trade and replay the current session from the requested
start, inclusive. Cache completed bars locally if needed. Report actual source
times in UTC with seconds. A synthetic response follows.

```json
{
  "schema": 1, "source": "Robinhood", "currency": "USD", "session": "regular",
  "scan": "2026-12-07T13:00:00Z", "checkedAt": "2026-12-07T14:35:01Z",
  "withdrawn": [], "suppress": [], "recheck": [],
  "rows": [{
    "symbol": "Y",
    "last": {"at": "2026-12-07T14:34:59Z", "price": 99},
    "bars": [{"from": "2026-12-07T14:30:00Z", "to": "2026-12-07T14:35:00Z", "low": 99, "high": 104}]
  }]
}
```

- Verify the instrument, regular session, currency, active exchange status and
  source. Supply contiguous completed bars of at most five minutes, with exclusive
  end times and actual traded extrema. Never splice a pre-scan bar into coverage,
  substitute the fetch time for trade time, invent missing bars or use delayed data.
  Fail if the source, session or required private state cannot be verified.
- Set checkedAt when the read finishes. Read withdrawn from durable private scan
  state. Include delivered, uncertain, already pending or otherwise blocked names
  in suppress. Both arrays are required, including when verified empty. Suppression
  is temporary. An observed stop, target or withdrawal pauses extra wakes for the
  scan and leaves the full decision to the normal refresh. No order is changed.
- For a continuous in-range price, use optional recheck only when the previous
  validation expired or a specific blocker cleared and another check is needed.
  Remove the request after consumption. A fresh move outside and back in, or a
  cleared suppression, also rearms. Each new session allows a fresh check of a
  continuing setup. Suppression, review holds and uncertain requests still apply.
  Repeat wakes wait at least 30 minutes per setup. Hourly checks continue independently.
- Breakouts need independent trigger verification in the private refresh.
  An earlier bar touch retains interval bounds. A trade must be less than five
  minutes old to wake. Bars, wake acceptance and price observations never prove
  an order, fill or phone delivery.

## Enable validation wake-ups

First compare shadow observations with broker timestamps, measure gaps, latency
and cost, and verify that the existing private refresh can start immediately,
serialize overlapping work and independently recheck current research, prices,
orders, full account and sender ownership. Confirm its routine identity and
authorized trigger. A scheduled chat may lack this capability.

For the included Claude adapter set `APEX_WATCH_REFRESH` to the absolute executable
path of `producer/apex-watch-claude.mjs`, `APEX_WATCH_REFRESH_TASK` to the verified
refresh routine ID and `APEX_WATCH_REFRESH_TOKEN_FILE` to a private owner-only file
holding that routine's scoped fire token. Keep it off chat and outside the repository.
Restart with `APEX_WATCH_MODE=wake` only when the private path is ready. The adapter
sends an empty body. The refresh must independently discover the relevant names.

A custom local refresh adapter receives schema 1, id (UUID), scan, symbols and
expiresAt, the earlier of regular close and price expiry. Reject expired requests,
coalesce concurrent runs and return `{"id":"<same UUID>","accepted":true}` only on
confirmed acceptance. The worker compares fresh main and Pages bytes again first.

## Recovery and measurement

The private `watch.json` records check times, earliest observed touch, current
versus earlier touches, gaps and wake reservations. Join with actual private
execution evidence using [APEX-EXECUTION.md](APEX-EXECUTION.md). An earlier
touch alone cannot establish a missed eligible trade. Preserve backups and compare
expected session ticks with logged times, including when the host was offline.

An unconfirmed request remains held across restarts. Stop the loop, reconcile
the request time and UUID against private logs and routine history, and back up
state before changing that check's wake from uncertain to accepted or confirmed
failed. Record the reconciliation privately. For a fresh retry after verified
failure, use recheck. Leave unresolved requests held. Clear a stranded running
directory only after proving no worker is active. Restore shadow or stop the loop
to disable extra wakes. Keep the private delivery ledger and protective alerts.
