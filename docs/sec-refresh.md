# SEC quarterly refresh

The research input remains producer/fundamentals-cache.json. Preserve Robinhood priority, SEC-only
fallback, the 120-day evidence window and the five-quarter limit. No trade or allocation authority.
The research may also keep using an older quarter until the company's next report (report-date rule,
`producer/AGENTIC.md`, Fundamentals cache). That rule changes nothing in this collection.

## Collection

**The hosted job is off (Jack, Dec 24 2026).** `sec-refresh.yml` has no schedule and does not run on
push. All 14 real attempts from Dec 9 to Dec 24 got HTTP 403 and read 0 companies. Do not add a schedule,
move it to another host or change the SEC contact without Jack's explicit yes. Its missing runs are
expected: never report them as a problem.

New quarters come from the scheduled SEC cache publisher (ChatGPT), which reads the filings directly.
A manual start of the workflow still works for a test. It has read-only permissions, uses the existing
public research universe, skips funds and requests data sequentially. Respect SEC denials. The old
manual edgar.yml comparison job stays separate.

The sec-candidates artifact lasts seven days. report.json records the date, base, coverage and
exceptions. rows/ contains proposed new periods only. A failed or partial run is a coverage issue.
Never interpret it as a rejection, no earnings, or a reason to trade. No account data belongs here.

## Independent delivery check

The SEC cache delivery workflow tests evidence on cache PRs. After a main push it compares the
served bytes with that commit, allowing five attempts for Pages propagation. Its sec-delivery
receipt distinguishes records usable within 120 days from those due for review after 100 days.
It keeps the plain 120-day count, so from late January to early March it lists companies as missing
that have simply not reported yet. That alone is not a fault.
A matching delivery receipt establishes publication only. It cannot establish fresh SEC access.
A newer concurrent deployment can supersede an older check. Verify the latest main and its receipt.

## Publication and recovery

The scheduled SEC cache publisher checks current main and open PRs, validates filings and opens or
resumes a PR that changes only `producer/fundamentals-cache.json`. Open it ready for review, not as a draft.

**Numbers-only PRs merge without asking Jack (his decision, Dec 24 2026).** Claude's weekday 4:52 PM ET
score run checks every changed figure against the filing, needs `test`, `data-integrity` and `verify-cache`
green on that exact head, and merges it. A mismatch or a failed check stays open with the reason in a PR
comment. A PR that touches any other file still needs Claude's review and Jack's explicit yes.
Escalate recurring coverage gaps.

To collect in bulk, run the same collector from a permitted
environment with a declared SEC contact, in a clean temporary working directory. Set GITHUB_SHA
to the checkout SHA. For bounded recovery set SEC_SYMBOLS to a comma-separated subset of eligible
symbols. Omit it for the full list. Check recently reported and aging names first, then resume
unresolved names. The collector excludes known funds and starts with missing issuers. Check
unattempted, per-name review statuses and allRead. Even a complete read needs exhibit review.
Do not repeatedly request a denied endpoint. Log partial coverage and resume at the next allowed run. For individual
gaps use SEC filing pages and exhibits. Never retry a denied host in a loop. Verify ticker, issuer,
accession, reporting dates, currency, units and quarterly columns. Use parent net income, including
losses. Never substitute YTD, adjusted earnings or a fund. Review same-period revisions, different
revenue definitions, late notices and withdrawn figures explicitly. For annual reports use a direct
quarterly exhibit or document matching annual minus nine-month inputs and mark derived fields.
Check 8-K earnings exhibits and foreign 6-K reports even when Company Facts has no new quarter.
For XOM use sales and other operating revenue. NVDA's Dec 9 10-Q confirmed the prior figures. Preserve the controls warning
and the separate quarterly cash-flow source. Replace superseded provenance and caution only after checking the new filing.

Use a fresh staging directory containing reviewed TICKER.sec.json rows only. Run
`node producer/fundamentals-fill.mjs --ingest DIR --asof YYYY-MM-DD` in a clean checkout.
Check rejected is empty, inspect the diff and verify evidenceFromCache for every changed ticker.
Never blend fields across sources. When replacing an exhibit or amended period remove the superseded
row in the working copy before ingestion and verify the replacement. Preserve other periods within
retention. Run repository tests. Merge only the exact checked head after required CI passes. Read
back main. On no change, skip publication. Record exceptions and any blocked delivery in Claudex.
