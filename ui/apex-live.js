/* Shared by the publisher, dashboard and alert worker. The weekly file contains
   research only. The account, quotes, orders, fills and execution gates stay
   independent. Rebuild on refresh so a cached list cannot enter another week. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ApexLive = api;
})(globalThis, function () {
  'use strict';
  const SOURCE = 'v2.9-paper-1', VERSION = 'v2.9', CORE = 'IREN';
  const ownerStop = /jack|owner|\bhis\b|\bmy\b|open (robinhood )?(stop|order)/i;
  const record = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const str = x => typeof x === 'string' && x.trim().length > 0;
  const symbol = x => str(x) && /^[A-Z][A-Z0-9]{0,9}(?:[.-][A-Z0-9]{1,4})?$/.test(x);
  const count = x => Number.isSafeInteger(x) && x >= 0;
  const positive = x => Number.isFinite(x) && x > 0;
  const own = (x, k) => Object.prototype.hasOwnProperty.call(x, k);
  const only = (x, fields) => record(x) && Object.keys(x).every(k => fields.includes(k));
  function requireThat(ok, reason, status = 'invalid') {
    if (!ok) throw Object.assign(new Error(reason), { liveStatus: status });
  }

  const eastern = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  function day(ms) {
    const p = Object.fromEntries(eastern.formatToParts(ms).map(x => [x.type, x.value]));
    return p.year + '-' + p.month + '-' + p.day;
  }
  function validDay(s) {
    return typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
      Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
  }
  function stamp(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(s) ||
        !validDay(s.slice(0, 10))) return NaN;
    return Date.parse(s);
  }
  // One list a week. From December 23, 2026 (owner) an Apex week runs Wednesday
  // through Tuesday. Wednesday's scan makes the list. Thursday or Friday can
  // make it only while that week has none. Earlier lists keep their Monday weeks.
  // Every reader and publisher uses these two functions. Dates are Eastern.
  const WEDNESDAYS_FROM = '2026-12-23';
  function week(date) {
    requireThat(validDay(date), 'Invalid date.');
    const d = new Date(date), first = date < WEDNESDAYS_FROM ? 1 : 3;
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() - first + 7) % 7);
    return d.toISOString().slice(0, 10);
  }
  function listDay(date) {
    requireThat(validDay(date), 'Invalid date.');
    const dow = new Date(date).getUTCDay();
    return date < WEDNESDAYS_FROM ? dow === 1 : dow >= 3 && dow <= 5;
  }
  function listed(asOf) {
    const ms = stamp(asOf);
    requireThat(Number.isFinite(ms) && listDay(day(ms)), 'A dated weekly v2.9 selection is required.');
    return ms;
  }
  function current(asOf, now) {
    const ms = listed(asOf);
    requireThat(Number.isFinite(now), 'Invalid clock.');
    requireThat(ms <= now, 'The v2.9 selection is dated in the future.', 'future');
    requireThat(week(day(now)) === week(day(ms)),
      'Awaiting this week’s frozen v2.9 selection.', 'stale');
  }

  const nonTech = new Set(['energy','industrials','financial services','healthcare','consumer defensive',
    'consumer cyclical','basic materials','real estate','utilities','power','space','finance','industrial',
    'crypto','consumer','health','process-industries','commercial-services']);
  const capped = label => !str(label) || !nonTech.has(label.trim().toLowerCase());
  const rowKeys = ['sym','name','setup','sector','theme','composite','entry','limit','trigger','stop','tp1',
    'atr','stopBasis','orderType','earningsDate','firstRecommendedAt','why','picked'];
  function selection(m) {
    requireThat(only(m, ['schema','kind','rulesVersion','sourceVersion','asOf','universeCount','gatedCount',
      'targets','top5','checks','withdrawn']) && m.schema === 1 && m.kind === 'apex-live' &&
      m.rulesVersion === VERSION && m.sourceVersion === SOURCE, 'Missing or invalid v2.9 live selection.');
    requireThat(only(m.checks, []), 'Broker checks must stay in the private account snapshot.');
    listed(m.asOf);
    requireThat(count(m.universeCount) && m.universeCount > 0 && count(m.gatedCount) &&
      m.gatedCount <= m.universeCount && record(m.targets) && Array.isArray(m.top5) &&
      m.top5.length <= Math.min(4, m.gatedCount) && Object.keys(m.targets).length === m.top5.length,
      'Incomplete v2.9 counts or weights.');
    const names = new Set(), sectors = new Map();
    let reversals = 0, tech = 0, total = 0;
    for (const r of m.top5) {
      requireThat(only(r, rowKeys) && symbol(r.sym) && r.sym !== CORE && !names.has(r.sym) &&
        own(m.targets, r.sym) && r.firstRecommendedAt === m.asOf && r.picked === true &&
        ['A','B','C'].includes(r.setup) && str(r.sector) && str(r.theme) &&
        Number.isFinite(r.composite) && r.composite >= 0 && r.composite <= 10 &&
        (r.earningsDate === null || validDay(r.earningsDate)) && typeof r.name === 'string' && typeof r.why === 'string',
        'Invalid or duplicate weekly selection.');
      names.add(r.sym);
      requireThat(positive(r.atr) && str(r.stopBasis) && !ownerStop.test(r.stopBasis) &&
        positive(r.stop) && positive(r.limit) && positive(r.tp1) && r.entry === r.limit &&
        r.stop < r.limit && (r.tp1 - r.limit) / (r.limit - r.stop) >= 1.5 &&
        ((r.orderType === 'limit' && r.trigger === r.limit) ||
          (r.orderType === 'stop_limit' && r.setup === 'A' && r.trigger === null)),
        'Invalid research entry, stop, target or reward/risk.');
      const w = m.targets[r.sym], reversal = r.setup === 'C', sector = r.sector.trim().toLowerCase();
      sectors.set(sector, (sectors.get(sector) || 0) + 1);
      if (reversal) reversals++;
      requireThat(positive(w) && w <= (reversal ? 10 : 20) && w >= (reversal ? 4 : 8) &&
        sectors.get(sector) <= 2 && reversals <= 2, 'Invalid v2.9 weight or concentration.');
      total += w;
      if (capped(r.theme) || capped(r.sector)) tech += w;
    }
    requireThat(tech <= total * 0.4 + 1e-9, 'Weekly weights exceed the 40% tech batch cap.');
    requireThat(Array.isArray(m.withdrawn) && new Set(m.withdrawn).size === m.withdrawn.length &&
      m.withdrawn.every(s => names.has(s)), 'Invalid withdrawal list.');
  }

  // Run on the week's original complete publication only. In particular a
  // later scan can still say indicative=false while retaining an older cohort.
  function freeze(p) {
    requireThat(p?.schema === 1 && p.paper === true && p.rulesVersion === SOURCE &&
      p.status === 'ok' && p.lastSuccessAsOf === p.asOf && p.batch?.asOf === p.asOf &&
      p.batch.indicative === false, 'Require the original complete weekly v2.9 scan.');
    const start = week(day(listed(p.asOf))), u = p.universe, ranks = p.ranked?.qualified;
    requireThat(u?.complete === true && count(u.scanned) && u.scanned > 0 &&
      u.scanned === u.eligible && u.unique === u.scanned && count(u.duplicatesRemoved) &&
      Array.isArray(u.batches) && u.batches.length > 0 &&
      u.batches.every(b => count(b?.rows) && b.rows === b.total) &&
      u.batches.reduce((n, b) => n + b.rows, 0) === u.scanned + u.duplicatesRemoved &&
      Array.isArray(ranks) && ranks.length === p.funnel?.qualified &&
      ranks.length + p.funnel.rejected === u.scanned, 'Incomplete weekly scanner coverage.');
    const cohorts = (Array.isArray(p.cohorts) ? p.cohorts : [])
      .filter(c => Number.isFinite(stamp(c?.asOf)) && week(day(stamp(c.asOf))) === start);
    const c = cohorts[0], batch = p.batch.picks;
    requireThat(cohorts.length === 1 && c.asOf === p.asOf && c.rulesVersion === SOURCE &&
      c.universeCount === u.scanned && c.qualifiedCount === ranks.length &&
      Array.isArray(c.picks) && Array.isArray(batch) && c.picks.length === batch.length,
      'The week’s only frozen cohort does not match this scan.');
    const byName = new Map(ranks.map(r => [r?.sym, r]));
    requireThat(byName.size === ranks.length && ranks.every(r => symbol(r?.sym)) &&
      ranks.filter(r => r.status === 'buy').length === batch.length, 'Ambiguous weekly rankings.');
    const targets = {};
    const top5 = batch.map((b, i) => {
      const q = byName.get(b?.sym), pick = c.picks[i];
      const limit = q?.entryType === 'limit';
      requireThat(q?.status === 'buy' && Array.isArray(q.fails) && !q.fails.length &&
        q.tradable !== false && (limit || q.entryType === 'buy-stop-limit') &&
        pick?.sym === q.sym && pick.w === b.weightPct && pick.setup === q.setup &&
        pick.theme === q.theme && pick.stop === q.stop && pick.tp1 === q.tp1 &&
        pick.entryRule === (limit ? 'next session open' : 'trigger $' + q.entry),
        'Weekly ranks, weights or levels do not match the frozen picks.');
      targets[q.sym] = pick.w;
      // The breakout field in this scan is the padded limit. It cannot prove
      // the original trigger, even when the simulated position has filled.
      return { sym:q.sym, name:q.name || q.sym, setup:q.setup, sector:q.sector, theme:q.theme,
        composite:q.composite, entry:q.entry, limit:q.entry, trigger:limit ? q.entry : null,
        stop:q.stop, tp1:q.tp1, atr:q.atr, stopBasis:q.stopBasis, orderType:limit ? 'limit' : 'stop_limit',
        earningsDate:q.earningsDate ?? null, firstRecommendedAt:p.asOf, why:q.why || '', picked:true };
    });
    const m = { schema:1, kind:'apex-live', rulesVersion:VERSION, sourceVersion:SOURCE, asOf:p.asOf,
      universeCount:u.scanned, gatedCount:ranks.length, targets, top5, checks:{}, withdrawn:[] };
    selection(m);
    return m;
  }

  // Broker evidence is tied to this exact scan. A later account gate still has
  // to verify the whole book before a recommendation can be actionable.
  function proof(c, r, now) {
    const t = stamp(c?.tradableAt);
    return only(c, ['source','scan','tradable','tradableAt','trigger']) && c.source === 'Robinhood' &&
      c.scan === r.firstRecommendedAt && typeof c.tradable === 'boolean' && t >= stamp(c.scan) && t <= now &&
      // The scan pads the exact breakout trigger by 1%. Both reported prices
      // may be rounded to cents. Check supplied evidence, never derive it.
      (!own(c,'trigger') || (r.orderType === 'stop_limit' && positive(c.trigger) && c.trigger > r.stop &&
        c.trigger <= r.limit && Math.abs(c.trigger * 1.01 - r.limit) <= 0.010051));
  }
  function validate(m, now = Date.now()) {
    selection(m);
    current(m.asOf, now);
    return true;
  }
  function validateChecks(m, checks, now = Date.now()) {
    validate(m, now);
    requireThat(only(checks, Object.keys(m.targets)) &&
      m.top5.every(r => !own(checks, r.sym) || proof(checks[r.sym], r, now)),
      'Invalid or unverified private Robinhood check.');
    return true;
  }

  function heldPlans(legacy) {
    const rows = Array.isArray(legacy?.heldLevels) ? legacy.heldLevels : [];
    const plans = new Map();
    for (const r of rows) {
      if (!symbol(r?.sym) || r.sym === CORE) continue;
      if (plans.has(r.sym)) { plans.set(r.sym, null); continue; }
      const stop = positive(r.stop) && r.ownerStop !== true && !ownerStop.test(r.stopBasis || '') ? r.stop : null;
      const tp1 = positive(r.tp1) && (stop === null || r.tp1 > stop) ? r.tp1 : null;
      const plan = { sym:r.sym, stop, tp1, picked:false, watchOnly:true };
      for (const k of ['name','asOf','levelsSetAt','stopBasis','levelsNote','theme','review','status','why'])
        if (str(r[k])) plan[k] = r[k];
      if (positive(r.atr)) plan.atr = r.atr;
      if (r.carriedForward === true) plan.carriedForward = true;
      plans.set(r.sym, stop || tp1 ? plan : null);
    }
    return Array.from(plans.values()).filter(Boolean);
  }

  function build(legacy, m, now = Date.now(), privateChecks = {}) {
    if (legacy == null && m == null) return null;
    const themeMap = {};
    for (const [sym, label] of Object.entries(record(legacy?.themeMap) ? legacy.themeMap : {}))
      if (symbol(sym)) themeMap[sym] = capped(label) ? 'tech' : label;
    const out = { asOf:null, rulesVersion:VERSION, core:CORE, coreOwner:true, themeCap:true, themeMap,
      heldAsOf:Number.isFinite(stamp(legacy?.asOf)) ? legacy.asOf : null,
      heldLevels:heldPlans(legacy), targets:{}, top5:[], liveStatus:'missing',
      liveReason:'Waiting for this week’s frozen v2.9 selection.' };
    for (const plan of out.heldLevels) {
      if (plan.theme && themeMap[plan.sym] !== 'tech')
        themeMap[plan.sym] = capped(plan.theme) ? 'tech' : plan.theme;
    }
    if (m == null) return out;
    try {
      selection(m);
      out.asOf = m.asOf;
      current(m.asOf, now);
    } catch (e) {
      out.liveStatus = e.liveStatus || 'invalid';
      out.liveReason = e.liveStatus ? e.message : 'Invalid v2.9 selection.';
      return out;
    }
    out.liveStatus = 'current';
    out.universeCount = m.universeCount;
    out.gatedCount = m.gatedCount;
    // A withdrawal only removes that allocation. Never redistribute it or
    // permit a remaining tech pick to exceed the active batch concentration.
    let total = 0, tech = 0;
    for (const r of m.top5) {
      const s = r.sym;
      themeMap[s] = themeMap[s] === 'tech' || capped(r.theme) || capped(r.sector) ? 'tech' : r.theme;
      if (m.withdrawn.includes(s)) continue;
      out.targets[s] = m.targets[s];
      total += m.targets[s];
      if (themeMap[s] === 'tech') tech += m.targets[s];
    }
    for (const r of m.top5) {
      if (!own(out.targets,r.sym)) continue;
      const evidence = record(privateChecks) && own(privateChecks,r.sym) ? privateChecks[r.sym] : null;
      const check = proof(evidence,r,now) ? evidence : null;
      const tradable = check?.tradable ?? null;
      const trigger = r.trigger ?? check?.trigger ?? null;
      const watchReason = themeMap[r.sym] === 'tech' && tech > total * 0.4 + 1e-9 ?
        'Tech exceeds 40% of the remaining weekly selections.' :
        tradable === false ? 'Robinhood reports this name is unavailable.' :
        tradable !== true ? 'Awaiting verified Robinhood tradability for this selection.' :
        trigger == null ? 'Awaiting the original breakout trigger.' : '';
      out.top5.push({ ...r, trigger, maxPx:r.limit, rr:(r.tp1-r.limit)/(r.limit-r.stop), tradable,
        tradableAt:check?.tradableAt ?? null,
        watchOnly:!!watchReason, watchReason });
    }
    out.liveReason = out.top5.length ? 'Frozen weekly v2.9 selection. Live account checks still apply.' :
      'No active names in this week’s v2.9 selection.';
    return out;
  }
  return Object.freeze({ freeze, validate, validateChecks, build, week, listDay });
});
