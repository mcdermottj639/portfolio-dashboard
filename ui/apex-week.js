// Display only. The validated weekly model supplies the selection. The separate
// public ledger can explain a missed week, but cannot create or withdraw a pick.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./apex.js'), require('./apex-paper.js'), require('./apex-live.js'));
  else root.ApexWeek = factory(root.Apex, root.ApexPaper, root.ApexLive);
})(typeof window === 'undefined' ? null : window, function (Apex, Paper, Live) {
  'use strict';
  const ny = new Intl.DateTimeFormat('en-CA', { timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
  const label = date => new Date(date + 'T12:00Z').toLocaleDateString('en-US', { timeZone:'UTC', month:'short', day:'numeric' });
  const add = (date, days) => new Date(Date.parse(date) + days*86400000).toISOString().slice(0,10);
  const parts = ms => Object.fromEntries(ny.formatToParts(ms).map(part => [part.type, part.value]));
  const eastern = ms => { const p = parts(ms); return [p.year, p.month, p.day].join('-'); };
  const day = (stamp, now) => {
    if (typeof stamp !== 'string') return null;
    const ms = Date.parse(stamp);
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(stamp) ||
        !Number.isFinite(ms) || ms > now || new Date(stamp.slice(0,10)).toISOString().slice(0,10) !== stamp.slice(0,10)) return null;
    return eastern(ms);
  };
  const records = a => Array.isArray(a) ? a : [];
  // Display rows only, kept apart from targets and top5 so nothing can read them as entries.
  const plain = (rows, targets) => records(rows).filter(r => r?.picked === true && Object.hasOwn(targets || {}, r.sym))
    .map(r => ({ sym:r.sym, entry:r.limit, stop:r.stop, tp1:r.tp1 }));
  // Reads an expired file as of its own publication, through the full validator.
  function withExpired(out, live) {
    if (out?.liveStatus !== 'stale') return out;
    const then = Live.build({}, live, Date.parse(live.asOf));
    return then.liveStatus === 'current' ? { ...out, expired:plain(then.top5, then.targets) } : out;
  }
  function describe(weekly, paper, now = Date.now()) {
    // Use the live weekly boundary, even before the first weekly response.
    const status = Apex.researchStatus(weekly?.rulesVersion === 'v2.9' ? weekly : { rulesVersion:'v2.9', liveStatus:'missing' }, now);
    const due = status.dueDate, date = label(due), next = label(add(due, 7)), today = eastern(now);
    const ledger = paper?.schema === 1 && paper.paper === true && paper.rulesVersion === 'v2.9-paper-1' && day(paper.asOf, now) ? paper : null;
    const thisWeek = row => {
      const d = day(row?.asOf, now);
      return d !== null && Live.week(d) === due && Date.parse(row.asOf) <= Date.parse(ledger.asOf);
    };
    const recorded = records(ledger?.cohorts).some(thisWeek);
    const missed = records(ledger?.skipped).filter(r => thisWeek(r) && r.date === day(r.asOf, now)).map(r => r.date).sort();
    // Another list day remains this week, so the next complete scan makes the list. Today counts until the close.
    let backup = false;
    for (let d = today; Live.week(d) === due; d = add(d, 1))
      backup ||= Live.listDay(d) && !missed.includes(d) && (d > today || +parts(now).hour < 16);
    const later = backup ? 'The next good scan this week makes the list.' : 'Next weekly scan ' + next + '.';
    const expired = status.state === 'stale' && day(status.asOf, now);
    const oldNote = expired ? 'The ' + label(expired) + ' list expired. ' : '';
    let state = status.state, title = 'No new entries', detail;
    // Current weekly data always wins, including a valid empty list or withdrawals.
    if (status.ready && day(status.asOf, now) && Array.isArray(weekly.top5)) {
      const names = weekly.top5.filter(r => r?.picked === true && Object.hasOwn(weekly.targets, r.sym)).map(r => r.sym);
      title = names.length ? 'Weekly picks · ' + names.join(', ') : 'No active picks this week';
      state = names.length ? 'current' : 'empty';
      detail = names.length ? 'Picked ' + label(day(status.asOf, now)) + '. See Actions for price and account checks. A pick alone doesn’t authorize an order.' :
        'The weekly list was published with no remaining entries. Next scan ' + next + '.';
    } else if (weekly === undefined || weekly === null) {
      state = 'loading'; title = 'Checking weekly picks'; detail = 'Entries require a current weekly list.';
    } else if (status.state === 'invalid' || status.state === 'future' || status.ready) {
      state = 'invalid'; detail = 'The weekly list could not be verified. Check publication before reviewing entries.';
    } else if (recorded) {
      state = 'pending'; detail = 'This week’s research is recorded. The weekly list still needs verification or publication.';
    } else if (missed.length) {
      state = 'skipped'; detail = 'The ' + missed.map(label).join(', ').replace(/, ([^,]+)$/, ' and $1') + (missed.length > 1 ? ' scans were' : ' scan was') + ' incomplete. ' + oldNote + later;
    } else {
      detail = oldNote + (backup ? 'The ' + date + ' week has no list yet. ' + later : 'The ' + date + ' weekly list is unavailable. ' + later);
    }
    // Last week's list stays readable until the next one lands. It is never an entry source.
    let old = null;
    if (expired && Live.week(add(due, -1)) === Live.week(day(status.asOf, now))) {
      const rows = weekly.liveStatus === 'stale' ? records(weekly.expired) :
        plain(weekly.top5, weekly.targets);
      let scan = today;
      const early = d => d > today || +parts(now).hour * 60 + +parts(now).minute < 472;
      while (!(Live.listDay(scan) && !missed.includes(scan) && early(scan))) scan = add(scan, 1);
      const waiting = Live.listDay(today) && !missed.includes(today) && !early(today) && backup && +parts(now).hour < 16;
      if (rows.length) old = { title:'Expired · ' + (waiting ? 'waiting for today’s new picks' : 'new picks after ' +
        (scan === today ? '' : label(scan) + ', ') + '7:52 AM ET'), picked:label(day(status.asOf, now)), rows };
    }
    let research = 'Daily rankings are research only. They can’t add midweek entries.';
    const freshness = ledger && Paper?.status(ledger, now).kind;
    if (freshness === 'failed' || freshness === 'partial') research = 'Daily research was incomplete. Prior ranks can’t add entries.';
    else if (freshness === 'stale') research = label(day(ledger.asOf, now)) + ' daily research is stale. Prior ranks can’t add entries.';
    else if (freshness === 'fresh' && ledger.batch?.asOf === ledger.asOf && ledger.lastSuccessAsOf === ledger.asOf &&
             ledger.universe?.complete === true && ledger.batch.indicative === true) {
      const names = records(ledger.batch.picks).map(p => p?.sym);
      if (names.length && names.length <= 4 && names.every(n => typeof n === 'string' && /^[A-Z][A-Z0-9.-]{0,11}$/.test(n)))
        research = label(day(ledger.asOf, now)) + ' research only · ' + names.join(', ') + '. Daily ranks can’t add entries.';
    }
    return { state, date, title, detail, research, old };
  }
  const usd = n => Number.isFinite(n) ? '$' + n.toFixed(2) : '—';
  function expiredBlock(doc, text, old) {
    const box = doc.createElement('div'), table = doc.createElement('table');
    box.className = 'apw-old';
    const row = (tag, cells) => { const tr = doc.createElement('tr'); tr.append(...cells.map(c => text(tag, c))); return tr; };
    table.append(row('th', ['Pick','Entry','Stop','Target']), ...old.rows.map(r => row('td', [r.sym, usd(r.entry), usd(r.stop), usd(r.tp1)])));
    box.append(text('b', old.title), table, text('i', old.picked + ' prices. Don’t buy from this list. Expiring isn’t a reason to sell.'));
    return box;
  }
  const cache = new WeakMap();
  function paint(w) {
    const slots = w.document.querySelectorAll('[data-apex-week]');
    if (!slots.length) return;
    let model;
    try { model = describe(w.__APEX_TGT, w.__APEX_PAPER); }
    catch (_) { model = {state:'unknown', date:'', title:'Weekly status unavailable', detail:'Verify the published weekly list in Actions.', research:'Daily rankings are research only.'}; }
    for (const slot of slots) {
      const compact = slot.dataset.apexWeek === 'compact';
      const lines = [model.title, model.detail];
      if (!compact) lines.push(model.research, 'Only the published weekly list feeds new entries. Holdings checks continue separately.');
      const key = JSON.stringify([model.state, model.date, lines, model.old]);
      if (cache.get(slot) === key) continue;
      cache.set(slot, key);
      slot.dataset.weekState = model.state;
      const text = (tag, value) => { const el = w.document.createElement(tag); el.textContent = value; return el; };
      slot.replaceChildren(text('small','Apex · Week of ' + (model.date || 'unknown')), ...lines.map((line,i) => text(i ? 'span' : 'strong',line)));
      if (model.old) slot.append(expiredBlock(w.document, text, model.old));
    }
  }
  return Object.freeze({ describe, paint, withExpired });
});
