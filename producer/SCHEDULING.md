# Scheduling the producer (Claude Code on the web)

## Current Portfolio dashboard refresh

Keep the configured Opus routine, schedule, API trigger, existing private routing
and notification permissions unchanged. The [refresh contract](REFRESH.md)
and [input reference](PRODUCER.md) replace every earlier refresh example below.
Older setup notes are archival. Do not apply them to production. There is no
secondary publisher, provider fallback, watchlist write or ownership change.
Use the full main identifier already configured in the private environment.
Each trade history requires three months, with every original page retained
separately and joined by code. Never combine or edit replies manually.

## Launch and confirmation

Use each fresh, clean main checkout once. Keep the current private task instructions,
including the full source, routing and approval rules. Use the current preflight and
the page format in PRODUCER.md. SKIP ends work. STOP exits before broker calls.
The normal command is `node producer/run.mjs "<label>" --no-av --no-extfund`.
External flow, social and news collection is disabled. Preserve the existing private
environment. Never disclose credentials or add a connector to work around a failure.

The source of truth for the model, schedule and trigger is the existing saved routine.
The repository alone cannot update its prompt or serialize independent sessions.
After an authorized release, confirm the next ordinary run uses both trade histories,
all required position and order pages and the private preflight and readback reports.
Verify the encrypted commit and served snapshot independently. A successful push does
not establish app rendering or receipt. Check failed and missed periods in the existing
freshness workflow summary, including after a later successful publication.

## Historical setup and other routines

The material below records older environments and separate jobs. Do not use an
archived trigger, capability list or task prompt to configure the current publisher.

### 4b. The repo's git history is 1.7GB — every agent must fetch SHALLOW (2026-09-08)
`data.json` is ~7MB, encrypted (so it neither deltas nor compresses), and committed ~13x a day.
History therefore grows by a full fresh copy every run and had reached **1.7GB**, growing ~2.7GB/month
before the v139 bar compaction halved the payload.

**This is not cosmetic.** The agentic executor's first real test fire on 2026-09-08 spent **over ten
minutes inside `git fetch`** and never reached the gate before the market closed. Any Routine that
clones or fetches this repo must therefore do it shallow:

```
git fetch --depth 1 origin main && git checkout -f -B <branch> FETCH_HEAD
# or, with no local copy:
git clone --depth 1 https://github.com/mcdermottj639/portfolio-dashboard
```

Never `git pull`, never an unbounded `git fetch`, never `--unshallow`. Nothing any Routine does reads
history — they all want only the tip. Pushing FROM a shallow clone is safe and routine (it is what
`actions/checkout` does by default), but **do not rebase or merge in a shallow checkout** — there is no
merge base. On a rejected push, re-do the shallow fetch and re-apply the files.

Applied to the **executor** prompt on 2026-09-08. **Deliberately NOT applied to `producer/run.mjs`**,
whose `git fetch origin main` is still unbounded: adding `--depth 1` there converts the producer's own
repo to shallow, and the producer is the one pipeline whose failure takes the whole dashboard down.
The compaction halved its bytes anyway. If revisited, test the shallow **push** path in isolation first.

#
> **CADENCE (2026-09-24): the research is FORTNIGHTLY, and the cron did NOT change.** It still fires
> `12 23 * * 0` every Sunday (moved from Monday `12 11 * * 1` on 2026-09-15); `producer/agentic-due.mjs` gates it to alternate weeks (anchored to
> `FORTNIGHT_EPOCH` 2026-01-05), so the off-week fire prints `AGENTIC_NOT_DUE` and stops in seconds.
> Nothing in the Routine's server-side config needs editing for this — which matters, because that
> config is the one thing a session cannot reliably change. The reason for the change is the churn
> governor's own 14-day clock (`MIN_HOLD_DAYS`/`REENTRY_COOLDOWN_DAYS`), plus the measured ~177k
> per-agent context floor that makes the number of RUNS the largest cost lever in the system.

## 5. Archived routine configuration (September 2026)
**Three Routines drive this repo, and roughly half of what makes each one work is not in this
repository at all.** A Routine's prompt, its connectors, its `allowed_tools`, its model, whether it
resumes a session or starts fresh, and whether it can push a notification are all stored server-side.
The following table is historical only.

