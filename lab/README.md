# Portfolio LAB — practice copy (owner decision, 2026-11-25)

`lab/` is a practice copy of the dashboard served at
`https://mcdermottj639.github.io/portfolio-dashboard/lab/`. It is where the Thanksgiving re-envision is
built. **Nothing in `lab/` is the real app.** The real app (`index.html`, `ui/`, `sw.js`) does not change
until Jack approves one batch (target: Sunday 2026-11-29).

## Hard rules for anyone working in lab/
- Change only files under `lab/`. Never `index.html`, `ui/`, `sw.js`, `producer/`, `data/`, `data.json`,
  `AGENTIC.md`, tests or workflows as part of lab work.
- The lab reads the SAME data as the real app (`../data.json`, `../data/*.json`). It never writes data,
  never changes a number, a calculation, a rule constant or a threshold. Layout, structure, navigation,
  wording and visuals only. A number that looks wrong is reported in `lab/AUDIT.md`, not fixed.
- The lab never registers a service worker. The real app's worker still caches lab assets cache-first, so
  EVERY change bumps the lab build: replace `?v=labN` with `?v=labN+1` everywhere in `lab/index.html`
  and the ribbon text (`PRACTICE COPY · labN+1`).
- Same origin as the real app: it shares `localStorage` (saved passphrase, routes). Read existing keys
  freely; any NEW key must start with `lab_`.
- All of CLAUDE.md §2–§4 still apply (accounts, authorization, strategy rules, privacy; IREN is
  owner-managed; no IRA anywhere). Synthetic data only when testing (`node tests/preview.mjs`, then
  `http://127.0.0.1:8767/lab/index.html`).
- Lab-only styles live in the `<style id="lab-css">` block at the end of `lab/index.html`; before/after pictures
  in `lab/shots/`, shown by `lab/changes.html` (linked beside the ribbon; keep the 4 newest runs).
- Screens that must be right (Jack, 2026-11-25): normal iPhone (390×844), iPhone Duo open / Book
  (960×676), Windows PC full view (1440×900). No sideways scroll, no blank background showing.

## The vision (Jack's words and choices, 2026-11-25)
- "I want this to be in support in addition to Robinhood, so I don't need duplicating tons of Robinhood
  information that I can already get in the app... This has to be even further and deeper things
  personalized to me... helping me see and understand the markets in our models."
- The app must answer four things Robinhood can't: (1) how my models are doing (Apex, v2.9 paper,
  Agentic vs SPY), (2) what to do today (orders still needed, with entry, target, stop), (3) why a pick
  made it (score, setup, news, what was rejected), (4) what the market is doing as it bears on the models.
- Pain today: wasted space and misaligned cards; too much scrolling; can't see performance fast.
- Scope: "I want the whole app reenvisioned" — pages and navigation may be rethought inside the lab.
- Analyze: "really could be bolstered and the more we improve that, I think that improves everything,
  cause that's just the research and information explaining it all."
- Cuts: prediction markets "can all be removed"; What-if is already gone (v255). Smart $ — CONFIRMED by Jack
  2026-11-25 5:07 PM ET: drop the Smart $ page, keep one insiders/Congress line per stock inside Analyze.
- "reduce waste and make this as impactful as possible without losing the good information."
- Done by Sunday 2026-11-29. One batch for his approval; nothing ships before that.

## Order of work (Claude's pick; update as it moves)
1. Analyze — the research core (why a pick made it, levels, news, model verdicts in one place).
   DONE for this pass (lab2 layout, lab3 model verdicts + why-it-made-it strip, lab4 one-row chips).
   The Congress line lands with item 4.
2. Today — models vs SPY at a glance + what to do today; first screen answers both. DONE for this pass
   (lab6 compact orders, lab7 slim balances + Scoreboard tiles on the first screen, lab8 short review rows,
   lab9 slim market backdrop under the Scoreboard + shorter holdings map).
3. Apex and Agentic — decision view, no Robinhood duplication; Book and PC use the width.
   IN PROGRESS: lab10 Apex on PC uses the width; lab11 Apex has one order list, Confirm after the orders on
   phone, one-line rule flags. Apex pass done. lab12 Agentic: two balanced columns on Duo open and PC, slim
   header. DONE for this pass.
