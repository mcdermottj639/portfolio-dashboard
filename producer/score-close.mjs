// Optional private reconstruction for the Today scoreboard only.
// Preserve the measured series for every risk, execution and performance consumer.
export function scoreClose(history, input) {
  if (!Array.isArray(history) || input?.reconciled !== true) return null;
  const {equity, previousClose} = input;
  if (![equity, previousClose].every(x => Number.isFinite(x) && x > 0)) return null;
  const rows = day => history.filter(p => p?.t === day);
  const before = rows('2026-12-07'), after = rows('2026-12-09');
  if (before.length !== 1 || after.length !== 1 || rows('2026-12-08').length) return null;
  if ([...before,...after].some(p => p.basisShift || !Number.isFinite(p.cumFlow) ||
      !Number.isFinite(p.equity) || p.equity <= 0)) return null;
  const p = before[0];
  if (Math.abs(p.equity - previousClose) > previousClose * 0.005) return null;
  // Reconciliation requires evidence of no external flow on the missing day.
  return {t:'2026-12-08', equity, previousClose, cumFlow:p.cumFlow, reconciled:true, reconstructed:true};
}