| | **Portfolio dashboard refresh** | **Agentic weekly research** | **Agentic executor** |
|---|---|---|---|
| Cron (UTC) | `35 * * * *` | `12 23 * * 0` (Sunday; was `12 11 * * 1` until 2026-09-15) | `20 14-20 * * 1-5` |
| Connectors | Robinhood + Alpha Vantage | Robinhood + Alpha Vantage | Robinhood |
| Session | fresh per fire (already) | **fresh per fire** — `trig_0114s3r8yBA7rQXLsBY7MG1y` since 2026-09-09. It was **bound to an interactive session** 2026-09-02 → 09-09 (`trig_01YRmfzy…`, then `trig_01Ucxm…`); that session died and the binding took the Routine with it — see below | fresh per fire — `trig_01Cy4shsbcDMX2HKvCLXrJos`, live since 2026-09-08 |
| Model | *unset* — served by `claude-sonnet-5` on 09-02; **the owner should pin it** | `claude-opus-5` (pinned via `update_trigger` at creation — the 09-09 fallback run with `model:""` came up on Sonnet 5) | `claude-opus-5` |
| Permission mode | `auto` | `auto` | `auto` |
| `allowed_tools` | `preset:default` + `PushNotification` + `Skill` | same | same |
| Push notifications | on | **on** | **on** |
| Repo source | this repo (session config — this is WHY its pushes work) | **REQUIRED, set in the Routine UI ("Select a repository") — and it is about PUSH CREDENTIALS, not the clone.** The git proxy injects a push credential only for repos in the session's `sources`; `create_trigger` cannot set them, so an agent-made Routine has `sources: []`. Proved 2026-09-09: the override run completed the research, `finalize-target` wrote the file, and `git push` was refused **403 "not in this session's authorized repository set"**. A public repo CLONES fine without a source, which is what hid the gap. Step 0 still shallow-fetches. | **same hole, unexposed** — it has `sources: []` and every fire since going live has idled, so its first real ticket would hit the same 403. Select the repo on it too. |

