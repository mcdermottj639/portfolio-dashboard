// Offline projection of the original scanner's wider ranked pool. Private stdin,
// allowlisted public output. Never modify targets, schedule a scan or place orders.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import Apex from '../ui/apex.js';
import Alternatives from '../ui/apex-alternatives.js';

function check(ok) {
  if (!ok) throw new Error('Incomplete or inconsistent scan evidence');
}
const reference = s => typeof s === 'string' && !!s.trim();
export function buildAlternatives({scan,pool}) {
  check(scan && pool && pool.asOf === scan.asOf && pool.rulesVersion === scan.rulesVersion &&
    pool.complete === true && reference(pool.source) && Array.isArray(pool.candidates) &&
    Number.isSafeInteger(pool.expectedCount) && pool.expectedCount === pool.candidates.length);
  const seen = new Set(), ranks = new Set(), rows = [];
  for (const r of pool.candidates) {
    check(typeof r?.sym === 'string' && /^[A-Z][A-Z0-9.-]{0,9}$/.test(r.sym) && !seen.has(r.sym) &&
      Number.isSafeInteger(r.rank) && r.rank > 0 && !ranks.has(r.rank) && r.checks &&
      Object.keys(r.checks).every(g => Alternatives.gates.includes(g)));
    seen.add(r.sym); ranks.add(r.rank);
    // A documented veto is conclusive. Otherwise every check must be known.
    const checks = Alternatives.gates.map(g => r.checks[g]);
    if (checks.some(c => c?.pass === false && reference(c.evidence))) continue;
    check(checks.every(c => c?.pass === true && reference(c.evidence)));
    const {sym,rank,limit,stop,target,maxPx,orderType} = r;
    const out = {sym,rank,limit,stop,target,maxPx,orderType,passed:[...Alternatives.gates]};
    if (orderType !== 'limit') out.trigger = r.trigger;
    if (r.setup !== undefined) out.setup = r.setup;
    // Only a prior session close cleared for public distribution may be copied.
    if (r.publishPriorClose === true) {
      check(reference(r.priorCloseEvidence) && Number.isFinite(r.priorClose) && r.priorClose > 0);
      out.priorClose = r.priorClose;
    }
    rows.push(out);
  }
  const block = {schema:1,asOf:scan.asOf,rulesVersion:scan.rulesVersion,complete:true,
    rows:rows.sort((a,b)=>a.rank-b.rank)};
  check(Alternatives.read({...scan,alternatives:block},Apex.C.RR_MIN) !== null);
  return block;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = buildAlternatives(JSON.parse(readFileSync(0,'utf8')));
    process.stdout.write(JSON.stringify(result,null,2)+'\n');
  } catch {
    console.error('Cannot publish alternatives. Verify the original pool, coverage and gates. Omit the block until reconciled.');
    process.exitCode = 1;
  }
}
