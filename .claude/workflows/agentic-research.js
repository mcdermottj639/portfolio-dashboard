export const meta = {
  name: 'agentic-research',
  description: 'Deep multi-factor research (momentum/quality/growth/catalyst) → adversarial verify → sector-diversified target for the agentic cash account. Drives producer/agentic-target.json.',
  whenToUse: 'Weekly (or on demand) to refresh the canonical target the Agentic Portfolio card + rebalance planner read. Pass a fresh universe via args.universe (falls back to a baked-in quality universe), plus args.held + args.priorTarget so the incumbency framing (churn governor) can treat the current book as the null hypothesis.',
  phases: [
    { title: 'Sleeves', detail: 'momentum, quality, growth, catalyst — scored in parallel over the universe' },
    { title: 'Verify', detail: 'adversarially refute each top-ranked name' },
    { title: 'Synthesize', detail: 'sector-diversified target allocation from survivors' },
  ],
}

// Universe: spans value (oversold large-caps), momentum/quality leaders, and an index core. Pass a
// FRESH universe via args.universe each weekly run (assemble it from the RH oversold scan + leaders +
// any new holdings — see producer/AGENTIC.md); this baked-in list is the fallback / starting point.
//
// BREADTH MATTERS (v102). On 2026-08-11 a 25-name, megacap-heavy universe produced a book where every
// single name was above its own entry zone — because when the whole universe is extended, "wait for a
// better price" is the only honest answer the process can give, and the cash never gets deployed. A
// screen can only buy what it is shown. When assembling `args.universe`, deliberately include ground
// where value can actually be found — mid-caps, out-of-favour sectors, international/EM, and the
// oversold-scan finalists — not just the mega-cap leaders bench. A wider universe does not weaken the
// discipline; it gives the discipline somewhere to say yes.
//
// THE STABILITY FLOOR IS GONE (Mandate A, 2026-09-08). v124 added a 15% DEFENSIVE FLOOR and this note
// told universe-builders to carry a defensive block so the floor could be satisfied. Under Mandate A
// (beat SPY over rolling 12-month windows) AG_DEFENSIVE_MIN is 0: SPY itself is ~9% defensive, so a
// book forced to 15% was structurally short the benchmark's growth names before picking a stock, and
// measured live the floor cost −0.54pp in two weeks with no protective benefit. Defensive names stay in
// the universe and remain fully eligible — they simply have to WIN their slot on the composite now
// rather than being placed by mandate. The exposure is still measured and reported; only the obligation
// went away, and restoring it is one constant (riskweights.mjs AG_DEFENSIVE_MIN).
// INCUMBENCY (2026-08-12 churn governor). Pass args.held = the account's CURRENT holdings
// ([{t:'SPY',w:20},…] or plain tickers) and args.priorTarget = the committed agentic-target.json.
// Each weekly run used to build the target from scratch with no memory — a 51/49 conviction change
// flipped a position 100% out and (the next week) 100% back in, every leg short-term taxable. The
// live cost: 08-05 dropped GE/LLY/AMZN/MSFT → all exited 08-10; 08-11 re-included all four and
// dropped AAPL/UNH/V → full round trip inside 48h. Downstream code now retains a dropped-but-held
// name one extra cycle and blocks 14d re-entries regardless of what this workflow says — but the
// cheapest place to stop churn is here, by making displacement cost something in the prompts.
const HELD = (()=>{ const raw = (args && args.held) || []; const out = {};
  for (const h of (Array.isArray(raw)?raw:[])) { if(!h) continue;
    if (typeof h === 'string') out[h.toUpperCase()] = { w: null };
    else if (h.t || h.ticker) out[String(h.t||h.ticker).toUpperCase()] = { w: (typeof h.w === 'number' ? h.w : (typeof h.weightPct === 'number' ? h.weightPct : null)) }; }
  return out })()
const PRIOR_TARGET = (args && args.priorTarget && Array.isArray(args.priorTarget.names))
  ? args.priorTarget.names.map(n=>({t:String(n.ticker).toUpperCase(), w:n.weightPct, phaseOut:!!n.phaseOut}))
  : null

