// Apex ••••0741 held-name entry plans (Jack, Dec 9 2026: "Ensure research levels persist when
// weekly recommendations change").
//
// A name bought from the frozen v2.9 weekly selection has research levels (entry limit, stop,
// target) in data/apex-live-v29.json, but the held-plan file (data/apex-targets.json heldLevels)
// is only rewritten by the Monday research. Until then the app had no stop or target for it, and
// the next week's selection replaces the file entirely. This records the selection levels a held
// name was bought on, once, inside the encrypted book, and carries them forward unchanged.
//
// Research levels only. Never reads, writes or infers a broker order. IREN is owner-managed and
// never gets a plan. A plan is never overwritten: the original levels stay the original levels.
import ApexLive from '../ui/apex-live.js';

const CORE = 'IREN';
const validSymbol = s => typeof s === 'string' && /^[A-Z][A-Z0-9.-]{0,9}$/.test(s);
const positive = x => typeof x === 'number' && Number.isFinite(x) && x > 0;

function cleanPlan(p) {
  if (!p || !positive(p.stop) || !positive(p.tp1) || !(p.tp1 > p.stop)) return null;
  if (p.limit != null && !(positive(p.limit) && p.limit > p.stop && p.limit < p.tp1)) return null;
  if (!Number.isFinite(Date.parse(p.scan)) || !Number.isFinite(Date.parse(p.recordedAt))) return null;
  const out = { limit: positive(p.limit) ? p.limit : null, stop: p.stop, tp1: p.tp1, scan: p.scan, recordedAt: p.recordedAt,
    source: 'v2.9 selection' };
  if (positive(p.atr)) out.atr = p.atr;
  if (positive(p.trigger)) out.trigger = p.trigger;
  if (typeof p.name === 'string' && p.name.length <= 80) out.name = p.name;
  return out;
}

/**
 * @param {object} o
 * @param {object|null} o.prior      prior snapshot's main.apexEntryPlans
 * @param {object|null} o.manifest   data/apex-live-v29.json
 * @param {object|null} o.legacy     data/apex-targets.json (weekly held plans)
 * @param {string[]|null} o.held     symbols held in ••••0741 this run, or null when positions were not fetched
 * @param {string[]|null} o.priorHeld symbols held in the prior snapshot, or null when unknown
 * @param {string} o.at              this run's generatedAt
 * @returns {{asOf:string, plans:object, added:string[], dropped:string[]}}
 */
export function carryEntryPlans({ prior, manifest, legacy, held, priorHeld, at, now = Date.parse(at) }) {
  const plans = {};
  for (const [s, p] of Object.entries(prior && typeof prior.plans === 'object' && prior.plans ? prior.plans : {})) {
    const c = validSymbol(s) && s !== CORE ? cleanPlan(p) : null;
    if (c) plans[s] = c;
  }
  const added = [], dropped = [];
  // Positions not read this run: keep every plan exactly as it was. A missing read proves nothing.
  if (!Array.isArray(held)) return { asOf: prior?.asOf ?? null, plans, added, dropped };
  const holding = new Set(held.filter(s => validSymbol(s) && s !== CORE));
  for (const s of Object.keys(plans)) if (!holding.has(s)) { delete plans[s]; dropped.push(s); }
  let ok = false;
  try { ok = ApexLive.validate(manifest, now) === true; } catch { ok = false; }
  if (ok) {
    const weekly = new Set((Array.isArray(legacy?.heldLevels) ? legacy.heldLevels : []).map(r => r?.sym));
    const before = Array.isArray(priorHeld) ? new Set(priorHeld) : null;
    for (const r of manifest.top5) {
      const s = r?.sym;
      if (!holding.has(s) || plans[s]) continue;
      // Bought on this selection: a new position, or a holding with no weekly held plan yet.
      // A name held before this selection and already covered weekly keeps the weekly plan only.
      const isNew = before ? !before.has(s) : false;
      if (!isNew && weekly.has(s)) continue;
      const c = cleanPlan({ limit: r.limit, stop: r.stop, tp1: r.tp1, atr: r.atr, trigger: r.trigger, name: r.name,
        scan: manifest.asOf, recordedAt: at });
      if (c) { plans[s] = c; added.push(s); }
    }
  }
  return { asOf: at, plans, added, dropped };
}
