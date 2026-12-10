# SEC quarterly refresh

The research input remains producer/fundamentals-cache.json. Preserve Robinhood priority, SEC-only
fallback, the 120-day evidence window and the five-quarter limit. No trade or allocation authority.

## Collection

SEC quarterly refresh runs Monday through Saturday at 07:37 UTC (02:37 Eastern standard time,
03:37 daylight time), on manual dispatch and when its collector or workflow lands on main.
The Saturday run covers Friday reports. The earlier slot leaves more recovery time. GitHub scheduling can be delayed. The job has read-only
permissions. It uses the existing public research universe, skips funds, refreshes SEC identifiers
each run and requests data sequentially. SEC_USER_AGENT may override the approved GitHub no-reply
contact. Respect SEC denials. The old manual edgar.yml comparison job stays separate.

The sec-candidates artifact lasts seven days. report.json records the date, base, coverage and
exceptions. rows/ contains proposed new periods only. A failed or partial run is a coverage issue.
Never interpret it as a rejection, no earnings, or a reason to trade. No account data belongs here.

## Independent delivery check

The SEC cache delivery workflow tests evidence on cache PRs. After a main push it compares the
served bytes with that commit, allowing five attempts for Pages propagation. Its sec-delivery
receipt distinguishes records usable within 120 days from those due for review after 100 days.
A matching delivery receipt establishes publication only. It cannot establish fresh SEC access.
A newer concurrent deployment can supersede an older check. Verify the latest main and its receipt.

## Publication and recovery

The scheduled SEC cache publisher reviews the latest trusted main run, checks current main and open
PRs, validates filings and opens or resumes a cache-only PR. This separate authenticated publisher
lets normal PR checks run without storing a personal token in Actions. An artifact alone changes
nothing in research. Claude should check the publisher and main before duplicating work. Keep the
existing fill available for unresolved filings and broker checks. Escalate recurring coverage gaps.

If hosted collection fails or the artifact is unavailable, run the same collector from a permitted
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
