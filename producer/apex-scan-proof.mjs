import {readFileSync} from 'node:fs';
const plan = JSON.parse(readFileSync(new URL('./apex-paper-scan.json', import.meta.url))).batches;

// Check source breadth before freezing AND when projecting the immutable scan.
// A split leaf can be empty, but all children of a broad parent cannot be empty.
export function coverageProblem(batches, unique, cohorts, asOf) {
  const invalid = 'Incomplete or ambiguous scan plan.';
  if (!Array.isArray(batches)) return invalid;
  const byLabel = new Map(batches.map(b => [b?.label,b]));
  if (byLabel.size !== batches.length) return invalid;
  let total = 0;
  function consume(label) {
    if (byLabel.has(label)) {
      const b = byLabel.get(label);
      byLabel.delete(label);
      if (!Number.isSafeInteger(b.rows) || b.rows < 0 || b.rows !== b.total) return NaN;
      total += b.rows;
      return b.rows;
    }
    if (![...byLabel.keys()].some(k => typeof k === 'string' && k.startsWith(label+'-'))) return NaN;
    return consume(label+'-a') + consume(label+'-b');
  }
  const counts = plan.map(b => consume(b.label));
  if (byLabel.size || !counts.every(Number.isFinite)) return invalid;
  const empty = counts.filter(n => n === 0).length;
  if (empty) return 'Empty scanner groups: '+empty+' of '+counts.length+'. Verify source coverage.';
  if (!Number.isSafeInteger(unique) || unique <= 0 || unique > total) return invalid;
  // Only use earlier freezes. Never use today's count as its own baseline.
  const history = (cohorts || []).filter(c => c?.asOf?.slice(0,10) < String(asOf).slice(0,10)
    && Number.isSafeInteger(c.universeCount) && c.universeCount > 0)
    .sort((a,b) => b.asOf.localeCompare(a.asOf)).slice(0,3)
    .map(c => c.universeCount).sort((a,b) => a-b);
  if (history.length === 3 && unique * 2 < history[1])
    return 'Scanner breadth below half the prior three cohort median. Verify source coverage.';
  return null;
}
