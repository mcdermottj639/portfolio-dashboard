/* Optional scan-time alternatives. For display only. The adapter must check
   weekly freshness separately. Nothing here creates targets, trades or scores. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ApexAlternatives = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const gates = Object.freeze(['research','tradable','earnings','wash','exit','name','theme','cluster','leverage','room']);
  const object = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const positive = x => Number.isFinite(x) && x > 0;
  const symbol = s => typeof s === 'string' && /^[A-Z][A-Z0-9.-]{0,9}$/.test(s);
  const only = (obj, keys) => Object.keys(obj).every(k => keys.includes(k));
  const setups = ['normal','pullback','overextended','overextended pullback','breakout'];
  function excluded(scan) {
    if (!object(scan?.targets)) return null;
    const names = new Set(['IREN', scan.core || 'IREN', ...Object.keys(scan.targets)]);
    for (const key of ['vetoed','dropped','removed','blockedByCap','blockedByTheme','top5']) {
      if (!(key in scan)) continue;
      if (!Array.isArray(scan[key])) return null;
      for (const row of scan[key]) {
        const sym = typeof row === 'string' ? row : row?.sym;
        if (!symbol(sym)) return null;
        if (key !== 'top5' || row.picked === true || row.tradable === false || row.blocked || row.vetoed) names.add(sym);
      }
    }
    return [...names].every(symbol) ? names : null;
  }
  function read(scan, rrMin) {
    const block = scan?.alternatives;
    if (!positive(rrMin) || !object(block) || !only(block,['schema','asOf','rulesVersion','complete','rows']) ||
        block.schema !== 1 || block.complete !== true || !Array.isArray(block.rows) ||
        typeof scan.asOf !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(scan.asOf) ||
        !Number.isFinite(Date.parse(scan.asOf)) || new Date(scan.asOf.slice(0,10)).toISOString().slice(0,10) !== scan.asOf.slice(0,10) ||
        block.asOf !== scan.asOf ||
        typeof scan.rulesVersion !== 'string' || !scan.rulesVersion.trim() || block.rulesVersion !== scan.rulesVersion) return null;
    const seen = excluded(scan), ranks = new Set(), rows = [];
    if (!seen) return null;
    for (const row of block.rows) {
      if (!object(row) || !only(row,['sym','rank','limit','stop','target','maxPx','orderType','trigger','priorClose','setup','passed'])) return null;
      const {sym,rank,limit,stop,target,maxPx,orderType,trigger,priorClose,setup,passed} = row;
      if (!symbol(sym) || seen.has(sym) || !Number.isSafeInteger(rank) || rank < 1 || ranks.has(rank) ||
          ![stop,limit,target,maxPx].every(positive) || !(stop < limit && limit < target && limit <= maxPx) ||
          (target-limit)/(limit-stop) < rrMin ||
          !['limit','stop_limit','stop-limit'].includes(orderType) ||
          (orderType !== 'limit' && !(positive(trigger) && trigger <= limit)) ||
          (trigger !== undefined && !positive(trigger)) ||
          (priorClose !== undefined && !positive(priorClose)) ||
          (setup !== undefined && !setups.includes(setup)) ||
          !Array.isArray(passed) || passed.length !== gates.length || !gates.every(g => passed.includes(g))) return null;
      seen.add(sym); ranks.add(rank);
      const display = {sym,rank,limit,stop,target,orderType};
      if (orderType !== 'limit') display.trigger = trigger;
      if (priorClose !== undefined) display.priorClose = priorClose;
      if (setup !== undefined) display.setup = setup;
      rows.push(display);
    }
    return rows.sort((a,b) => a.rank-b.rank);
  }
  return {gates,read};
});