4. Cut Predict and the Smart $ page; fold what is worth keeping into Analyze. DONE (lab14, Jack Nov 29: "Finish
   first, then ship"): both pages are out of the Research menu; one Congress line per stock sits in Analyze's Flow read.
5. Navigation pass, then a full three-screen sweep and the Sunday batch summary. Sweep DONE (lab13). Navigation pass
   DONE for phone (lab15); lab16 polish + Book pass DONE. Left for the ship batch: rebuild on top of v268; remove the real app's Predict / Smart $
   files and tests; switch off the 15-minute prediction workflow.

## Changelog (newest first; one line per run)
- lab16 · 2026-11-29 · Polish + Book pass (CSS, one small script, book.js). (A) Duo open Apex Actions: the sticky Confirm bar sits in the flow, so it no longer covers the review notes. (B) Phone Agentic Guardrails: the 8 rules with a live chip stay first, 11 fold into one native "11 more rules" row (page 2597 -> 2221px); Duo open and PC keep two columns. (C) Phone Today header 56 -> 46px. (D) Collapse/Expand-all row 48 -> 34px on Apex/Agentic Actions and Markets (page -14px each); only slimmed, not removed: no clean free spot beside it; Positions has no such row on phone. (E) Book: Markets and Analyze (from Research) now fill the empty left page (section list / holdings, reusing existing chips and rows), Agentic Actions Collapse-all no longer covers "The whole plan", Analyze header stacks (Analyze page 2940 -> 2742px; other Book pages unchanged). Checked: 15 pages x 5 sizes + Book, no errors, no sideways scroll, 124 tests. NOT done: real data, a physical iPhone Duo; Apex Research 5-column grid in Book left alone (wider cells were taller).
- lab15 · 2026-11-29 · Navigation pass, phone only: Back sits at the start of the tab row; title is one slim line (all Apex, Agentic and Research pages); Analyze's name picker shares a row with Holding / Research / Plan. Nothing cut, CSS only (max-width 520px, so Duo folded too; Duo open, Book and PC untouched). Page starts higher on phone: Apex / Agentic Actions 39px, Markets 24px, Analyze 89px; Apex orders and Confirm now fit the first phone screen. On Analyze the "General screen · positions only" note shows when "+ Account data" is open, and the account name beside the picker is hidden while the header's Account picker shows it. Checked 16 pages at 320, 390, 466 (folded), 960, 1440: no page error, no sideways scroll. Not changed: Today's header, the ticker and the gray freshness bar (82px), the Collapse all row.
- lab14 · 2026-11-29 · Predict and Smart $ pages cut; Congress line per stock in Analyze (Research). Jack, Nov 25: "the prediction market stuff can all be removed"; drop Smart $, keep one insiders/Congress line. Research menu is Markets · Screens · Analyze; an old link or saved route to either page opens Analyze. The lab no longer loads the two pages' scripts and styles (6 files removed from lab/ui). New in Analyze's Flow read: "Congress: N buys · N sells · last traded <date> · context only", counted from the STOCK Act reports already in the data; it never touches the Flow score. Kept: the insiders part of that line, the "Derivatives settlements" realized line under Income (it is account P&L, not prediction research). NOT done here (real app, ship batch): the 15-minute prediction workflow still runs.
- lab13 · 2026-11-29 · Final sweep of every page, three sizes; three clipped spots fixed (all pages). Swept 22 pages × Apex and Agentic × phone 390, Duo open 960, PC 1440 (132 states): no page error, no sideways scroll, no blank background, data loaded on every one. Fixed, CSS only, nothing cut and no number changed: (1) Allocation card on Duo open, both accounts: the "By Asset Class" figures ran off the card edge, the two lists now stack when the card is narrow; (2) Apex Research on phone: a long "screened out" chip was cut off, chips now wrap; (3) Agentic Risk on phone: the four risk tiles (Sharpe, Volatility, Max drawdown, Beta) were 3px wider than the card, now two by two. Known, left alone: on a local preview the Predict page asks for lab/data/predictions.json (404); the live lab reads it from GitHub, and the page is on the cut list. NOT DONE in the break: item 4 (Predict and Smart $ are still in the Research menu) and the navigation pass (item 5).
- lab12 · 2026-11-29 · Two balanced columns on Duo open and PC; slim header; status tiles one row (Agentic). Nothing cut, CSS only: same markup, numbers and wording. On Duo open and PC the Actions cards flow into two even columns (status, blocked, waiting ground | Guardrails, loop) instead of one long column (PC) or stretched half-empty cards (Duo open). The green header is one slim row with "The whole plan" on the right; card titles keep their ? / star / arrow on the first line on phone. Page: PC 2494px → 1404px, Duo open 1966px → 1459px, phone 2719px → 2613px. Book layout untouched. Not done on phone: the 19 Guardrail rows are still one long list. Left after this run: item 4 (Predict and Smart $ are still in the Research menu) and the navigation pass; the last run is the sweep.
- lab11 · 2026-11-28 · One order list, not two; Confirm follows orders on phone; rule flags one line (Apex). Nothing cut from the data: the "Recommended trades" list is hidden only when the ticket already shows every one of its orders with the same limit / size / target / stop / R/R line (tap a ticket row); a lab script checks this on each render and shows both lists if they ever differ. Hidden with it: the heading "Recommended trades (3)" (the ticket says "Buys (3)"). Rule flags and the two review notes show one line and open on tap. Phone order is now orders → price note → Confirm → review notes → leverage → rules (leverage tiles moved below Confirm). Phone page 3841px → 3345px, Duo open 2013px → 1915px, PC 2390px → 2156px. Known: on Duo open the sticky Confirm still overlaps the review notes until you scroll (as before). Left for item 3: Agentic.
- lab10 · 2026-11-28 · PC: Apex orders and Confirm beside leverage and rules; Guardrails two columns (Apex). Nothing cut, CSS only: same markup, numbers and wording. PC page 2905px → 2392px; ticket, trades and Confirm now read down one column with leverage and the four rule flags beside them. Phone (3843px) and Duo open (already two cards side by side) unchanged this run. Left for Apex: the ticket and "Recommended trades" list the same three orders twice (merge into one list, keep the limit / size / R/R detail on tap); on phone the rule flags are tall and Confirm sits after the trades; Action Center verdict rows still stack full width on PC. Then Agentic.
- lab9 · 2026-11-28 · Market backdrop is one slim row under the Scoreboard; holdings map shorter; less empty space (Today). Nothing cut: the three index moves, VIX line, Explore link, every map tile, legend and insight stay; CSS only. Moved: Market backdrop from the page bottom to under the Scoreboard (Duo open, PC) and to just above the holdings map (phone, after the orders). "Out of your hands" now follows the orders on PC. Phone: backdrop 249px → 184px, holdings 470px → 412px, page 123px shorter; Duo open 151px shorter; PC 201px shorter, empty block under the orders 327px → 120px. Today pass is done; the top bars on phone wait for the navigation pass (item 5).
- lab8 · 2026-11-27 · Review rows under the orders are one tight block; fold and plan link share a row (Today). Nothing cut: each row keeps its title, detail (one line, opens on tap) and Review button; the four review-only notes still open in place. Wording shortened: "4 review-only items · no orders" → "4 review-only · no orders"; "Open self-directed plan" → "Open plan" (inside the Apex · Self-directed card). Phone: "Waiting on you" 879px → 750px; Duo open 886px → 769px; PC 902px → 785px. Left for Today: holdings map / market backdrop pass.
- lab7 · 2026-11-27 · Slim balances card; Scoreboard is four tiles on the first screen, all sizes (Today). Nothing cut: every balance, the day move, leverage (now "Lev") and all four Scoreboard rows, bars, horizon chips and the method note stay. Wording folded: "Self-directed + Agentic · net of account debt" became "· net of debt" in the card label; the per-account "stock move" label is said once, on the top line. Phone: balances 225px → 162px, Scoreboard 395px → 281px and now above the orders, page 178px shorter; PC: balances 299px → 111px. Left for Today: on phone the top bars (ticker, toolbar, Back row) still use 200px before the page starts (navigation pass, item 5); review rows under the orders are tall.
- lab6 · 2026-11-26 · Orders to place are compact: three orders and Confirm fit one phone screen (Today). Nothing cut: R/R shows as a chip, the detail line is one row and opens on tap, stop / entry / target sit on one line. Phone page is 276px shorter. Left for Today: Scoreboard (models vs SPY) is still below the orders on phone; hero still repeats Robinhood balances; the review rows under the orders are tall.
- lab5 · 2026-11-26 · In-Claude chat changes brought into the repo so both copies match (Analyze, unlock). Jack, Nov 26 6 PM ET: "put today's in-Claude LAB changes into the repo lab/ folder". Ported as published: Expand/Collapse control inside the ticker search bar (replaces lab4's one-row CSS, removed), ticker count under the search box, support/resistance block with mini chart (same tested-zone method as the real app v268 — a calculation change Jack approved in chat), passphrase kept in IndexedDB + Face ID fill + "Remember on this device". RULE: change the lab in the repo first, then republish; never edit the in-Claude copy alone.
- lab4 · 2026-11-26 · Section chips and Collapse all share one row; verdict sits about 54px higher (Analyze). Nothing cut: same chips, same button, CSS only. Analyze pass is done; next run starts Today.
- lab3 · 2026-11-25 · "My models" strip: Apex, Agentic and paper verdict for the stock, with reason (Analyze). Nothing cut. Reads files the app already loads (apex-targets, agentic target, paper file); shows status + the research reason, no prices. Insiders already show in the Flow read line; the Congress half of that line waits for the Smart $ cut (item 4). Left for Analyze: jump-chips and Collapse-all still take two rows.
- lab2 · 2026-11-25 · Verdict, setup score and price on first screen; PC two columns; less chrome (Analyze). Nothing cut: the big Setup gauge moved into the header, stale-data text folded behind one line, phone hides the "Top holdings" label (chips stay). Left for Analyze: model verdicts (Apex / Agentic / paper) and the insiders/Congress line per stock; jump-chips and Collapse-all still take two rows.
- lab1 · 2026-11-25 · Practice copy created from v267; identical to the real app plus the ribbon.
