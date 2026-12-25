# Data-source registry

Owner decision, Dec 2 2026 (Jack): FMP and Alpha Vantage are removed as data sources because of their
licensing terms. This file is the single list of where market and company data may come from, what each
source allows, and where its data may be stored. Add a source here, with its terms checked, BEFORE any
code or scheduled task uses it. "Publicly reachable" does not mean "free to reuse".

This is an engineering record of published terms as read on the date shown. It is not legal advice and
it does not settle how any provider classifies the account owner.

Status words: **APPROVED** (terms read, use fits them) · **REMOVED** (do not call, do not publish) ·
**OPEN** (in use, terms question unresolved) · **UNVERIFIED** (terms not read yet; not approved for new use).

| Source | Status | Used for | Public files allowed? | Terms read |
|---|---|---|---|---|
| SEC EDGAR (data.sec.gov, sec.gov) | APPROVED | Reported company financials, filings | Yes | Dec 2–3 2026 |
| Financial Modeling Prep (FMP) | REMOVED | (was: quarterly statements) | No | Dec 2 2026 |
| Alpha Vantage | REMOVED | (was: macro, overview, earnings, statements, daily closes) | No | Dec 2 2026 |
| Robinhood market data (connector) | OPEN | Prices, bars, quotes, fundamentals, scanner, earnings calendar | Not cleared | Dec 2 2026 |
| Kalshi public API | UNVERIFIED | data/predictions.json (owner has said prediction markets can be removed) | Not cleared | not read |
| Finnhub | UNVERIFIED | Optional supplementary fundamentals/flow (key-gated) | Not cleared | not read |
| Yahoo Finance / Stooq (keyless) | UNVERIFIED | VIX fallback in producer/railway/fetch_rh.py | Not cleared | not read |
| BLS, BEA, U.S. Treasury | UNVERIFIED | Candidate macro replacements for Alpha Vantage | Not cleared | not read |
| FRED (St. Louis Fed) | UNVERIFIED | Candidate only; do not assume it is unrestricted | Not cleared | not read |

## SEC EDGAR — APPROVED

- Reuse: the SEC's webmaster FAQ states that government-created content on sec.gov and EDGAR public
  filing content are free to access and reuse. <https://www.sec.gov/about/webmaster-frequently-asked-questions>
- Automated access: scripted access is allowed; declare a User-Agent with a contact; stay at or under
  10 requests per second. <https://www.sec.gov/os/accessing-edgar-data>
- The active collection path is direct reading of filings by the scheduled publisher, described in
  [SEC quarterly refresh](sec-refresh.md). The hosted jobs sec-refresh.yml (off since Dec 24 2026) and
  edgar.yml are manual only, because the SEC answers them with HTTP 403. Their files are not the live
  fundamentals cache.
- Storage, redistribution, research and grading use are permitted for public filing content.
- Never estimate missing fields or treat missing as zero. Review annual fourth-quarter calculations
  and foreign issuer exhibits against the underlying filing before publication.

- `data/company-numbers.json` (Dec 25 2026) holds filing facts only: `node producer/company-numbers.mjs plan` lists the names that are due,
  `build` merges saved `get_sec_filing_facts` / `get_sec_filing_index` replies, `check` redoes every ratio. The nightly Analyze lab task keeps
  it current (Jack, Dec 25 2026): it asks the filing source about the due names, at most 40 a night, and publishes the file in a pull request
  that changes nothing else. A rebuild never swaps a row for a thinner one of the same quarter, and each name carries the day it was last checked. Reading a filing page on sec.gov is
  fine when it opens normally (Jack, Dec 25 2026). Stop at a denial; the blocked daily job stays off.

## FMP — REMOVED

Terms effective Nov 17 2026 <https://site.financialmodelingprep.com/terms-of-service>: no publishing or
display to others (Terms 2.3.1, ADUP 3); no standalone stored copy, archive or database (ADUP 4(c), AI
Policy 3(c)); no use to benchmark, evaluate or calibrate any AI or ML system (AI Policy 1); individual
plans are for non-professional users (Market Data Terms 2). Do not call the FMP connector or API. Do not
write FMP figures to any file.

## Alpha Vantage — REMOVED

Terms <https://www.alphavantage.co/terms_of_service/>, section 2(a)(iv): a person employed by or
affiliated with a financial planning advisor, investment advisor, registered representative or securities
broker-dealer is a commercial user whatever the purpose. Do not call the Alpha Vantage connector or API.
Do not write Alpha Vantage figures to any file.

## Robinhood market data — OPEN

Customer Agreement revised Nov 2 2026, Market Data Addendum (pp. 37–38)
<https://cdn.robinhood.com/assets/robinhood/legal/Robinhood-Customer-Agreement.pdf>:

- Market data is for personal, non-business use directly related to the platform or the account.
- It may not be provided, retransmitted, redistributed or published to any other person.
- A "Securities Professional" includes a person registered or qualified with the SEC, a state securities
  agency, or a securities exchange or association; a person who is or might be one must contact Robinhood.

Open questions, owner's to resolve with Robinhood: account classification; whether keeping bars for
grading and research is within "directly related to the account". Until resolved: no NEW plaintext public
file may carry Robinhood quotes, bars or scanner values, and existing ones are listed below.

## Public files holding provider data today (Dec 3 2026)

| File | Provider data | Plan |
|---|---|---|
| `data.json` | Encrypted payload (account + market data) | No change |
| `producer/fundamentals-cache.json` | 44 FMP rows, 23 SEC-filing rows (via Robinhood tools) | Rebuild from `edgar-cache.json` once coverage is verified, then drop FMP rows |
| `producer/agentic-target.json` | 18 evidence rows citing FMP / Alpha Vantage (Dec 1 target) | Clears when the next research target is written from SEC-only evidence |
| `data/business.json` | 12 reference closes citing Alpha Vantage | Re-source or remove the reference closes |
| `data/apex-paper-v29.json`, `data/apex-targets.json` | Robinhood scanner quotes and indicators | Decide after the Robinhood question: encrypt into `data.json` or strip price fields |
| `data/predictions.json` | Kalshi public API | Remove with the prediction-market cut |

`producer/public-data-guard.test.mjs` fails the test suite if any other plaintext JSON file gains a row
sourced from FMP or Alpha Vantage, and warns if one of the three legacy files goes above its count.

## Git history

Checked Dec 3 2026 over 2,377 commits (back to Jun 18 2026), file names only for most paths.

- `producer/fundamentals-cache.json` was first committed Dec 2 2026. Every FMP row in history dates from
  Dec 2–3 2026. `producer/macro.json` holds hand-copied FOMC/CPI dates from cited public calendars, not
  provider data.
- NOT yet inspected: old versions of `producer/agentic-target.json`, `data/business.json`, the Apex files
  and research JSON for Alpha Vantage / FMP / Robinhood values, and whether `data.json` was ever committed
  unencrypted.

Remediation plan (nothing here has been run; rewriting history needs the owner's explicit yes):

1. Finish the inspection above and list every commit range that holds restricted values.
2. Replace the live rows first (so the current tree is clean), then decide on history.
3. Option A, leave history: restricted rows stay reachable in old commits of a public repo.
   Option B, rewrite: `git filter-repo` on the listed paths, force-push `main`, delete stale branches
   (many old `claude/*` branches exist), re-run GitHub Pages; every open PR and every scheduled task's
   clone habits must be rechecked; forks and caches outside our control are not fixed by this.
   Option C, make the repository private and serve the site another way: stops public reach of history
   in one step but changes hosting (GitHub Pages on a private repo needs a paid plan).
4. Whichever is chosen, record it here with the date.
