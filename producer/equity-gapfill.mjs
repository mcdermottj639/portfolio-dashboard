/* One-time fill of a missed close in data.agentic.equityHistory (2026-12-09).
   No refresh ran on Tue 2026-12-08 (no snapshot between Dec 7 4:38 PM and Dec 9 8:38 AM ET), so the
   ••••3900 series has no Dec 8 point and the Today Scoreboard's 5-day Agentic window (basis Nov 30,
   end Dec 8) cannot be scored. Robinhood keeps no account-value history, so the point is rebuilt from
   broker records read on 2026-12-09:
   - holdings at the Dec 8 close = current positions less today's fills (no ••••3900 orders Dec 4–8;
     Dec 9: sold MSFT 3.503932, CVX 4.121585, PEP 3.442763; bought VTI 6.738296);
   - cash at the Dec 8 close = cash now 561.48 − (sale proceeds 2950.60 − purchases 2410.96) = 21.84;
   - Robinhood regular-session Dec 8 day-bar closes. Equity 9459.37; the same method gives 9368.46 for
     the Dec 7 close.
   Guard: applied only when Dec 7 and Dec 9 points exist, Dec 8 is absent, and the RECORDED Dec 7
   equity is within 0.5% of the rebuilt 9368.46 (proves the holdings/cash assumption; an unseen
   dividend or transfer would break it). cumFlow is carried from Dec 7, so any Dec 8–9 transfer stays
   in the Dec 8→9 interval. The point is stamped `reconstructed` so it is never mistaken for a recorded
   snapshot. Self-disabling: a no-op once Dec 8 exists. Delete with its build-data call afterwards. */
export const GAPFILLS = [
  { account: 'agentic', day: '2026-12-08', prevDay: '2026-12-07', nextDay: '2026-12-09',
    equity: 9459.37, checkPrevEquity: 9368.46, tolerance: 0.005 },
];

export function fillGap(history, g) {
  if (!Array.isArray(history)) return { history, applied: false, reason: 'no history' };
  const at = (d) => history.find((p) => p && p.t === d);
  if (at(g.day)) return { history, applied: false, reason: 'already present' };
  const prev = at(g.prevDay), next = at(g.nextDay);
  if (!prev || !next) return { history, applied: false, reason: 'neighbours missing' };
  if (!(prev.equity > 0) || typeof prev.cumFlow !== 'number') return { history, applied: false, reason: 'prior point incomplete' };
  if (prev.basisShift || next.basisShift) return { history, applied: false, reason: 'basis shift nearby' };
  if (Math.abs(prev.equity / g.checkPrevEquity - 1) > g.tolerance)
    return { history, applied: false, reason: `recorded ${g.prevDay} equity ${prev.equity} differs from rebuilt ${g.checkPrevEquity}` };
  const point = { t: g.day, equity: g.equity, cumFlow: prev.cumFlow, reconstructed: true };
  const out = [...history, point].sort((a, b) => String(a.t).localeCompare(String(b.t)));
  return { history: out, applied: true };
}

export function applyGapFills(prior) {
  const log = [];
  for (const g of GAPFILLS) {
    const blk = prior && prior[g.account];
    if (!blk || !Array.isArray(blk.equityHistory)) continue;
    const r = fillGap(blk.equityHistory, g);
    if (r.applied) blk.equityHistory = r.history;
    log.push({ ...g, applied: r.applied, reason: r.reason || null });
  }
  return log;
}
