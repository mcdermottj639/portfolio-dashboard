// Offline arithmetic over manually reviewed SEC quarterly statement pairs.
// Never fetch data, update a feed or infer eligibility.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DAY = 86400000;
const ticker = s => typeof s === 'string' && /^[A-Z][A-Z0-9.-]{0,11}$/.test(s);
const day = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
function instant(s) {
  if (typeof s !== 'string' || !day(s.slice(0, 10)) ||
      !/T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(s.slice(10)))
    return NaN;
  return Date.parse(s);
}
function cited(r) {
  const m = /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/(\d{18})\/([\w.-]+\.htm[l]?)$/.exec(r.exhibit);
  if (!m || /-index\.html?$/.test(m[2])) return false;
  const id = m[1], prefix = r.exhibit.slice(0,-m[2].length) +
    id.slice(0,10)+'-'+id.slice(10,12)+'-'+id.slice(12)+'-index.htm';
  return r.filing === prefix || r.filing === prefix+'l';
}
function comparable(r) {
  const { current:a, prior:b } = r;
  if (!day(a?.end) || !day(b?.end) || !Number.isInteger(a.year) || b.year !== a.year-1 ||
      ![1,2,3,4].includes(a.quarter) || b.quarter !== a.quarter ||
      r.basis !== 'quarterly-reported-GAAP-USD' || !cited(r)) return false;
  const gap = (Date.parse(a.end)-Date.parse(b.end))/DAY;
  return gap >= 350 && gap <= 380 && a.end <= r.acceptedAt.slice(0,10);
}
function growth(now, prior) {
  if (!Number.isFinite(now) || !Number.isFinite(prior)) return [null,'missing_value'];
  if (prior <= 0) return [null,'nonpositive_base'];
  const pct = (now/prior-1)*100;
  return Number.isFinite(pct) ? [pct,'available'] : [null,'invalid_value'];
}
function review(symbol, records, cutoff, maxAgeDays) {
  const blank = {symbol,revenueGrowthPct:null,dilutedEpsGrowthPct:null};
  const rows = records.filter(r => r.symbol === symbol);
  if (!rows.length) return {...blank,status:'missing'};
  if (rows.some(r => !Number.isFinite(instant(r.acceptedAt))))
    return {...blank,status:'invalid_acceptance'};
  const known = rows.filter(r => instant(r.acceptedAt) < cutoff);
  if (!known.length) return {...blank,status:'late'};
  if (known.some(r => !day(r.current?.end))) return {...blank,status:'invalid_period'};
  const end = known.map(r => r.current.end).sort().at(-1);
  const latest = known.filter(r => r.current.end === end);
  if (!latest.every(comparable)) return {...blank,status:'review_evidence',periodEnd:end};
  const key = r => JSON.stringify([r.exhibit.split('/')[6], ...[r.current,r.prior].flatMap(p =>
    [p.year,p.quarter,p.end,p.revenueMillions,p.dilutedEps])]);
  if (new Set(latest.map(key)).size > 1)
    return {...blank,status:'conflict',periodEnd:end,filings:latest.map(r => r.filing)};
  const r = latest.sort((a,b) => instant(a.acceptedAt)-instant(b.acceptedAt))[0];
  const ageDays = Math.floor(cutoff/DAY)-Date.parse(end)/DAY;
  const evidence = {periodEnd:end,priorEnd:r.prior.end,ageDays,acceptedAt:r.acceptedAt,
    exhibit:r.exhibit,filing:r.filing};
  if (maxAgeDays !== null && ageDays > maxAgeDays) return {...blank,...evidence,status:'stale'};
  const [revenueGrowthPct,status] = growth(r.current.revenueMillions,r.prior.revenueMillions);
  const [dilutedEpsGrowthPct,epsStatus] = growth(r.current.dilutedEps,r.prior.dilutedEps);
  return {symbol,status,revenueGrowthPct,epsStatus,dilutedEpsGrowthPct,...evidence};
}

export function reviewSec({asOf,symbols,maxAgeDays=null,records}) {
  const cutoff = instant(asOf);
  if (records === undefined)
    records = JSON.parse(readFileSync(new URL('./apex-screen-sec.json',import.meta.url),'utf8'));
  if (!Number.isFinite(cutoff) || !Array.isArray(symbols) || !symbols.length ||
      !symbols.every(ticker) || new Set(symbols).size !== symbols.length ||
      !Array.isArray(records) || !records.every(r => ticker(r?.symbol)) ||
      (maxAgeDays !== null && (!Number.isSafeInteger(maxAgeDays) || maxAgeDays < 0)))
    throw new Error('Invalid review input');
  return {researchOnly:true,eligibility:'not_evaluated',productionApproval:'not_evaluated',
    asOf,maxAgeDays,rows:symbols.map(s => review(s,records,cutoff,maxAgeDays))};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(reviewSec(JSON.parse(readFileSync(0,'utf8'))),null,2));
  } catch {
    console.error('Invalid evidence input. See producer/APEX-SCREEN-SEC.md.');
    process.exitCode=1;
  }
}
