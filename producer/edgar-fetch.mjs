// producer/edgar-fetch.mjs — fetch SEC EDGAR companyfacts for the whole screening universe (2026-12-03).
//
// Runs in GitHub Actions (.github/workflows/edgar.yml), not in a Claude session: Claude's workspace
// cannot reach data.sec.gov. Writes two PUBLIC files that contain SEC filing data only:
//   producer/edgar-cache.json     { TICKER: { cik, quarters:[...] } }   (same quarter shape as fundamentals-cache.json)
//   producer/edgar-coverage.json  before/after coverage against producer/fundamentals-cache.json
// ADDITIVE: nothing reads these files yet. Switching the research pipelines to them is a separate,
// owner-approved step once coverage is verified.
//
// SEC fair-access rules: declare a User-Agent with a contact, stay under 10 requests/second.
// The contact comes from the SEC_USER_AGENT environment variable and is never written to a file.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { quartersFromFacts, cik10, fieldCount, FIELDS, RESTRICTED_SOURCE } from './edgar.mjs';
import { ANALYZE_BENCH, apexSymbols, targetSymbols } from './analyze-universe.mjs';
import { RESEARCH_SYMBOLS } from './research-universe.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
const UA = process.env.SEC_USER_AGENT || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);
const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const readJson = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d);

export function universe() {
  const cache = readJson(join(DIR, 'fundamentals-cache.json'), {});
  const all = [...ANALYZE_BENCH, ...RESEARCH_SYMBOLS, ...apexSymbols(), ...targetSymbols(), ...Object.keys(cache)];
  return [...new Set(all.map((s) => String(s || '').toUpperCase()).filter(Boolean))].sort();
}

async function get(url) {
  let last = { status: 0 };
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Encoding': 'gzip, deflate' } });
    if (r.status === 404) return { status: 404 };
    if (r.ok) return { status: 200, json: await r.json() };
    // keep the first line or two of the refusal so the log says WHY (undeclared tool, rate limit, blocked network)
    const body = (await r.text().catch(() => '')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
    last = { status: r.status, body };
    await sleep(1500 * (i + 1));   // 429/5xx/403: back off, then retry
  }
  return last;
}

// Coverage of one cache for one ticker at `asOf`: newest quarter, age, fields present, inside 120 days.
function cover(entry, asOf) {
  const q = entry && Array.isArray(entry.quarters) && entry.quarters.slice().sort((a, b) => (a.periodEnd < b.periodEnd ? 1 : -1))[0];
  if (!q) return { newest: null, fields: 0, within120: false, source: null };
  return { newest: q.periodEnd, fields: fieldCount(q), within120: days(q.periodEnd, asOf) <= 120, source: q.source || null };
}
const provider = (s) => (!s ? null : RESTRICTED_SOURCE.test(s) ? 'restricted' : /sec/i.test(s) ? 'sec' : 'other');

export function coverageReport(tickers, before, after, notes, asOf) {
  const rows = tickers.map((t) => {
    const b = cover(before[t], asOf), a = cover(after[t], asOf);
    return { ticker: t, before: { newest: b.newest, fields: b.fields, within120: b.within120, provider: provider(b.source) },
      after: { newest: a.newest, fields: a.fields, within120: a.within120 }, note: notes[t] || null };
  });
  const n = (f) => rows.filter(f).length;
  const hist = (side) => Object.fromEntries(Array.from({ length: FIELDS.length + 1 }, (_, i) => [`${i}/${FIELDS.length}`, n((r) => r[side].fields === i)]));
  return {
    asOf, universe: tickers.length,
    before: { anyQuarter: n((r) => r.before.newest), within120: n((r) => r.before.within120),
      fromRestrictedProvider: n((r) => r.before.provider === 'restricted'), fieldHistogram: hist('before') },
    after: { anyQuarter: n((r) => r.after.newest), within120: n((r) => r.after.within120), fieldHistogram: hist('after') },
    lostCoverage: rows.filter((r) => r.before.within120 && !r.after.within120).map((r) => r.ticker),
    gainedCoverage: rows.filter((r) => !r.before.within120 && r.after.within120).map((r) => r.ticker),
    notCovered: rows.filter((r) => !r.after.within120).map((r) => ({ ticker: r.ticker, newest: r.after.newest, note: r.note })),
    rows,
  };
}

async function main() {
  if (!UA || !/@/.test(UA)) {
    console.error('SEC_USER_AGENT is not set (needs a name and a contact address). Set the repository variable SEC_USER_AGENT. Nothing fetched.');
    process.exit(2);
  }
  const asOf = today();
  const tickers = universe();
  const map = await get('https://www.sec.gov/files/company_tickers.json');
  if (map.status !== 200) {
    console.error(`company_tickers.json (www.sec.gov) failed: HTTP ${map.status} :: ${map.body || ''}`);
    // one probe of the API host, so the log shows whether the refusal is host-specific
    const probe = await get('https://data.sec.gov/api/xbrl/companyconcept/CIK0000320193/us-gaap/NetIncomeLoss.json');
    console.error(`probe data.sec.gov: HTTP ${probe.status} :: ${probe.body || 'ok'}`);
    process.exit(1);
  }
  const cikOf = {};
  for (const r of Object.values(map.json)) cikOf[String(r.ticker).toUpperCase()] = r.cik_str;

  const prev = readJson(join(DIR, 'edgar-cache.json'), {});
  const out = {}; const notes = {};
  for (const t of tickers) {
    const cik = cikOf[t] ?? cikOf[t.replace('.', '-')];
    if (cik === undefined) { notes[t] = 'no SEC CIK for this ticker (fund, index or foreign listing)'; continue; }
    await sleep(160);   // about 6 requests/second, under the SEC's 10/second ceiling
    const r = await get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik10(cik)}.json`);
    if (r.status === 404) { notes[t] = 'no XBRL company facts at the SEC (fund or non-XBRL filer)'; continue; }
    if (r.status !== 200) { notes[t] = `retrieval failed: HTTP ${r.status}`; if (prev[t]) out[t] = prev[t]; continue; }
    const quarters = quartersFromFacts(r.json, { asOf, fetchedAt: asOf });
    if (!quarters.length) { notes[t] = r.json.facts && r.json.facts['ifrs-full'] ? 'files under IFRS (20-F/40-F): no quarterly US-GAAP facts' : 'no quarter with both revenue and net income in US-GAAP facts'; continue; }
    out[t] = { cik: cik10(cik), quarters };
  }
  const before = readJson(join(DIR, 'fundamentals-cache.json'), {});
  const report = coverageReport(tickers, before, out, notes, asOf);
  writeFileSync(join(DIR, 'edgar-cache.json'), JSON.stringify(out, null, 1) + '\n');
  writeFileSync(join(DIR, 'edgar-coverage.json'), JSON.stringify(report, null, 1) + '\n');
  const { rows, ...summary } = report;
  console.log(JSON.stringify(summary, null, 1));
  const failed = Object.values(notes).filter((x) => /retrieval failed/.test(x)).length;
  if (failed > tickers.length / 4) { console.error(`too many retrieval failures (${failed})`); process.exit(1); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