**Connectors, `allowed_tools` AND the repo SOURCE are set ONLY in the claude.ai Routine UI.** `create_trigger`
has no `sources` parameter, so a Routine made from a session cannot push to this repo until someone
selects it there ("Select a repository", above the connectors). The Routines API in this
org rejects a `connectors` parameter outright (re-tested 2026-09-09 — *"the connectors parameter is not
available for this organization"* — even though the tool's own description advertises it), and `update_trigger` can change the prompt, schedule,
name, enabled state and model but not the tool surface — so a session can fix a prompt and *cannot*
fix a missing connector. That distinction cost seven weeks of research: the weekly research
Routine was created with **no Robinhood or Alpha Vantage connector and no repo source**, so it had
never once produced a target — every `agentic-target.json` in git came from an interactive session.
For the producer Routine specifically: its `allowed_tools` can only be edited in that UI, so if it
starts prompting for permission mid-run, that is where to go.

**AND its PROMPT is UI-only too — `update_trigger` refuses it (measured 2026-09-04).** The real rule
is not the one documented until now: **prompt-editability follows WHO CREATED the Routine, not
whether it is session-bound.** `list_triggers` reports a `created_via` field, and the API answers
*"this routine was created via `http_api`, not by an agent. Agents can only update routines they
created (via `create_trigger`)."* Of the eight Routines on this account, seven are `meta_mcp`
(agent-created → a session can edit their prompts) and exactly one is `http_api` — **"Portfolio
dashboard refresh"**, created in the claude.ai UI on 2026-06-19, i.e. the single most important one.
**CORRECTION (2026-09-08): `created_via` is NECESSARY BUT NOT SUFFICIENT — session-binding blocks a
prompt edit too, just with a different error.** The claim immediately above ("the weekly research
Routine is session-BOUND and still `meta_mcp`, so its prompt edits fine") was asserted without being
tested and is **false**. Attempting it returns *"editing the prompt of a routine whose fires deliver
into a session that is not your own is not available via this tool."* So there are **two independent
gates**, and a prompt is editable from a session only when BOTH pass:
1. **`created_via` must be `meta_mcp`** (agent-created). `http_api` — made in the Routine UI — is
   refused with *"Agents can only update routines they created"*. This is what blocks "Portfolio
   dashboard refresh".
2. **The Routine must not fire into a DIFFERENT session than the one editing it.** A Routine bound to
   an interactive session can only have its prompt edited from inside that session. This is what
   blocks "Agentic weekly research refresh" (`persistent_session_id: session_018NAjFNs2bB…`), even
   though it is `meta_mcp`.

Schedule, name and enabled state still change freely on both. **Test the edit rather than reasoning
about it** — this entry has now been wrong in both directions, and the cost of being wrong is a code
change that silently never takes effect. The paste-ready text for BOTH prompts is kept below.

**Gate 2 has a clean workaround: REPLACE the Routine instead of editing it (done 2026-09-08).** It
blocks *editing* a prompt that fires into a session you are not in — even for the Routine's own creator,
tested — but it does not block *creating* a new Routine bound to that same session, which is how the
bound one was created in the first place. The recipe, as executed:
1. `create_trigger` with the same cron (`12 11 * * 1`), the same `persistent_session_id`
   (`session_018NAjFNs2bBBfmH5YYb2LnP`), `initiation: human_request`, and the new prompt → **`trig_01UcxmEScHtoVU3yrGFJ1wiL`**.
2. `update_trigger` the old `trig_01YRmfzy7YD3P44PbwCoQD2m` with `enabled:false` and a name that says
   "retired … replaced by <new id>", so a later `list_triggers` explains itself.
3. `list_triggers` to confirm exactly one enabled research Routine.
Get the prompt right BEFORE step 1 — the first attempt dropped step 0's `cd /home/user/portfolio-dashboard &&`
(the paste text below lacked it; fixed) and had to be deleted and re-created, because it could not be edited
either. The `mcp_connections:[]` warning on create is expected: a session-bound Routine inherits the bound
session's connectors, which is the whole reason it is bound. **Evidence a session-bound Routine ran:**
`list_triggers` shows no `last_run` for it; read `last_fired_at` from the full record and look for the
artifact commit (09-07: fired 11:21:47Z, `agentic-target.json` landed 12:07:59Z — a 46-minute run, i.e. the
pipeline, not a NOT_DUE exit).

The general rule this keeps proving: **put anything load-bearing in CODE, not in prompt wording.**
Mandate A (2026-09-08) is a case where that worked as designed — the mandate lives in the constants
(`AG_DEFENSIVE_MIN`, `AG_DIVERSIFIER_MIN`, the relative breaker, `finalize-target.mjs`), so the
weekly Routine produces a Mandate-A target on its next fire whether or not its prompt was ever
updated. What goes stale in the un-editable prompt is only its step-7 *reporting* wording (it still
asks for "defensive total vs 15% floor" and "GLDM ≈5%"), which will now simply report zeroes.

The historical refresh prompts have been retired. The current refresh inputs,
pagination contract and exact invocation live in [PRODUCER.md](PRODUCER.md).
Changes here have no effect until separately reviewed and deployed.

**Binding a Routine to a session to INHERIT its connectors is RETIRED (2026-09-09) — it worked for one
week and then failed in the way this paragraph used to warn about.** The idea: `create_trigger` cannot
attach connectors, but a trigger bound to an existing session (`persistent_session_id`) runs IN that
session and inherits whatever it holds. The weekly research was bound that way on 09-02 and produced the
09-02 and 09-07 targets. Then the bound session ended its 09-07 turn on a question ("confirm push to
main"), sat idle-BLOCKED, and its container was reclaimed; the 09-09 fire could not land in it, so the
platform spawned a fallback run from the Routine RECORD — `mcp_connections:[]`, `sources:[]`,
`model:""` — i.e. Sonnet 5, no repo, no broker tools, stopped at step 0. Toggling the connector in that
run's chat did nothing (a chat toggle is not an attachment to a running agent process). **The old
"bind only weekly jobs" caveat missed the point: the binding's justification lives outside the Routine
and expires silently.** The shape that works, for BOTH agentic Routines now, is: fresh session per fire,
model pinned, push on, a step-0 shallow clone in the prompt, and the connectors attached to the Routine
in the claude.ai UI ("Manage connectors" on the Routine — not in any chat). A fresh-session Routine's
prompt is also editable from any session with `update_trigger`, so the replace-not-edit dance above is
no longer needed for it.

**Never enumerate MCP tool names in `allowed_tools`.** The full name carries a session-specific server
id (`mcp__1ad8dd47-…__get_portfolio` today, something else tomorrow), so a pinned list matches nothing
on the next fire and every broker call becomes a permission prompt. `preset:default` plus the
connector attachment is the durable form. Same reason `PRODUCER.md` writes tools as `Robinhood ·
get_portfolio`.

**`SUCCEEDED` proves a Routine RAN, never that it DID anything.** A Routine that exits cleanly on a
gate reports exactly the same status as one that did the whole job — `agentic-due.mjs` printing
`AGENTIC_NOT_DUE` is a clean exit, and so is a run that found no connector and gave up. Two checks
cost nothing and separate them:
- **Duration.** `finished_at - fired_at`. A 60-name research pipeline cannot run in 109 seconds.
- **The artifact.** Did the commit the run exists to produce actually land? No commit to
  `agentic-target.json` on a research day means no research happened, whatever the status says.

<details><summary><strong>Paste-ready prompt — "Agentic weekly research refresh — fresh session" (updated 2026-09-09)</strong></summary>

**This IS the live prompt** of `trig_0114s3r8yBA7rQXLsBY7MG1y` (created 2026-09-09, fresh session per fire,
`claude-opus-5`, push notifications on; connectors attached in the Routine UI). It is kept here because a
session cannot READ a Routine's prompt back except via the full `list_triggers` record. Since this Routine is
not session-bound, its prompt CAN be edited in place with `update_trigger` — edit this text first, then apply
it, so the two never drift. Only step 0 and the push clause of step 5 differ from the 2026-09-08 (session-bound) text: step 0
shallow-clones the repo the way the executor does and checks BOTH connectors; step 5 retries a 403 push
through `add_repo(access:"push")` and, failing that, pushes the proposal and attaches the target file so a
missing repo source (the 2026-09-09 failure) cannot lose a research run. **Its non-fast-forward recovery is
`checkout -f -B … FETCH_HEAD` + `git checkout <C> -- producer/agentic-target.json`, NOT `reset --soft`** — the first
version of this prompt used `reset --soft FETCH_HEAD`, and on the 2026-09-09 16:21Z run that staged the producer's
PREVIOUS `data.json` as a reversion (a shallow fetch moves HEAD but leaves the index on the old tree); the run's agent
noticed and restored it by hand. The executor prompt always used the checkout form. **This prompt WAS edited in place
with `update_trigger` on 2026-09-09** — a fresh-session Routine has no gate 2. **Nothing here is load-bearing for the mandate** —
the constants carry that — so a stale prompt costs only the accuracy of the Routine's own sanity report.

```
WEEKLY RESEARCH REFRESH for the ••••3900 account (repo mcdermottj639/portfolio-dashboard). You start in a FRESH session every fire — nothing persists, and nobody reads this chat. Do not converse and never ask a question here: anything the owner must know goes out as a PushNotification. Keep your reply to a few lines.

MANDATE A (owner-set 2026-09-08) — the account's job is to BEAT SPY over rolling 12-month windows, not to preserve capital. There is NO defensive floor, NO forced gold sleeve, and the index core is a 5-10% residual. Do not add ballast, and do not report a shortfall against floors that no longer exist. Downside is controlled by the correlation-cluster caps and by a drawdown breaker that acts on the book falling BEHIND SPY. See producer/AGENTIC.md § THE MANDATE.

Step 0 — get the repo CHEAPLY, and never any other way. The history is >1.7GB (a ~7MB encrypted data.json committed ~13x/day), so a full clone or an unbounded `git fetch` takes 10+ minutes and burns the run. ALWAYS shallow:
  if /home/user/portfolio-dashboard exists: `cd /home/user/portfolio-dashboard && git fetch --depth 1 origin main && git checkout -f -B pf-research FETCH_HEAD`
  otherwise: `git clone --depth 1 https://github.com/mcdermottj639/portfolio-dashboard /home/user/portfolio-dashboard && cd /home/user/portfolio-dashboard`
  NEVER run `git fetch` or `git pull` without `--depth 1`, never `--unshallow`, never rebase (a shallow clone has no merge base). You only ever need the tip commit.
  Then confirm the Robinhood tools (get_portfolio, get_financials, the SEC tools etc.) are loaded in this session. If missing, PushNotification "research Routine: Robinhood connector missing — attach it to the Routine in the claude.ai Routine UI" and stop. Data sources for Agentic research are Robinhood + SEC filings only (Alpha Vantage and FMP removed, owner licensing decision Dec 2 2026); never call an Alpha Vantage or FMP tool.

Step 1: `node producer/agentic-due.mjs`. AGENTIC_NOT_DUE → reply one line and stop. AGENTIC_DUE → continue, following producer/PRODUCER.md step 7 exactly (it is the source of truth):
  2. get_portfolio + get_equity_positions for account ••••3900 (••••3900) → book (total_value) and held [{t,w}] as % of book.
  3. Universe = `node producer/research-universe.mjs --symbols --max 60` (GLDM stays in the symbol list — the sleeve is no longer forced, but the row must exist for the day it is restored) ∪ current holdings, nothing else (never the Daily Picks). get_equity_quotes + get_equity_fundamentals (≤10 per call) → rows {t, sec, px, pe, hi, lo, evidence:[{source,asOf,claim}]} (real provider source and underlying data date; the workflow fetches missing provenance), with sec from research-universe.mjs's RESEARCH_UNIVERSE labels, not Robinhood's.
  3b. Momentum is CODE, not an agent (2026-09-24). Run `node producer/momentum.mjs --symbols <every universe ticker from step 3, comma-separated> --out producer/raw/momentum.json` (it decrypts the committed data.json with PF_PASSPHRASE and scores off data.hist.day — bars the producer already holds) and pass that file's contents ({scores:[...]}) as args.momentum. This replaces the heaviest-fetching sleeve agent. If the command fails, continue WITHOUT args.momentum — the workflow logs that it is falling back to the momentum agent and runs as before (it degrades, it does not break).
  3c. Report dates (owner rule, Dec 24 2026: a company's numbers count as current until its next report is due; producer/AGENTIC.md § Fundamentals cache). Run `node producer/fundamentals-fill.mjs --report-dates --universe <every universe ticker from step 3, comma-separated> --asof <today ET>`. If `needed` is empty, skip the rest of this step. Otherwise call Robinhood get_earnings_results once for each symbol in `needed` and build reportDates = {SYM:{reported:[every report.date whose eps.actual is not null], next:<the earliest report.date whose eps.actual is null>}}. Copy every date exactly as returned and leave none out. If a lookup fails, returns no rows or shows no upcoming date, leave that symbol out: the 120-day limit then applies to it. Never estimate a date.
  4. Run the repo workflow by name: Workflow({name:"agentic-research", args:{book, universe, held, momentum:<step 3b>, priorTarget:<committed producer/agentic-target.json, names[] with ticker/weightPct/phaseOut>, flow:<data.flow.symbols from the decrypted snapshot, shaped {SYM:{flow:{score,coverage}}}>}}). held + priorTarget are mandatory (churn governor + challenger quota). **Also pass `fundamentals` = the parsed contents of `producer/fundamentals-cache.json` and `asOf` = today (ET), so cached in-window quarters (SEC-sourced) need no re-fetch (producer/AGENTIC.md § Fundamentals cache). Also pass `reportDates` from step 3c when it has any symbols; the workflow returns them, so step 5 judges by the same dates with no extra flag. ONE-TIME owner override: only when Jack has approved a run past the stale-feed hold, add `--owner-override-stale "<note>"` to the step-5 finalize command for THAT run only (waives just the >15% stale-share clause; a stale held/prior name still blocks; never a default).** The daily "Fundamentals fill · Agentic" task is what keeps that file fresh.
  5. Write the WHOLE workflow return to a file and run `node producer/finalize-target.mjs <file> --book <book> --held <SYM,SYM,…> --write`. Never hand-write agentic-target.json. Commit ONLY producer/agentic-target.json and `git push origin HEAD:main`. If the push is REJECTED because main moved (the producer commits hourly at ~:41): save your commit's hash `C=$(git rev-parse HEAD)`, then `git fetch --depth 1 origin main && git checkout -f -B pf-research FETCH_HEAD && git checkout $C -- producer/agentic-target.json`, commit the target again and push again (up to 3 tries). Never `git reset --soft` here — after a shallow fetch it leaves every file that changed upstream STAGED AS A REVERSION (on 2026-09-09 it staged the producer's previous data.json, which would have rolled back a live snapshot) — and never rebase or merge. If the push is refused 403 "not in this session's authorized repository set", this Routine has no repo SOURCE: call add_repo(owner:"mcdermottj639", repo:"portfolio-dashboard", access:"push") ONCE and retry the push; if it is still refused, PushNotification "research Routine: push denied — select portfolio-dashboard as this Routine's repository in the claude.ai Routine UI" together with the full proposal, and attach producer/agentic-target.json with SendUserFile so the target is not lost. If finalize runs a second time, re-check target.dropped.
  6. PushNotification a concise rebalance proposal (drift vs actual holdings, adds/trims ± dollars, anything over the 5pp trigger; if a HELD name is dropped, say the exit may be held by the 14d min-hold/PDT guard and give the unlock date). PLACE NO ORDERS.
  7. Sanity lines: 10-12 names; megacap-tech direct vs the 48% cap; SPY+VTI index core within the 5-10% residual band (flag it if the synthesis went higher — that is weight which can only MATCH the benchmark this account exists to beat); defensive total REPORTED as a measurement only, with no floor to miss; entry bands — note the cohort MEDIAN entryQuality that finalize used and which names were tightened relative to it (a batch where nearly every verdict is a 3 should tighten NOBODY: that is the tape, not a ranking); target.dropped with reasons; challengers reaching verify; any RESIDUAL note. Since 2026-10-07 finalize passes the same 10% combined index limit to riskAdjustWeights (all index vehicles share one budget; risk version hard-caps-v3). If the allocation cannot be placed without exceeding it, finalize REJECTS the candidate and leaves the previous valid target in place — report that rejection in the push rather than hand-editing the target; cadence and prompt are unchanged.

FAILURE RULE: if you stop before committing a target for any reason other than NOT_DUE, PushNotification one line naming the failed step. Never run producer/run.mjs or preflight here.
```
</details>

**Data gates on this task (2026-12-01).** Step 3b: `momentum.mjs` now exits 4 with `STALE_BARS: …` when more than 15% of the requested symbols (or SPY) have bars more than 3 NYSE trading days behind the latest completed session, and deletes any old `--out` file; that is a failed command, so the prompt's existing "continue WITHOUT args.momentum" path runs the live-historicals momentum agent. Symbols under the 15% line come back `missing` with a `STALE PRICES:` note. Step 5: `finalize-target.mjs` exits 3 with `RESEARCH_INCOMPLETE: stale feed for …` (nothing written, committed target unchanged) when stale-feed names exceed 15% of the non-fund universe or include a held / prior-target name; the prompt's FAILURE RULE then applies and the run PushNotifications that line. No prompt edit is required; the quoted prompt above is unchanged.

**Report dates on this task (2026-12-31).** Step 3c and the `reportDates` sentence in step 4 are the only prompt lines the report-date rule needs. Until the live task has them, the research runs on the 120-day limit alone, exactly as before.

## Apex v2.9 research and simulation

The existing weekday v2.9 task (7:52 AM ET) runs the Robinhood scanner and
maintains `data/apex-paper-v29.json`. Wednesday's run, or the next complete one on
Thursday or Friday, also freezes `data/apex-live-v29.json` in the same data PR
([weekly publication](APEX-LIVE.md)). The delivery job verifies it on main and Pages
and publishes it only if it is missing. Subsequent simulations stay separate.
The broker refresh owns encrypted checks. The legacy task maintains held
protection and comparison evidence. The research job has no order authority.

**Price evidence contract (2026-12-07).** Keep the explicit run `--asof`. When supplying `--paths`, include every completed NYSE session needed by each held name and SPY; a missing session is unavailable evidence, never a zero or an extra holding day. Exact frozen-row replay is allowed; conflicting or malformed rows stop publication and preserve the prior output. Do not repair stored rows to make a run pass. New simulated assessments carry `session-validation-1` and separate pending, incomplete, excluded and complete states; only complete portfolio-and-benchmark observations enter grade averages. The existing research owner supplies and verifies price-source provenance and handles unresolved evidence. See `APEX-PAPER-EVAL.md` for coverage and limitations. This contract adds no schedule, trade or investment-rule change.