// The Routine supplies args.universe from producer/research-universe.mjs (137 names / 20 sectors,
// sliced sector-balanced — see PRODUCER.md step 7.2). This baked-in list is only the fallback.
const U = (args && Array.isArray(args.universe) && args.universe.length) ? args.universe : [
  {t:'ICE', sec:'Finance',              px:123.84, pe:18.0,  hi:189.35, lo:123.74},
  {t:'CME', sec:'Finance',              px:221.30, pe:18.9,  hi:329.16, lo:220.73},
  {t:'JPM', sec:'Finance',              px:336.00, pe:15.8,  hi:343.45, lo:279.10},
  {t:'V',   sec:'Finance',              px:332.00, pe:29.6,  hi:359.66, lo:293.89},
  {t:'ACN', sec:'Technology Services',  px:128.98, pe:10.3,  hi:307.77, lo:118.15},
  {t:'CTSH',sec:'Technology Services',  px:40.45,  pe:8.7,   hi:87.03,  lo:38.97},
  {t:'MSFT',sec:'Technology Services',  px:372.97, pe:22.2,  hi:555.45, lo:349.20},
  {t:'ORCL',sec:'Technology Services',  px:148.61, pe:25.5,  hi:345.72, lo:134.57},
  {t:'GOOGL',sec:'Technology Services', px:337.39, pe:25.7,  hi:408.61, lo:171.73},
  {t:'META',sec:'Technology Services',  px:543.00, pe:20.0,  hi:796.25, lo:520.26},
  {t:'CRM', sec:'Technology Services',  px:157.00, pe:18.3,  hi:276.80, lo:146.32},
  {t:'NFLX',sec:'Technology Services',  px:73.63,  pe:23.9,  hi:134.12, lo:70.86},
  {t:'NVDA',sec:'Electronic Technology',px:192.53, pe:29.5,  hi:236.54, lo:151.49},
  {t:'AAPL',sec:'Electronic Technology',px:283.78, pe:34.3,  hi:317.40, lo:199.26},
  {t:'AVGO',sec:'Electronic Technology',px:370.00, pe:60.8,  hi:495.00, lo:262.66},
  {t:'AMD', sec:'Electronic Technology',px:519.00, pe:171.2, hi:562.99, lo:133.50},
  {t:'GE',  sec:'Electronic Technology',px:369.00, pe:45.5,  hi:379.67, lo:243.34},
  {t:'AMZN',sec:'Retail Trade',         px:232.69, pe:27.8,  hi:278.56, lo:196.00},
  {t:'COST',sec:'Retail Trade',         px:953.00, pe:47.9,  hi:1096.5, lo:844.06},
  {t:'WMT', sec:'Retail Trade',         px:117.00, pe:40.8,  hi:135.16, lo:94.23},
  {t:'HD',  sec:'Retail Trade',         px:348.00, pe:24.8,  hi:426.75, lo:289.10},
  {t:'SHEL',sec:'Energy Minerals',      px:77.16,  pe:11.8,  hi:94.90,  lo:68.63},
  {t:'CNQ', sec:'Energy Minerals',      px:39.50,  pe:11.8,  hi:51.34,  lo:29.30},
  {t:'XOM', sec:'Energy Minerals',      px:137.00, pe:23.0,  hi:176.41, lo:105.53},
  {t:'LLY', sec:'Health Technology',    px:1200.0, pe:43.5,  hi:1215.8, lo:623.78},
  {t:'UNH', sec:'Health Services',      px:416.00, pe:32.3,  hi:427.93, lo:234.60},
  {t:'ROL', sec:'Commercial Services',  px:43.26,  pe:39.5,  hi:66.14,  lo:42.61},
  // ── DEFENSIVE GROUND (v124; no longer floor-driven since Mandate A, 2026-09-08) ───────────────
  // Added because the fallback universe previously contained ZERO utilities, ZERO REITs, ZERO telecom
  // and one staples-ish name — so "hold some ballast" was not an answer the process could physically
  // give. A screen can only buy what it is shown (the v102 lesson, applied to the other axis: breadth
  // for VALUE was added then, breadth for STABILITY is this). The 15% floor these once served is now 0,
  // but they STAY: breadth is still worth having, and a defensive name that genuinely out-scores the
  // field should be buyable. What changed is that nothing places them by mandate any more.
  {t:'KO',  sec:'Consumer Non-Durables', px:71.20,  pe:24.1,  hi:74.38,  lo:60.62},
  {t:'PEP', sec:'Consumer Non-Durables', px:146.50, pe:19.4,  hi:170.20, lo:127.60},
  {t:'PG',  sec:'Consumer Non-Durables', px:148.90, pe:22.8,  hi:169.00, lo:137.20},
  {t:'CL',  sec:'Consumer Non-Durables', px:78.40,  pe:21.6,  hi:98.20,  lo:74.10},
  {t:'MDLZ',sec:'Consumer Non-Durables', px:61.30,  pe:20.2,  hi:72.40,  lo:53.90},
  {t:'NEE', sec:'Utilities',             px:76.80,  pe:22.4,  hi:86.10,  lo:61.70},
  {t:'DUK', sec:'Utilities',             px:121.40, pe:19.1,  hi:130.20, lo:104.30},
  {t:'SO',  sec:'Utilities',             px:92.60,  pe:21.3,  hi:98.40,  lo:80.10},
  {t:'AEP', sec:'Utilities',             px:110.20, pe:18.7,  hi:117.80, lo:88.40},
  {t:'JNJ', sec:'Health Technology',     px:178.30, pe:17.2,  hi:186.40, lo:140.70},
  {t:'ABBV',sec:'Health Technology',     px:214.60, pe:16.8,  hi:231.20, lo:163.50},
  {t:'MRK', sec:'Health Technology',     px:88.40,  pe:11.9,  hi:112.30, lo:73.30},
  {t:'ELV', sec:'Health Services',       px:342.10, pe:12.4,  hi:496.70, lo:291.40},
  {t:'VZ',  sec:'Communications',        px:43.70,  pe:9.6,   hi:47.30,  lo:37.60},
  {t:'TMUS',sec:'Communications',        px:228.40, pe:22.9,  hi:276.50, lo:196.80},
  {t:'O',   sec:'Finance',               px:58.20,  pe:52.4,  hi:64.10,  lo:50.70},
  {t:'AMT', sec:'Finance',               px:203.60, pe:31.8,  hi:243.60, lo:172.50},
  {t:'SCHD',sec:'Miscellaneous',         px:27.90,  pe:16.4,  hi:29.40,  lo:23.80},
]
if (!args || !Array.isArray(args.universe) || !args.universe.length) throw new Error('Fresh sourced universe required; baked-in prices cannot be promoted');
const EVIDENCE_SCHEMA = {type:'array', items:{type:'object', additionalProperties:false,
  properties:{source:{type:'string'}, asOf:{type:'string'}, claim:{type:'string'}}, required:['source','asOf','claim']}}
const evidenceHint = 'Return evidence for each factual score: source (https URL or mcp:tool-name/record-id), asOf (the data date YYYY-MM-DD, not retrieval date), claim (specific supporting fact). Never invent citations. Missing data means status missing, score null, evidence []; it is not neutral evidence. Momentum/catalyst facts must be within 14 days, financial facts within 120 days.'


// Existing scheduled prompts may omit provenance. Collect it here so the new contract is
// exercised even before a server-side routine prompt is updated. No unsupported fallback.
if (U.some(u=>!Array.isArray(u.evidence)||!u.evidence.length)) {
  const fresh = await agent(`Fetch current quotes and 52-week fundamentals for these tickers using MCP tools discovered with ToolSearch. Return only actually observed values. Evidence must cover price and range and use the provider's data date. On failure omit the ticker; never restamp old inputs or invent sources. ${evidenceHint} Tickers: ${U.map(u=>u.t).join(',')}`,
    {schema:{type:'object',additionalProperties:false,properties:{rows:{type:'array',items:{type:'object',additionalProperties:false,
      properties:{t:{type:'string'},px:{type:'number'},hi:{type:'number'},lo:{type:'number'},pe:{type:['number','null']},evidence:EVIDENCE_SCHEMA},required:['t','px','hi','lo','pe','evidence']}}},required:['rows']},phase:'Sleeves',label:'source-inputs',effort:'medium'});
  for(const u of U) {
    const r=(fresh?.rows||[]).find(r=>r.t===u.t);
    if(r) Object.assign(u,r);
    else if(!u.evidence?.length) Object.assign(u,{px:null,hi:null,lo:null,pe:null,evidence:[]});
  }
}
const baseline = JSON.stringify(U)

// USAGE (2026-09-24) — MERGING THE THREE SLEEVES INTO ONE AGENT WAS TRIED AND REVERTED THE SAME DAY.
// The idea was sound on cost (per-agent fixed context is ~177k tokens here, so three passes over one
// universe pay three floors). It failed on BEHAVIOUR: asked for three factors x 61 names = 183 scored
// fields with evidence in a single pass, the agent made ZERO ToolSearch and ZERO MCP calls and returned
// all 61 rows as status:'missing' — taking the "a missing factor is not a neutral 5" escape hatch
// wholesale rather than fetching anything. The single-factor agents, same tools and same model, made 3
// ToolSearch and 14 data calls and returned real scores with citations.
// THE LESSON: an agent's willingness to do the work is a function of how large the ask looks, and an
// explicit abstention path turns "too big" into a clean-looking empty result rather than an error. If
// this is retried, cut the universe per agent (e.g. two agents of ~30 names each scoring all three
// factors) rather than widening what one agent must produce, and assert a minimum observed rate.
const SLEEVE_SCHEMA = { type:'object', additionalProperties:false,
  properties:{ scores:{ type:'array', items:{ type:'object', additionalProperties:false,
    properties:{ ticker:{type:'string'}, score:{type:['number','null']}, note:{type:'string'}, status:{type:'string',enum:['observed','missing']}, evidence:EVIDENCE_SCHEMA },
    required:['ticker','score','note','status','evidence'] } } }, required:['scores'] }
// SPLIT VERDICT (v102). `supports` used to collapse two independent judgements into one boolean, and
// the failure mode showed up live on 2026-08-11: 5 of 6 names came back unsupported and EVERY rejection
// said the same thing — "the business is sound, the price is wrong". One yes/no can't express that, so a
// great company 2% above its ideal entry was discarded exactly like a broken one, and the whole book went
// to cash. Now the two are scored apart: `businessOk` decides INCLUSION, `entryQuality` decides SIZE.
// A sound business at a mediocre price gets sized DOWN (and its entry zone set where it's worth owning),
// which is a position, not an abstention.
const VERDICT_SCHEMA = { type:'object', additionalProperties:false,
  properties:{ ticker:{type:'string'}, recommendation:{type:'string', enum:['buy','hold','avoid']},
    confidence:{type:'number'}, biggestRisk:{type:'string'}, supports:{type:'boolean'},
    businessOk:{type:'boolean'},                 // is this a business worth owning at SOME price?
    entryQuality:{type:'number'},                // 0-10: how good is TODAY's price for entering?
    entryRisk:{type:'string'}, evidence:EVIDENCE_SCHEMA },                 // the price-specific objection, kept apart from the thesis
  required:['ticker','recommendation','confidence','biggestRisk','supports','businessOk','entryQuality','entryRisk','evidence'] }
