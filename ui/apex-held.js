/* Held-name entry plans (Jack, Dec 9 2026). Shared by the publisher's private review and the dashboard;
   kept out of ui/apex-live.js so the price-alert Worker bundle is unchanged.
   producer/apex-entry-plans.mjs records, in the encrypted book (main.apexEntryPlans), the v2.9 selection
   levels a held name was bought on. A holding with no weekly held plan uses them as its research exit
   plan; a weekly plan, when present, stays the exit plan and keeps the original as entryPlan for display.
   Research levels only. IREN never. Returns a new object; never mutates its inputs. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ApexHeld = api;
})(globalThis, function () {
  'use strict';
  const CORE = 'IREN';
  const str = x => typeof x === 'string' && x.trim().length > 0;
  const symbol = x => str(x) && /^[A-Z][A-Z0-9]{0,9}(?:[.-][A-Z0-9]{1,4})?$/.test(x);
  const positive = x => Number.isFinite(x) && x > 0;
  const stamp = s => str(s) && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(s) ? Date.parse(s) : NaN;
  function withEntryPlans(out, entry) {
    if (!out || !Array.isArray(out.heldLevels)) return out;
    const plans = entry && typeof entry.plans === 'object' && entry.plans ? entry.plans : {};
    const held = out.heldLevels.map(r => ({ ...r }));
    const bySym = new Map(held.map(r => [r.sym, r]));
    for (const [sym, p] of Object.entries(plans)) {
      if (!symbol(sym) || sym === CORE || !p || !positive(p.stop) || !positive(p.tp1) || !(p.tp1 > p.stop) ||
          !Number.isFinite(stamp(p.scan))) continue;
      const limit = positive(p.limit) && p.limit > p.stop && p.limit < p.tp1 ? p.limit : null;
      const original = { limit, stop: p.stop, tp1: p.tp1, scan: p.scan };
      const weekly = bySym.get(sym);
      if (weekly) { weekly.entryPlan = original; continue; }
      const row = { sym, stop: p.stop, tp1: p.tp1, picked: false, watchOnly: true, levelsSetAt: p.scan, entryPlan: original,
        levelsNote: 'Bought on the v2.9 weekly selection. Original levels kept until a weekly held plan replaces them.' };
      if (limit) row.limit = limit;
      if (positive(p.atr)) row.atr = p.atr;
      if (str(p.name)) row.name = p.name;
      held.push(row); bySym.set(sym, row);
    }
    return { ...out, heldLevels: held };
  }
  return Object.freeze({ withEntryPlans });
});