// Verify used to be one agent PER finalist — 16 agents, and measured as the single largest phase in
// the workflow (~2.7x the whole sleeve phase). Batching several names into one agent removes that many
// fixed context floors. The per-name SCHEMA is unchanged, so every downstream consumer is untouched;
// batches are dealt ROUND-ROBIN over the ranked list so one batch is never all-high-rank or one sector,
// which is what would let the verifier anchor across names instead of judging each on its own.
const VERDICT_BATCH_SCHEMA = { type:'object', additionalProperties:false,
  properties:{ verdicts:{ type:'array', items:VERDICT_SCHEMA } }, required:['verdicts'] }
const ALLOC_SCHEMA = { type:'object', additionalProperties:false,
  properties:{ summary:{type:'string'}, picks:{ type:'array', items:{ type:'object', additionalProperties:false,
    properties:{ ticker:{type:'string'}, sector:{type:'string'}, weightPct:{type:'number'}, dollars:{type:'number'},
      thesis:{type:'string'}, entryZone:{type:'string'}, stop:{type:'number'}, target:{type:'number'}, rr:{type:'string'} },
    required:['ticker','sector','weightPct','dollars','thesis','entryZone','stop','target','rr'] } } },
  required:['summary','picks'] }

// 2026-12-01: RH get_financials lags weeks behind earnings (NVDA reported 2026-11-17, yet RH's newest quarter was
// 2026-07-26 → 128 days → quality 'missing' → NVDA, AVGO, JPM, XOM, T dropped on a feed delay, not on research).
// The prompt used to say 'set missing' as soon as RH was stale. Now it must try the fresher sources first.
const NO_AV_FMP = 'Do not call any Alpha Vantage or FMP tool, even if loaded (owner licensing decision, Dec 2 2026). Fundamentals come only from Robinhood (get_financials, earnings results) and SEC filings (Robinhood SEC tools).'
const STALE_FEED_LADDER = 'STALE-FEED LADDER — RH get_financials often lags a company\'s newest report by weeks. If RH\'s newest quarter is outside 120 days (or RH returns nothing), you MUST try, in order, before setting status missing: (1) Robinhood get_financials; (2) CACHED FILINGS listed below (the SEC-sourced fundamentals cache), if the ticker has one; (3) Robinhood SEC tools — get_sec_filing_index to find the newest 10-Q/10-K or earnings 8-K with has_content true, then get_sec_filing / get_sec_filing_facts — asOf = the period end, cite mcp:Robinhood-get_sec_filing/<accession or id>. Only if all of these fail may you set status missing, and your note must start with "STALE FEED:" and name the sources tried (never a neutral or default value). A name dropped because a data feed lagged is a pipeline failure, not a research verdict. ' + NO_AV_FMP
// FUNDAMENTALS CACHE (2026-12-02; SEC-only since 2026-12-03). Alpha Vantage and FMP were removed as data sources for
// licensing reasons (owner, Dec 2 2026; "Remove from live too", Dec 3). A daily fill task banks SEC-sourced public
// quarterly figures in producer/fundamentals-cache.json and the task passes it as args.fundamentals. A name with a
// cached quarter INSIDE THE SAME 120-DAY WINDOW (or current by the report-date rule below) is handed to the sleeves as evidence to cite. Nothing is loosened:
// no cached in-window quarter -> the ladder runs unchanged (RH get_financials -> RH SEC tools -> STALE FEED).
// (Logic mirrors producer/fundamentals-cache.mjs evidenceFromCache; the sandbox cannot import it.)
const _FC = (args && args.fundamentals && typeof args.fundamentals === 'object') ? args.fundamentals : {}
const _FC_ASOF = (args && /^\d{4}-\d{2}-\d{2}$/.test(String(args.asOf||''))) ? String(args.asOf) : new Date().toISOString().slice(0,10)
const _dayDiff = (a,b)=>Math.round((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/86400000)
const _fmtN = (n)=>Math.abs(n)>=1e9?(n/1e9).toFixed(2)+'B':Math.abs(n)>=1e6?(n/1e6).toFixed(1)+'M':String(n)
// REPORT-DATE RULE (Jack, 2026-12-24): a company's numbers count as current until its next report is due; once it has
// reported, the 120 days apply again. The task passes args.reportDates = {SYM:{reported:[dates],next:'date'}} from
// Robinhood get_earnings_results. Absent, malformed or unclear -> the 120-day window alone, exactly as before.
// (Logic mirrors producer/fundamentals-cache.mjs quarterStillCurrent; the finalizer re-checks with the same dates,
// which ride back in this workflow's return.)
const _RD = (args && args.reportDates && typeof args.reportDates === 'object')
  ? Object.fromEntries(Object.entries(args.reportDates).map(([k,v])=>[k.toUpperCase(),v])) : {}
const _isIso = (s)=>typeof s==='string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s+'T00:00:00Z'))
const _stillCurrent = (periodEnd, dates, asOf)=>{
  const reported = Array.isArray(dates?.reported) ? dates.reported : []
  if (![periodEnd, asOf, dates?.next, ...reported].every(_isIso) || reported.some(d=>d>asOf)) return false
  return dates.next >= asOf && new Set(reported.filter(d=>d>periodEnd)).size === 1
    && reported.some(d=>d<=periodEnd) && _dayDiff(periodEnd,asOf) <= 160
}
const CACHED = {}
for (const k of Object.keys(_FC)) {
  const qs = (_FC[k] && Array.isArray(_FC[k].quarters)) ? _FC[k].quarters.filter(x=>x && !/^mcp:(FMP|Alpha)|alpha[-\s_]?vantage|financialmodelingprep/i.test(String(x.source||''))).slice().sort((a,b)=>a.periodEnd<b.periodEnd?1:-1) : []
  const q = qs[0]
  if (!q || !/^\d{4}-\d{2}-\d{2}$/.test(String(q.periodEnd)) || q.periodEnd > _FC_ASOF
    || (_dayDiff(q.periodEnd,_FC_ASOF) > 120 && !_stillCurrent(q.periodEnd,_RD[String(k).toUpperCase()],_FC_ASOF))) continue
  if (!Number.isFinite(q.revenue) || !Number.isFinite(q.netIncome) || !q.source) continue
  // Translate only the collector's exact Company Facts identifier. Keep
  // the accession in the claim and the original stored quarter untouched.
  const match = /^sec:companyfacts\/CIK(\d{10})\/(\d{10}-\d{2}-\d{6})$/.exec(q.source);
  const source = match ? 'https://data.sec.gov/api/xbrl/companyfacts/CIK' + match[1] + '.json' : q.source;
  if (typeof source !== 'string' || !/^(https:\/\/|mcp:)/.test(source)) continue;
  if (q.filingDate && q.filingDate > _FC_ASOF) continue;
  const bits = ['quarter ended '+q.periodEnd+': revenue '+_fmtN(q.revenue)]
  if (Number.isFinite(q.grossProfit)) bits.push('gross profit '+_fmtN(q.grossProfit))
  bits.push('net income '+_fmtN(q.netIncome))
  if (Number.isFinite(q.operatingCashFlow)) bits.push('operating cash flow '+_fmtN(q.operatingCashFlow))
  if (Number.isFinite(q.capex)) bits.push('capex '+_fmtN(q.capex))
  if (Number.isFinite(q.totalDebt)) bits.push('total debt '+_fmtN(q.totalDebt))
  if (Number.isFinite(q.totalEquity)) bits.push('equity '+_fmtN(q.totalEquity))
  if (match) bits.push('SEC accession ' + match[2]);
  if (q.fieldSources?.operatingCashFlow && Number.isFinite(q.operatingCashFlow))
    bits.push('Operating cash flow source ' + q.fieldSources.operatingCashFlow);
  if (q.filingCaution) bits.push(q.filingCaution);
  CACHED[String(k).toUpperCase()] = {source, asOf:q.periodEnd, claim:bits.join(', ')}
}
const _cachedList = Object.keys(CACHED).filter(t=>U.some(u=>String(u.t).toUpperCase()===t))
const CACHED_BLOCK = _cachedList.length
  ? '\nCACHED FILINGS (use these, cite their source and periodEnd as asOf; no need to re-fetch these): '+JSON.stringify(_cachedList.map(t=>({ticker:t,...CACHED[t]})))+'\nFor these tickers the cached quarter IS your in-window quarterly evidence: put {source, asOf, claim} from it in the evidence array. You may add other sources, but no statement re-fetch is needed for them.'
  : ''
if (_cachedList.length) log('Fundamentals cache: '+_cachedList.length+' names have an in-window cached quarter (no re-fetch needed): '+_cachedList.join(','))
// The quarter ends older than 120 days that still count today, per ticker. Empty without report dates, so every prompt
// below is then unchanged to the byte.
const _older = {}
for (const t of U.map(u=>String(u.t).toUpperCase()).filter(t=>_RD[t])) {
  const ends = []
  for (let d=121; d<=160; d++) {
    const end = new Date(Date.parse(_FC_ASOF+'T00:00:00Z')-d*86400000).toISOString().slice(0,10)
    if (_stillCurrent(end,_RD[t],_FC_ASOF)) ends.push(end)
  }
  if (ends.length) _older[t] = {from:ends[ends.length-1], to:ends[0], nextReport:_RD[t].next}
}
const _olderBlock = (list)=>{ const rows = list.filter(t=>_older[t]).map(t=>({ticker:t,..._older[t]})); return rows.length
  ? '\nREPORT-DATE RULE — a company\'s numbers count as current until its next report is due. For the tickers below ONLY, a quarter that ended between "from" and "to" IS in-window although it is more than 120 days old, because the company has not reported a newer one. The evidence check applies this same rule. Score such a name normally with status observed, cite the quarter\'s real period end as asOf, and never mark it missing or STALE FEED for its age. Every other quarter and every other ticker keeps the 120-day window. '+JSON.stringify(rows)
  : '' }
const OLDER_BLOCK = _olderBlock(U.map(u=>String(u.t).toUpperCase()))
if (OLDER_BLOCK) log('Report dates: an older quarter still counts for '+Object.keys(_older).map(t=>t+' (next report '+_older[t].nextReport+')').join(', '))
const toolHint = evidenceHint + ' Discover MCP tools with ToolSearch (e.g. "select:mcp__Robinhood__get_equity_historicals,mcp__Robinhood__get_equity_quotes" or keyword "robinhood sec filing"). Batch Robinhood calls (fundamentals/quotes take many symbols; historicals up to 3). On failure fall back to the baseline and note reduced coverage. '+NO_AV_FMP+' Report EVERY ticker; missing inputs must be explicitly missing, never an invented neutral score.'

phase('Sleeves')
// MOMENTUM COMES FROM THE PRODUCER WHEN IT CAN (2026-09-24). producer/momentum.mjs scores this
// deterministically off data.hist.day — the same bars the sleeve agent used to re-fetch — with the
// rubric index.html's sdMomentum has used since v113 and the staleness gate that stops a stopped
// series ranking at its own high. Pass it as args.momentum ({scores:[...]}, the sleeve shape) and no
// agent is spawned at all. Absent, the agent still runs, so an un-updated Routine prompt degrades to
// the old behaviour rather than losing the sleeve. Same pattern as args.flow.
const PRE_MOM = (args && args.momentum && Array.isArray(args.momentum.scores) && args.momentum.scores.length)
  ? args.momentum : null
if (PRE_MOM) {
  const scored = PRE_MOM.scores.filter(x=>x && typeof x.score==='number').length
  log(`Momentum: ${scored}/${PRE_MOM.scores.length} scored in the producer (producer/momentum.mjs) — no agent spawned.`)
} else {
  log('Momentum: no args.momentum supplied — falling back to the sleeve AGENT. Pass producer/momentum.mjs output to skip it.')
}
const _sleeveCalls = []
if (!PRE_MOM) _sleeveCalls.push(()=>agent(`Score this universe on MOMENTUM / relative strength (0-10) for a swing-to-position portfolio. Assess price vs 50/200-DMA, 3- and 6-month RS vs SPY, recent trend. Use RH historicals + quotes; optionally RH technical indicators. ${toolHint}\n10 = strong sustained uptrend above rising 50/200-DMA + positive RS; 5 = basing; 0 = broken downtrend. A name deep below its MAs scores LOW.\nUniverse: ${baseline}`, {schema:SLEEVE_SCHEMA, phase:'Sleeves', label:'momentum', effort:'medium'}))
_sleeveCalls.push(()=>agent(`Score this universe on QUALITY (0-10). Use RH get_financials (margins, ROE, leverage, FCF from operating cash flow minus capex) + RH fundamentals (PE/PB); fall back per the ladder below. ${toolHint}
10 = high ROE, fat stable margins, strong FCF, low leverage; 0 = unprofitable / over-levered / value trap. Penalize negative earnings hard.
${CACHED_BLOCK}
CITE THE MOST RECENT QUARTERLY PERIOD, NOT THE ANNUAL ONE. You may reason over annual trends, but the evidence row you return is checked against a 120-DAY window and an annual figure is routinely 240-360 days old — it is REJECTED and the name is dropped from the target even when your analysis is correct. RH get_financials returns quarterly rows; cite the newest one whose asOf is within 120 days. ${STALE_FEED_LADDER}${OLDER_BLOCK}
Universe: ${baseline}`, {schema:SLEEVE_SCHEMA, phase:'Sleeves', label:'quality', effort:'medium', model:'sonnet'}))
_sleeveCalls.push(()=>agent(`Score this universe on GROWTH & ESTIMATE REVISIONS (0-10). Use RH get_financials for revenue/EPS YoY and whether the RATE is rising or fading, RH earnings results (surprise history) and RH analyst ratings (revision direction). ${toolHint}
10 = strong/accelerating rev+EPS growth WITH upward revisions + positive surprises; 0 = shrinking with downward revisions.
${STALE_FEED_LADDER}${CACHED_BLOCK}${OLDER_BLOCK}
Universe: ${baseline}`, {schema:SLEEVE_SCHEMA, phase:'Sleeves', label:'growth', effort:'medium', model:'sonnet'}))
_sleeveCalls.push(()=>agent(`Score this universe on CATALYSTS & SENTIMENT (0-10). Use RH earnings calendar/results, RH analyst ratings, RH news, and insider activity only from SEC Form 4 filings via Robinhood get_sec_filing_index when available (insider buying bullish). ${toolHint}
10 = positive news + insider buying + favorable setup; 0 = negative sentiment / insider selling / overhang. An earnings report within ~2 weeks is a RISK for a fresh entry — nudge DOWN and flag it.
YOUR EVIDENCE MUST BE DATED WITHIN 14 DAYS — catalyst is held to the tight window, not the 120-day one. An analyst-ratings snapshot carries the date the consensus was struck and is usually WEEKS old, so it fails the check on its own: cite a dated RH news item or an earnings-calendar entry instead, and use ratings only as supporting colour inside the note. If nothing inside 14 days exists for a name, set status 'missing' rather than citing something older.
Universe: ${baseline}`, {schema:SLEEVE_SCHEMA, phase:'Sleeves', label:'catalyst', effort:'medium', model:'sonnet'}))
const _sleeveOut = await parallel(_sleeveCalls)
const _off = PRE_MOM ? 0 : 1
const mom = PRE_MOM || _sleeveOut[0]
const [qual, growth, cat] = [_sleeveOut[_off], _sleeveOut[_off+1], _sleeveOut[_off+2]]

const mapOf=(r)=>{ const m={}; if(r&&Array.isArray(r.scores)) for(const s of r.scores){ if(s&&s.ticker) m[String(s.ticker).toUpperCase()]=s; } return m }
const M=mapOf(mom), Q=mapOf(qual), G=mapOf(growth), C=mapOf(cat)
// ---- STALE-FEED RETRY PASS (2026-12-01; SEC-only since 2026-12-03) --------------------------------------
// Every non-fund name whose quality or growth came back missing gets ONE focused retry agent that may use only
// Robinhood SEC tools. Same rubric, same 120-day window (and the same report-date rule) — nothing else is loosened; a
// name it still cannot source stays missing and is labelled STALE FEED by agentic-evidence.mjs. (Alpha Vantage / FMP
// removed: owner, Dec 2 2026.) A cached name whose quarter counts only by the report-date rule is retried too.
const _FUNDS = new Set(['SPY','VTI','VOO','IVV','SCHD','GLDM','QQQ','DIA','IWM'])
const _gap = (m,t)=>{ const x=m[t]; return !x || x.status!=='observed' }
const _retryQ = U.map(u=>String(u.t).toUpperCase()).filter(t=>!_FUNDS.has(t) && (!CACHED[t] || _older[t]) && _gap(Q,t))
const _retryG = U.map(u=>String(u.t).toUpperCase()).filter(t=>!_FUNDS.has(t) && (!CACHED[t] || _older[t]) && _gap(G,t))
if (_retryQ.length || _retryG.length) {
  log(`Stale-feed retry: quality ${_retryQ.join(',')||'none'} · growth ${_retryG.join(',')||'none'}`)
  const _retryPrompt = (sleeve, list, rubric) => `STALE-FEED RETRY for ${sleeve.toUpperCase()} — ONLY these tickers: ${list.join(', ')}. The first pass left them missing, usually because Robinhood get_financials lags the newest report. Use Robinhood SEC tools ONLY. For each ticker, one at a time: get_sec_filing_index to find the newest 10-Q, 10-K or earnings 8-K with has_content true, then get_sec_filing_facts / get_sec_filing — asOf = the period end; cite mcp:Robinhood-get_sec_filing/<accession or id>. ${NO_AV_FMP} ${rubric} ${evidenceHint} If no source within 120 days exists, status missing and a note starting "STALE FEED:" naming every source tried — never a neutral or default score. Report EVERY listed ticker.${_olderBlock(list)}`
  const _rq = []
  if (_retryQ.length) _rq.push(()=>agent(_retryPrompt('quality', _retryQ, 'QUALITY 0-10: high ROE, fat stable margins, strong FCF, low leverage = 10; unprofitable / over-levered / value trap = 0. Use margins, FCF (operating cash flow minus capex) and leverage (debt vs equity) when available.'), {schema:SLEEVE_SCHEMA, phase:'Sleeves', label:'quality-retry', effort:'medium', model:'sonnet'}))
  if (_retryG.length) _rq.push(()=>agent(_retryPrompt('growth', _retryG, 'GROWTH 0-10: strong/accelerating revenue and EPS growth YoY = 10; shrinking = 0.'), {schema:SLEEVE_SCHEMA, phase:'Sleeves', label:'growth-retry', effort:'medium', model:'sonnet'}))
  const _ro = await parallel(_rq)
  const _merge = (dst, out) => { const m = mapOf(out); for (const t of Object.keys(m)) if (m[t].status==='observed' && _gap(dst,t)) dst[t] = m[t] }
  let _i = 0
  if (_retryQ.length) _merge(Q, _ro[_i++])
  if (_retryG.length) _merge(G, _ro[_i++])
  log(`Stale-feed retry filled: quality ${_retryQ.filter(t=>!_gap(Q,t)).join(',')||'none'} · growth ${_retryG.filter(t=>!_gap(G,t)).join(',')||'none'}`)
}
const sc=(m,t)=>{ const x=m[t]; return x&&x.status==='observed'&&typeof x.score==='number'&&x.evidence&&x.evidence.length?Math.max(0,Math.min(10,x.score)):null }
const note=(m,t)=>{ const x=m[t]; return x&&x.note?x.note:'' }
const valOf=(u)=>{ let peS; const pe=u.pe; if(!(pe>0))peS=2.5; else if(pe<=12)peS=9; else if(pe<=18)peS=8; else if(pe<=25)peS=6.5; else if(pe<=35)peS=5; else if(pe<=50)peS=3.5; else peS=2;
  let rgS=5; if(u.hi>u.lo){ const rp=(u.px-u.lo)/(u.hi-u.lo); rgS=rp<0.15?9:rp<0.30?7.5:rp<0.50?6:rp<0.70?4.5:3; } return 0.6*peS+0.4*rgS }
// ---- Sleeve 5: FLOW & POSITIONING (v95) -------------------------------------------------------------
// Not an agent. The producer already computed this deterministically (producer/flow.mjs → data.flow):
// analyst revision momentum, insider Form 4 clusters, earnings-surprise drift, federal contract awards.
// Reading it here rather than re-deriving it in a prompt means the producer's card and this sleeve can
// never disagree about what a payload means, and it costs zero tokens. Pass it in as args.flow (the
// data.flow.symbols map); names with no read simply ABSTAIN.
//
// BURN-IN: the owner signed off on this sleeve taking 10% of the composite AFTER a 4-week display-only
// period, so the signal can be judged on real accumulated data first. FLOW_WEIGHT is that switch and is
// the ONLY line to change — set it to 0.10 once the burn-in is complete (see PROPOSAL-flow-signals.md
// §8 and the burn-in note in producer/AGENTIC.md). The remaining five sleeves scale proportionally, so
// their relative standing is identical either way.
// FLOW_WEIGHT gates every path from flow data into the ALLOCATION — the composite, the sleeve line and
// notes in the verify prompt, and the sleeve scores handed to synthesis. At 0 the layer is genuinely
// inert: the target is byte-identical to what it would have been without this sleeve. That is what makes
// the burn-in a real control — if flow leaked into the model's judgment while nominally "off", there
// would be no clean before/after to evaluate at the decision point.
//
// TWO PATHS, AND THE DISTINCTION IS DELIBERATE — DO NOT COLLAPSE THEM (v121):
//   • MODEL-FACING (gated by FLOW_WEIGHT): the composite, the verify prompt's sleeve notes, and
//     `forSynth[].sleeves` below. These reach an LLM's judgment, so at weight 0 they must stay dark.
//   • MEASUREMENT-FACING (NEVER gated): the `f` field on `ranked`, returned unconditionally in
//     `ranking`. finalize-target.mjs reads it into `drivers:['flow']` for any name scoring ≥7, so the
//     Rebalance Log's sleeve attribution accumulates evidence about flow WITHOUT flow having influenced
//     which names were bought. That is a clean natural experiment — "did the names that happened to
//     score high on flow actually outperform?" — and it is the only thing that can ever justify turning
//     the weight on. Gating this path too would leave the burn-in with nothing to measure at its end.
// (The congressional block below is separate: zero score weight PERMANENTLY, verify-stage context only.)
const FLOW_WEIGHT = 0     // ← 0 during burn-in; 0.10 after. Nothing else needs to change.
const FLOWMAP = (args && args.flow) || {}
const flowOf = (t)=>{ const f=FLOWMAP[t]; return f && f.flow && typeof f.flow.score==='number' ? f.flow.score : null }
const BASE = { m:0.22, q:0.24, g:0.22, c:0.14, v:0.18 }   // sums to 1.00
const scale = 1 - FLOW_WEIGHT
const W = { m:BASE.m*scale, q:BASE.q*scale, g:BASE.g*scale, c:BASE.c*scale, v:BASE.v*scale }
log(FLOW_WEIGHT>0
  ? `Flow sleeve ACTIVE at ${(FLOW_WEIGHT*100).toFixed(0)}% — ${Object.keys(FLOWMAP).length} symbols supplied`
  : `Flow sleeve in BURN-IN (weight 0, display-only) — ${Object.keys(FLOWMAP).length} symbols supplied`)

const ranked = U.map(u=>{ const t=u.t, m=sc(M,t), q=sc(Q,t), g=sc(G,t), c=sc(C,t), v=valOf(u);
  const f=flowOf(t)
  // A name with no flow read must not be penalised for the silence: renormalize the five base sleeves
  // over themselves so it competes on exactly the terms it did before this sleeve existed.
  const covered=[m,q,g,c].filter(x=>x!=null).length
  const composite = covered<3||q==null||!(u.px>0&&u.hi>u.lo&&u.lo>0)||!u.evidence?.length ? null : (FLOW_WEIGHT>0 && f!=null)
    ? W.m*(m??5) + W.q*(q??5) + W.g*(g??5) + W.c*(c??5) + W.v*v + FLOW_WEIGHT*f
    : BASE.m*(m??5) + BASE.q*(q??5) + BASE.g*(g??5) + BASE.c*(c??5) + BASE.v*v;
  return {...u,m,q,g,c,v:+v.toFixed(2),f,composite:composite==null?null:+composite.toFixed(3),
    notes:{momentum:note(M,t),quality:note(Q,t),growth:note(G,t),catalyst:note(C,t),
      flow:(FLOW_WEIGHT>0&&f!=null)?`flow ${f}/10 (${(FLOWMAP[t].flow.coverage||[]).join('+')})`:''}} }).sort((a,b)=>b.composite-a.composite)
log('Composite top 14: '+ranked.slice(0,14).map(r=>`${r.t} ${r.composite}`).join(' · '))
// ── FINALIST CUT + CHALLENGER QUOTA ────────────────────────────────────────────────────────────────
// MIRROR of producer/finalists.mjs `selectFinalists` — this sandbox cannot import repo modules, so the
// canonical, unit-tested copy lives there and this is a hand-kept duplicate (same convention as the
// riskweights clusterOf mirror in the synthesis prompt below). KEEP THE TWO IN STEP.
//
// The old cut was `top 10, max 2/sector` and it looked neutral. Measured over the six committed
// research cycles (2026-06-29 → 08-18) the whole system selected 14 DISTINCT NAMES IN SEVEN WEEKS,
// seven of them in five-or-more of six targets (SPY/GOOGL/NVDA/JPM in all six). That is not proof the
// screen is broken and not proof it works — a landslide says nothing when one name is on the ballot.
// So `challengerSlots` reserves part of the cut for names in NEITHER the current book NOR the prior
// target, guaranteeing fresh candidates face the adversarial verifier every week.
// This buys nothing and sells nothing: the verify stage, the incumbency framing below, the 14-day
// min-hold and the re-entry cooldown still decide what actually trades. It only makes the incumbents'
// win falsifiable.
const FINALIST_CAP=10, PER_SECTOR=2, CHALLENGER_SLOTS=3   // was 16/5 — see VERIFY_BATCH note
const VERIFY_BATCH_COUNT=3   // agents, not names: 10 finalists -> 3 agents (was 16)
const INCUMBENTS=new Set([...Object.keys(HELD), ...((PRIOR_TARGET||[]).map(p=>p.t))].map(s=>String(s).toUpperCase()))
const secCount={}, finalists=[], taken=new Set(), challengers=[]
const _fits=(r)=>(secCount[r.sec]||0)<PER_SECTOR
const _take=(r)=>{ secCount[r.sec]=(secCount[r.sec]||0)+1; finalists.push(r); taken.add(r.t) }
// pass 1 — MERIT (any name, incumbent or not)
for(const r of ranked){ if(finalists.length>=FINALIST_CAP-CHALLENGER_SLOTS)break; if(r.composite==null||taken.has(r.t)||!_fits(r))continue; _take(r) }
const meritCount=finalists.length
// pass 2 — CHALLENGERS (non-incumbents only; they share the SAME per-sector budget, so five
// challengers from one sector can't trade one concentration for another)
for(const r of ranked){ if(finalists.length>=FINALIST_CAP)break; if(r.composite==null||taken.has(r.t)||INCUMBENTS.has(String(r.t).toUpperCase())||!_fits(r))continue; _take(r); challengers.push(r.t) }
// pass 3 — BACKFILL (a reserved slot that can't be filled must not become a wasted one)
for(const r of ranked){ if(finalists.length>=FINALIST_CAP)break; if(r.composite==null||taken.has(r.t)||!_fits(r))continue; _take(r) }
log(`Finalists (${finalists.length}, ${meritCount} on merit): `+finalists.map(r=>challengers.includes(r.t)?r.t+'*':r.t).join(', '))
log(challengers.length
  ? `Challengers* (${challengers.length}/${CHALLENGER_SLOTS} reserved slots, none held or in the prior target): ${challengers.join(', ')}`
  : `NO challengers — every candidate that cleared the sector caps is already held or in the prior target. Widen args.universe (producer/research-universe.mjs).`)

phase('Verify')
// Congressional disclosure clusters (args.polClusters, from data.flow.polClusters) enter HERE and ONLY
// here — as evidence for a verifier that has already formed a view, never as a score. The feed lags
// 40-116 days, its apparent edge is a megacap-tech beta tilt, and megacap names are excluded from it
// upstream. See producer/polflow.mjs and PROPOSAL-flow-signals.md for why it gets no weight.
const POLC = (args && args.polClusters) || {}
// Incumbency context for the verifier: a held name's exit is a real taxable event with a deterministic
// governor behind it, so "less attractive than the alternatives" must not masquerade as "broken".
const heldNote = (t)=>{ const h=HELD[t]; return h
  ? `\nTHE ACCOUNT CURRENTLY HOLDS THIS${h.w!=null?` (~${h.w}% of book)`:''}. Exiting is a taxable short-term sale, and a deterministic churn governor (14-day min-hold, re-entry cooldown, one-cycle phase-out) makes a flip-flopped verdict pure cost. Be precise about WHICH claim you are making: businessOk=false means the thesis is actually BROKEN (a genuine sell signal that overrides the min-hold); a name that is merely less attractive than it was is businessOk=true with a lower entryQuality/confidence — the allocator will down-weight it without a round trip.`
  : '' }
const polNote = (t)=>{ const c=POLC[t]; return c
  ? `\nCONGRESSIONAL DISCLOSURE (weak, heavily lagged context — NOT a recommendation, do not treat as informed trading): ${c.filers} members ${c.side==='buy'?'bought':'sold'} this, last transaction ${c.lastTxn} (~${c.staleDays}d ago${c.medianLagDays!=null?`, disclosed ~${c.medianLagDays}d after the trade`:''}). Median disclosure lag makes this public information by the time we see it. Weigh accordingly — if your verdict rests on this, your verdict is wrong.`
  : '' }
// Deal finalists ROUND-ROBIN into batches so each agent sees a mix of ranks and sectors. Slicing the
// ranked list consecutively would hand one agent the top four names and another the bottom four, which
// invites exactly the cross-name anchoring that makes a batched verdict worse than an isolated one.
const _batches=Array.from({length:Math.min(VERIFY_BATCH_COUNT,finalists.length)},()=>[])
finalists.forEach((r,i)=>{ _batches[i%_batches.length].push({r,rank:i+1}) })
const _nameBlock=({r,rank})=>`Adversarially STRESS-TEST the buy case for ${r.t} (${r.sec}, ~$${r.px}). Screen rank #${rank}; sleeves momentum=${r.m} quality=${r.q} growth=${r.g} catalyst=${r.c} valuation=${r.v}${(FLOW_WEIGHT>0&&r.f!=null)?` flow=${r.f}`:''}. Notes: ${JSON.stringify(r.notes)}.${polNote(r.t)}${heldNote(r.t)}\nREFUTE, don't confirm. Pull live data via ToolSearch. ${evidenceHint} Default skeptical.\nSCORE TWO SEPARATE THINGS — do not let one contaminate the other:\n  1. businessOk — is this a business worth owning at SOME price? Value trap? deteriorating fundamentals/margins? secular decline? legal/regulatory impairment? accounting or earnings-quality problem? false ⇒ we don't want it at any price.\n  2. entryQuality 0-10 — how good is TODAY'S price specifically? Extended vs its moving averages, RSI, distance to 52wk high, multiple vs history, imminent binary catalyst, reward:risk to the consensus target. 10 = a gift, 5 = fair, 0 = badly chased. Put the price-specific objection in entryRisk, NOT in biggestRisk.\nThis split matters: 'great company, wrong price' must come back businessOk=true with a LOW entryQuality, never businessOk=false — the allocator sizes down on a poor entry, it does not need you to veto the name. Reserve businessOk=false for a thesis that is actually broken.\nsupports = businessOk && entryQuality >= 4 (kept for back-compat; the allocator reads the two fields).`
const batchResults = await parallel(_batches.filter(b=>b.length).map((b)=>()=>
  agent(`You are adversarially stress-testing ${b.length} INDEPENDENT buy cases. Judge each name entirely on its own evidence — do NOT rank them against each other, do not let one name's verdict colour another's, and return one verdict object per name in \`verdicts\`.

${b.map(_nameBlock).join('\n\n──────────\n\n')}`,
    {schema:VERDICT_BATCH_SCHEMA, phase:'Verify', label:'verify:'+b.map(x=>x.r.t).join('+'), effort:'high', model:'sonnet'})))
const _vByT={}
for(const br of batchResults){ if(br&&Array.isArray(br.verdicts)) for(const v of br.verdicts){ if(v&&v.ticker) _vByT[String(v.ticker).toUpperCase()]=v } }
const verdicts = finalists.map(r=>{ const v=_vByT[String(r.t).toUpperCase()]; return v?{...r,verdict:v}:null })
const _missing = finalists.filter(r=>!_vByT[String(r.t).toUpperCase()]).map(r=>r.t)
if(_missing.length) log(`Verify returned no verdict for: ${_missing.join(', ')} — treated as unverified, NOT as a pass.`)
// INCLUSION is now the business test alone. A weak entry no longer removes a name — it shrinks it
// (entryHaircut below), so a market where everything is a bit extended produces a smaller, more
// defensive book rather than an empty one.
const ok = (x)=> x && x.verdict && x.verdict.businessOk !== false && x.verdict.recommendation !== 'avoid'
const survivors = verdicts.filter(Boolean).filter(ok)
const eq = (x)=> (typeof x.verdict.entryQuality === 'number' ? x.verdict.entryQuality : (x.verdict.supports ? 6 : 3))
log(`Survivors ${survivors.length}/${finalists.length} (business test): `+survivors.map(s=>`${s.t}${eq(s)<4?` [thin entry ${eq(s)}/10]`:''}`).join(', '))
const synthPool=survivors
if (!synthPool.length) throw new Error('No verified survivors; retain the previous target')
// THE HAIRCUT IS RELATIVE TO THE COHORT, NOT TO A FIXED BAR (Mandate A, 2026-09-08).
// The old scale was `0.55 + 0.045*entryQuality`, measured against an absolute notion of a "good" entry.
// But entryQuality verdicts cluster hard — on 2026-08-25 all sixteen came back 2-5, TEN of them exactly
// 3 — so an absolute scale haircut EVERY name at once by roughly the same factor. Since the synthesis
// normalizes weights to ~100%, a uniform haircut cannot change the relative ordering; the freed weight
// had nowhere to go but the index core and the ballast. That is a market-timing call ("everything is
// expensive, hold more cash-like things") produced by a scorer only ever asked to rank entries, and it
// is precisely what this account's mandate says it does not do.
// Centring on the cohort MEDIAN makes a uniformly-extended cohort produce haircuts of 1.0 across the
// board — the same book at the same weights — while a name that is genuinely a worse entry THAN ITS
// PEERS is still shrunk. finalize-target.mjs applies the identical rule to the entry ZONES; keep the
// two in step. Bounded either side so one outlier verdict can't erase or double a position.
const eqMedian=(()=>{const a=synthPool.map(eq).filter(Number.isFinite).sort((x,y)=>x-y)
  if(!a.length) return 5
  const m=Math.floor(a.length/2); return a.length%2?a[m]:(a[m-1]+a[m])/2})()
const haircut=(q)=>+Math.min(1.20,Math.max(0.70,1+0.06*(q-eqMedian))).toFixed(2)
log(`Entry-quality cohort median ${eqMedian} — haircuts are RELATIVE to it (a uniformly extended tape yields 1.00 across the board)`)
const forSynth=synthPool
  .map(s=>({ticker:s.t,sector:s.sec,px:s.px,hi52:s.hi,lo52:s.lo,composite:s.composite,
    entryQuality:eq(s), entryQualityMedian:eqMedian, entryHaircut:haircut(eq(s)),
    sleeves:{momentum:s.m,quality:s.q,growth:s.g,catalyst:s.c,valuation:s.v,...((FLOW_WEIGHT>0&&s.f!=null)?{flow:s.f}:{})},verdict:s.verdict}))

phase('Synthesize')
const incumbency = (Object.keys(HELD).length || PRIOR_TARGET)
  ? `\nTURNOVER IS A COST — THE CURRENT BOOK IS THE NULL HYPOTHESIS.${Object.keys(HELD).length?` The account currently holds: ${JSON.stringify(Object.entries(HELD).map(([t,h])=>h.w!=null?`${t} ${h.w}%`:t))}.`:''}${PRIOR_TARGET?` The prior target was: ${JSON.stringify(PRIOR_TARGET)}.`:''} Every held name you leave out of this allocation triggers a real short-term-taxable exit — and a deterministic churn governor will retain it one extra cycle anyway, while a name the account sold within 14 days cannot be rebought (its weight sits in an index placeholder). So a name dropped this week and re-added next week produces pure cost and zero position change. Displace an incumbent only when the replacement is MATERIALLY stronger (a broken thesis, or a decisively higher composite) — never for a marginal score difference; prefer adjusting an incumbent's WEIGHT to swapping it out. If you do drop a held name, the summary must say in one clause why its thesis is broken rather than merely less exciting.`
  : ''
const alloc = await agent(`Build the long-only target allocation for the agentic cash account ($${(args&&args.book)||1000} book, fractional OK) from these VERIFIED survivors.${incumbency} Each carries sleeve scores (0-10), composite, sector, price, 52wk range, adversarial verdict.\nTHE MANDATE IS TO BEAT SPY over rolling 12-month windows (owner-set 2026-09-08). This account accepts tracking error and drawdowns as deep as or deeper than SPY's. It is NOT a capital-preservation book: there is NO defensive floor, NO mandated gold sleeve, and the index core is a residual rather than a ballast position. Anything you allocate that merely tracks the benchmark is weight that cannot beat it, so every slot must earn its place on the research — "hold something safe because the tape looks extended" is not a decision this account makes. Downside is controlled by the correlation-cluster caps below and by a book-level breaker that acts on the book falling BEHIND SPY, not on it falling WITH SPY.
Rules: 10-12 names, SECTOR-DIVERSIFIED (max 2/sector); conviction-weighted toward MULTI-sleeve strength; floor ~6%, cap 25%; weights sum ~100%.
INDEX CORE IS A RESIDUAL — 5-10% MAX. Include SPY only as somewhere to put weight you genuinely cannot allocate on conviction (add it, not a survivor); never as ballast, never above 10%. A 20% index sleeve is 20% of the book that can only ever MATCH the benchmark this account exists to beat. If you want more index, the honest answer is a larger position in your best name, not a bigger tracker.\nENTRY QUALITY SIZES, IT DOES NOT VETO — AND IT IS SCORED RELATIVE TO THIS COHORT. Each survivor carries entryQuality (0-10), the cohort's MEDIAN entryQuality, and a precomputed entryHaircut centred on that median (1.00 = a typical entry for this batch, above 1 better, below 1 worse). Size on conviction, then scale by the haircut. Do NOT additionally shrink the whole book because most entryQuality scores look low: these verdicts cluster hard (a batch where nearly every name scores 3 is normal in a strong tape), the haircut has already priced the RELATIVE differences, and shrinking everything just pushes weight into the index sleeve — the market-timing this mandate forbids. A sound business at a poor entry belongs in the book at a REDUCED weight with its entryZone set where it IS worth owning; it does not belong in cash. Never drop a name for entry alone.\nENTRY ZONES MUST BE REACHABLE. Set entryZone around a price the stock can plausibly trade at soon (near spot, or a specific nearby support you name). A zone far below spot reads as 'never buy' to the executor and strands the cash — if you genuinely want to wait for a deep pullback, say so by cutting the WEIGHT, not by setting an unreachable zone.\nRISK-AWARE WEIGHTING (a deterministic post-process — finalize-target.mjs — RE-ENFORCES these caps after you, so aim to satisfy them yourself to avoid being overridden):\n  • CORRELATION-CLUSTER cap: the megacap-tech/AI complex — NVDA, AVGO, AMD, AAPL, MSFT, GOOGL, META, AMZN, ORCL, NFLX, CRM, TSLA, PLTR, NOW, SNOW, CRWD, PANW, ANET, MRVL, MU, TSM, SMCI, ADBE, INTU, ARM (they co-move; "sector-diversified" labels hide this, and so does market cap — TSM is a semi, TSLA an automaker and NOW a software firm, but all three trade as the same AI bet) — must sum to ≤48% of the book combined. Also payments (V+MA) ≤20%, staples ≤25%, utilities ≤20%, REITs ≤18%, telecom ≤15%. SPY/index is UNCAPPED by the cluster rules, but see the 5-10% residual limit above — under Mandate A the index sleeve is a leftover, not a diversifier to lean on.\n  • NO DEFENSIVE FLOOR (Mandate A, 2026-09-08 — this replaced a ≥15% floor). Do NOT add staples, utilities, telecom, REITs or a low-vol vehicle to make the book feel safer. SPY already carries ~9% defensive weight, so a book forced to hold 15% was structurally SHORT the benchmark's growth names by ~6pp before picking a single stock. A defensive name is welcome ONLY if it wins its slot on the composite like anything else — chosen because the research rates it, never because the book "needs ballast". The defensive total is still measured and reported, so pick on merit and let the number be whatever it is.\n  • VOL-SCALED sizing: give WILDER names a SMALLER slot for the same conviction. A name whose 52wk range (hi−lo)/price is much wider than ~0.42 (e.g. LLY, NFLX) should carry a materially lower weight than a tight compounder at equal conviction. Don't put a full 25% into a high-vol single name.\nPer name: sector, weightPct, dollars, one-line thesis naming the driving sleeves, entryZone near live price, protective stop (~8-12% below or under 50-DMA), take-profit target, reward:risk. SPY = wide stop / "core hold". Sanity-check live quotes before sizing. Summary: 2-3 sentences on factor/sector balance + risk posture, explicitly noting BOTH the megacap-tech cluster total AND the defensive total (and which names make it up).\nSurvivors: ${JSON.stringify(forSynth)}`,
  {schema:ALLOC_SCHEMA, phase:'Synthesize', label:'synthesize', effort:'high'})

// `sec/px/hi/lo` ride along deliberately (2026-08-25): finalize-target.mjs feeds this array back in as
// its `universe`, and WITHOUT px/hi/lo the vol gate silently cannot bind — volProxy falls back to the
// neutral REF_RANGE, so a wide-range pharma name (LLY, 52wk range/price 0.48) counts as defensive
// ballast and satisfies the floor with exactly the kind of position that floor exists to offset.
return { researchVersion:'evidence-v1', research:{evidence:Object.fromEntries(U.map(u=>[u.t,{momentum:M[u.t]||null,quality:Q[u.t]||null,growth:G[u.t]||null,catalyst:C[u.t]||null}]))},
  // The report dates this run judged by, so finalize-target.mjs applies the rule to the same ones. Absent when none came in.
  ...(Object.keys(_RD).length ? {reportDates:_RD} : {}),
  ranking: ranked.map(r=>({t:r.t,sec:r.sec,px:r.px,hi:r.hi,lo:r.lo,evidence:r.evidence||[],composite:r.composite,m:r.m,q:r.q,g:r.g,c:r.c,v:r.v,f:r.f})),
  flowWeight: FLOW_WEIGHT,
  finalists: finalists.map(f=>f.t),
  challengers,          // names that reached verify ONLY because of the reserved quota (2026-08-25)
  meritCount,
  verdicts: verdicts.filter(Boolean).map(x=>({t:x.t,rec:x.verdict.recommendation,conf:x.verdict.confidence,
    supports:x.verdict.supports,businessOk:x.verdict.businessOk,entryQuality:x.verdict.entryQuality,
    risk:x.verdict.biggestRisk,entryRisk:x.verdict.entryRisk,evidence:x.verdict.evidence||[]})),
  allocation: alloc }
