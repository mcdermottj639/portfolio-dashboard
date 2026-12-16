/* lab17 living cards (lab only). Display only: reads numbers the app already loads (window.__DATA, window.__SNAP,
   window.__APEX_TGT, window.__APEX_PAPER). It changes no rule, threshold, order, ticket or prompt, and it never
   invents data: a missing value is a dash or a named state. New localStorage key: lab_lastseen (try/catch everywhere). */
(function () {
  'use strict';
  var ET = 'America/New_York', KEY = 'lab_lastseen', MIN_SAVE_MS = 30 * 60 * 1000, ZONE = 3;
  var st = { prev: null, inited: false, firstCtx: 0, wrapIdx: 0, preview: false, sig: {} };

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v) { if (v == null || v === '') return null; v = +v; return isFinite(v) ? v : null; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function fmtET(ms) { var t = typeof ms === 'number' ? ms : Date.parse(ms); if (!isFinite(t)) return null; return new Date(t).toLocaleString('en-US', { timeZone: ET, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET'; }
  function fmtStamp(ms) { var t = typeof ms === 'number' ? ms : Date.parse(ms); if (!isFinite(t)) return null; return new Date(t).toLocaleString('en-US', { timeZone: ET, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET'; }
  function fmtDay(ymd) { if (!/^\d{4}-\d{2}-\d{2}/.test(String(ymd || ''))) return null; return new Date(String(ymd).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }); }
  function wd(ms) { return new Date(ms).toLocaleDateString('en-US', { timeZone: ET, weekday: 'short' }); }
  function etDay(ms) { return new Date(ms == null ? Date.now() : ms).toLocaleDateString('en-CA', { timeZone: ET }); }
  function pct(v, d, sign) { v = num(v); if (v === null) return '—'; return (sign && v > 0 ? '+' : '') + v.toFixed(d == null ? 1 : d) + '%'; }
  function pts(v) { v = num(v); if (v === null) return '—'; return (v > 0 ? '+' : '') + v.toFixed(1) + ' pts'; }
  function tone(v) { v = num(v); return v === null || Math.abs(v) < 0.005 ? '' : v > 0 ? 'll-up' : 'll-dn'; }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (_) { return false; } }
  function ago(ms) { var m = Math.max(0, Math.round(ms / 60000)); if (m < 60) return m + ' min'; var h = Math.round(m / 60); if (h < 24) return h + (h === 1 ? ' hour' : ' hours'); var d = Math.round(h / 24); return d + (d === 1 ? ' day' : ' days'); }

  /* ---------- shared data access ---------- */
  function ctx() {
    var D = window.__DATA, S = window.__SNAP;
    if (!D || !S || !Array.isArray(S.enriched) || !window.Apex) return null;
    return { D: D, S: S, T: window.__APEX_TGT || null, A: window.Apex, R: window.__PF_APEX_REVIEW || null };
  }
  function holdings(c) { return c.S.enriched.filter(function (p) { return p && p.val > 0 && p.px > 0; }).map(function (p) { return { sym: p.symbol, px: +p.px }; }); }
  function snapAgeMin(c) { var t = Date.parse(c.D.generatedAt); return isFinite(t) ? (Date.now() - t) / 60000 : null; }
  function priceFresh(c) { var a = snapAgeMin(c); return a != null && a >= 0 && a <= (c.A.C && c.A.C.PRICE_FRESH_MIN != null ? c.A.C.PRICE_FRESH_MIN : 75); }
  function levelBook(T) {
    var ex = {};
    ((T && Array.isArray(T.heldLevels)) ? T.heldLevels : []).forEach(function (r) { if (r && r.sym) ex[r.sym] = { tp1: r.tp1, stop: r.stop, atr: r.atr, stopBasis: r.stopBasis || null, limit: r.limit || r.entry || null }; });
    return { exitLevels: ex };
  }
  /* Research levels only, through the app's own exitLevelsFor (an owner stop order never comes back as a stop). */
  function levelsOf(c, book, sym) {
    var L; try { L = c.A.exitLevelsFor(book, sym); } catch (_) { L = null; }
    if (!L) return null;
    var stop = num(L.stop), tp = num(L.tp1), entry = num(L.limit);
    if (!(stop > 0 && tp > stop)) return null;
    return { stop: stop, tp: tp, entry: entry > 0 ? entry : null };
  }
  function track(px, L) {
    var span = L.tp - L.stop, dS = (px - L.stop) / L.stop * 100, dT = (L.tp - px) / L.tp * 100;
    var zone = px <= L.stop * (1 + ZONE / 100) ? 'stop' : px >= L.tp * (1 - ZONE / 100) ? 'target' : null;
    return { pos: clamp((px - L.stop) / span, 0, 1), dS: dS, dT: dT, zone: zone, near: Math.min(Math.abs(dS), Math.abs(dT)),
      sBand: clamp(L.stop * ZONE / 100 / span, 0, 1), tBand: clamp(L.tp * ZONE / 100 / span, 0, 1),
      ePos: L.entry ? clamp((L.entry - L.stop) / span, 0, 1) : null, fromEntry: L.entry ? (px / L.entry - 1) * 100 : null };
  }
  function weekChange(bars) {
    var pts = [];
    (Array.isArray(bars) ? bars : []).forEach(function (b) {
      if (!b || b.interpolated === true || b.live === true) return;
      var d = String(b.begins_at || b.t || '').slice(0, 10), v = num(b.close_price != null ? b.close_price : b.c);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && v > 0) pts.push([d, v]);
    });
    pts.sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    if (pts.length < 6) return null;
    var last = pts[pts.length - 1], base = pts[pts.length - 6];
    if ((Date.parse(etDay() + 'T12:00:00Z') - Date.parse(last[0] + 'T12:00:00Z')) > 5 * 86400000) return null;
    return { pct: (last[1] / base[1] - 1) * 100, from: base[0], to: last[0] };
  }
  function rules(c) {
    var out = [], A = c.A, T = c.T, R = c.R;
    try { if (R && A.themeShare) { var th = A.themeShare(R.st, R.cfg); if (th && th.outside > 0) out.push({ key: 'tech', name: 'Tech share', v: th.share * 100, l: th.max * 100, unit: '%', route: 'plan' }); } } catch (_) {}
    try { var ai = T && T.clusterCap && T.clusterCap.ai; if (ai && num(ai.current) !== null && num(ai.cap) > 0) out.push({ key: 'ai', name: 'AI-compute share', v: +ai.current, l: +ai.cap, unit: '%', route: 'plan' }); } catch (_) {}
    try { if (R && R.st && num(R.st.lev) !== null && A.C && A.C.LEV_CAP > 0) out.push({ key: 'lev', name: 'Leverage', v: +R.st.lev, l: +A.C.LEV_CAP, unit: '×', route: 'plan' }); } catch (_) {}
    return out;
  }
  function fmtRule(r, v) { return r.unit === '%' ? v.toFixed(0) + '%' : v.toFixed(2) + '×'; }
  function waiting(c) {
    var n = null, rv = null, ag = null;
    try { if (c.R) { n = c.A.actionLines(c.R.st, c.R.out, c.R.cfg).length; rv = c.A.bookReviews(c.R.st, c.R.out, c.R.cfg).length; } } catch (_) {}
    try { var T = window.PFTodayModel; if (T && c.D.agentic) { var t = T.ticket(c.D.agentic.pending); ag = t && t.group === 'waiting' ? t.label : null; } } catch (_) {}
    return { apex: n, review: rv, agentic: ag, total: n === null ? null : n + (ag ? 1 : 0) };
  }
  function shown(app, pageId) { var pg = document.getElementById(pageId); return !!(app && pg && pg.offsetHeight > 0 && getComputedStyle(app).display !== 'none'); }
  function go(route, account) { try { window.PFExperience.navigate(route, { account: account || 'main' }); } catch (_) {} }
  function route() { try { return window.PFExperience.route; } catch (_) { return null; } }
  function account() { try { return window.PFExperience.account; } catch (_) { return null; } }

  /* ---------- 1 · stop-to-target tracks ---------- */
  function tracksHtml(c) {
    var T = c.T, hs = holdings(c), book = levelBook(T), fresh = priceFresh(c), rows = [], none = [];
    hs.forEach(function (h) { var L = levelsOf(c, book, h.sym); if (!L) none.push(h.sym); else rows.push({ sym: h.sym, px: h.px, L: L, t: track(h.px, L) }); });
    rows.sort(function (a, b) { return a.t.near - b.t.near; });
    var gen = fmtStamp(c.D.generatedAt);
    var subtitle = [gen && 'Snapshot ' + gen, !fresh && '≈ = older prices'].filter(Boolean).join(' · ');
    var h = '<div class="ll-head"><h2>Apex · research levels</h2></div>' +
      (subtitle ? '<p class="ll-sub">' + esc(subtitle) + '</p>' : '');
    if (!hs.length) return h + '<p class="ll-empty">No Apex holdings in this snapshot.</p>';
    if (!rows.length) h += '<p class="ll-empty">' + (T ? 'No holding has research stop and target levels.' : 'No research levels loaded, so there is nothing to draw.') + '</p>';
    else {
      h += '<div class="ll-legend" aria-hidden="true"><span></span><span><span>Stop</span><span>Target</span></span><span>Share price</span></div>';
      h += rows.map(function (r) {
        var t = r.t, z = t.zone, label = r.sym + ', ' + (t.fromEntry === null ? 'no research entry' : pct(t.fromEntry, 0, true) + ' from entry') + (z === 'stop' ? ', within ' + ZONE + '% of the research stop' : z === 'target' ? ', within ' + ZONE + '% of the research target' : '');
        var pe = (fresh ? '' : '≈') + usd(r.px);
        label += ', share price ' + pe;
        return '<div class="ll-trk" data-priv="on" role="group" aria-label="' + esc(label) + '" data-zone="' + (z || '') + '" data-est="' + (fresh ? 0 : 1) + '" data-sym="' + esc(r.sym) + '"><b>' + esc(r.sym) + '</b>' +
          '<div class="ll-bar" aria-hidden="true"><span class="ll-z ll-zs" style="width:' + (t.sBand * 100).toFixed(1) + '%"></span><span class="ll-z ll-zt" style="width:' + (t.tBand * 100).toFixed(1) + '%"></span>' +
          (t.ePos === null ? '' : '<s style="left:' + (t.ePos * 100).toFixed(1) + '%"></s>') + '<u style="left:' + clamp(t.pos * 100, 2, 98).toFixed(1) + '%"></u></div>' +
          '<span class="ll-pe ll-num">' + esc(pe) + '</span></div>';
      }).join('');
    }
    if (rows.length) h += ordersHtml(c, rows);
    var owned = none.filter(function (sym) { return window.sdOwnerHold && window.sdOwnerHold(sym); });
    var missing = none.filter(function (sym) { return owned.indexOf(sym) < 0; });
    if (missing.length) h += '<p class="ll-sub">Research range unavailable · ' + esc(missing.join(', ')) + '</p>';
    if (owned.length) h += '<p class="ll-sub">Managed by you · ' + esc(owned.join(', ')) + '</p>';
    h += '<details class="ll-note"><summary>Levels, dates and chart guide</summary>';
    if (rows.length) h += rows.map(function (r) {
        var held = T.heldLevels.find(function (x) { return x && x.sym === r.sym; });
        var ep = held && held.entryPlan, orig = '';
        /* Dec 9 2026: the original v2.9 buy plan stays visible after a weekly held plan replaces it. */
        if (ep && (ep.stop !== held.stop || ep.tp1 !== held.tp1)) orig = ' · original plan ' + (ep.limit ? 'entry ' + usd(ep.limit) + ', ' : '') + 'stop ' + usd(ep.stop) + ', target ' + usd(ep.tp1) + ' (' + (fmtStamp(ep.scan) || 'date unavailable') + ')';
        else if (ep && !held.asOf) orig = ' · from the v2.9 selection you bought on';
        var entryText = r.L.entry ? ' · research entry ' + usd(r.L.entry) + ' (' + pct(r.t.fromEntry, 1, true) + ' vs entry)' : ' · no research entry';
        return '<p>' + esc(r.sym) + ' · stop ' + usd(r.L.stop) + ' · target ' + usd(r.L.tp) + esc(entryText) + ' · ' + esc(window.PFExperienceModel.heldStamp(held,T.heldAsOf)) + esc(orig) + '</p>';
      }).join('');
    h += '<p>Left end is the research stop, right end the research target for existing positions. Each row uses only that holding’s exit plan. A line marks the recorded entry limit when available. The dot is the snapshot price' + (fresh ? '' : ' (≈: the snapshot is older than the app\'s price-freshness window)') + '.</p><p>Red zone: price within ' + ZONE + '% of the stop (or below it). Green zone: within ' + ZONE + '% of the target (or above it). Distance = |price − level| ÷ level. The right figure is the snapshot share price. Research entry is the planned limit. Average purchase cost appears in All Positions. Sorted by the closer end. Your own order prices are never used.</p></details>';
    return h;
  }

  function usd(v) { return '$' + (+v).toFixed(2); }
  /* Dec 9 2026 (Jack: flag differences between research levels and actual protective orders).
     DISPLAY ONLY. Reads the producer's read-only open-order summary (main.openOrders, never carried forward).
     Never an input to rules, scoring, R/R or Confirm (v211), and nothing here can change a Robinhood order. */
  function ordersHtml(c, rows) {
    var M = c.D && c.D.main, O = M && M.openOrders && M.openOrders.bySym ? M.openOrders.bySym : null;
    var head = '<details class="ll-note" data-ll-fold="orders"><summary>Your orders vs research</summary>';
    if (!O) return head + '<p>Open orders were not read in this snapshot, so nothing is compared.</p></details>';
    var near = function (a, b) { return Math.abs(a - b) / b <= 0.01; }, diff = 0;
    var lines = rows.map(function (r) {
      var o = O[r.sym] || {}, s = num(o.stop), l = num(o.limit), parts = [];
      if (s > 0) { if (near(s, r.L.stop)) parts.push('stop order ' + usd(s) + ' matches'); else { diff++; parts.push('stop order ' + usd(s) + ' vs research ' + usd(r.L.stop)); } }
      else { diff++; parts.push('no stop recorded here (research ' + usd(r.L.stop) + ')'); }
      if (l > 0) { if (near(l, r.L.tp)) parts.push('sell limit ' + usd(l) + ' matches'); else { diff++; parts.push('sell limit ' + usd(l) + ' vs target ' + usd(r.L.tp)); } }
      return '<p data-ll-order="' + esc(r.sym) + '">' + esc(r.sym) + ' · ' + esc(parts.join(' · ')) + '</p>';
    }).join('');
    return '<details class="ll-note" data-ll-fold="orders"><summary>Your orders vs research' + (diff ? ' · ' + diff + (diff === 1 ? ' order discrepancy' : ' order discrepancies') : ' · all match') + '</summary>' + lines +
      '<p>Orders as of ' + esc(fmtStamp(M.openOrders.asOf) || 'this snapshot') + '. Each missing or differing stop or sell limit counts separately. Within 1% counts as a match. Check the broker for current orders. Information only: the app never places, changes or cancels an order.</p></details>';
  }

  /* ---------- 2 · since you last looked ---------- */
  function summarize(c) {
    var T = c.T, book = levelBook(T), px = {}, w = waiting(c), rl = {};
    holdings(c).forEach(function (h) { var L = levelsOf(c, book, h.sym); var o = { p: Math.round(h.px * 100) / 100, z: null }; if (L) { var t = track(h.px, L); o.z = t.zone; o.ds = Math.round(t.dS * 10) / 10; o.dt = Math.round(t.dT * 10) / 10; } px[h.sym] = o; });
    rules(c).forEach(function (r) { rl[r.key] = { v: Math.round(r.v * 100) / 100, l: r.l }; });
    var picks = null;
    if (T && T.targets && typeof T.targets === 'object') picks = Object.keys(T.targets).filter(function (k) { return k !== T.core; }).sort();
    return { v: 1, visit: Date.now(), snap: c.D.generatedAt || null, research: T && T.asOf || null, px: px, picks: picks, tickets: w.total, rules: rl };
  }
  function parseSaved() {
    var raw = lsGet(KEY); if (!raw) return null;
    try { var o = JSON.parse(raw); return o && o.v === 1 && isFinite(o.visit) && o.px && typeof o.px === 'object' ? o : null; } catch (_) { return null; }
  }
  function init(c) {
    if (st.inited) return;
    if (!st.firstCtx) st.firstCtx = Date.now();
    var waited = Date.now() - st.firstCtx > 8000;
    if (!((c.T || waited) && (c.R || waited))) return;
    st.inited = true;
    var prev = parseSaved(), cur = summarize(c);
    st.prev = prev;
    if (!prev || cur.visit - prev.visit >= MIN_SAVE_MS) lsSet(KEY, JSON.stringify(cur));
  }
  function changes(c, p) {
    var cur = summarize(c), rows = [], ctxE = rules(c);
    Object.keys(cur.px).forEach(function (sym) {
      var a = cur.px[sym], b = p.px[sym]; if (!b || !a.z || a.z === b.z) return;
      var d = a.z === 'target' ? Math.abs(a.dt) : Math.abs(a.ds), was = b.z ? null : (a.z === 'target' ? b.dt : b.ds);
      var pastLevel = a.z === 'target' ? a.dt <= 0 : a.ds <= 0;
      rows.push({ pri: 1, order: d, cls: a.z === 'stop' ? 'r' : 'a', title: sym + (pastLevel ? (a.z === 'target' ? ' is above its research target' : ' is below its research stop') : ' is ' + d.toFixed(0) + '% from its ' + (a.z === 'target' ? 'target' : 'research stop')),
        sub: was == null ? 'Was in the other zone ' + wd(p.visit) : 'Was ' + Math.abs(was).toFixed(0) + '% away ' + wd(p.visit), act: 'Review', route: 'holdings' });
    });
    if (cur.picks && p.picks) {
      cur.picks.filter(function (s) { return p.picks.indexOf(s) < 0; }).forEach(function (s) { rows.push({ pri: 2, order: 0, cls: '', title: 'New pick: ' + s, sub: 'On the research list' + (cur.research ? ' since ' + fmtDay(cur.research) : ''), act: 'Why', route: 'acctresearch' }); });
      p.picks.filter(function (s) { return cur.picks.indexOf(s) < 0; }).forEach(function (s) { rows.push({ pri: 2, order: 1, cls: 'a', title: 'Left the pick list: ' + s, sub: 'Not in the latest research file', act: 'Why', route: 'acctresearch' }); });
    }
    ctxE.forEach(function (r) {
      var b = p.rules && p.rules[r.key]; if (!b || !(b.l > 0)) return;
      var now = r.v / r.l, was = b.v / b.l; if (now - was < 0.03) return;
      rows.push({ pri: 3, order: -now, cls: now >= 1 ? 'r' : 'a', title: r.name + ' ' + fmtRule(r, r.v) + ' of its ' + fmtRule(r, r.l) + ' limit', sub: 'Was ' + fmtRule(r, b.v) + ' ' + wd(p.visit), act: 'Rule', route: 'plan' });
    });
    if (cur.tickets !== null && typeof p.tickets === 'number' && cur.tickets !== p.tickets) {
      var dn = p.tickets - cur.tickets;
      rows.push({ pri: 4, order: 0, cls: '', title: Math.abs(dn) + (dn > 0 ? ' fewer ' : ' more ') + (Math.abs(dn) === 1 ? 'order' : 'orders') + ' waiting', sub: 'Was ' + p.tickets + ', now ' + cur.tickets, act: 'Orders', route: 'plan' });
    }
    rows.sort(function (a, b) { return a.pri - b.pri || a.order - b.order; });
    return rows;
  }
  function sinceHtml(c) {
    var p = st.prev; if (!p) return '';
    var rows = changes(c, p), head = '<div class="ll-head"><h2>Since ' + esc(fmtET(p.visit)) + ' · ' + esc(ago(Date.now() - p.visit)) + '</h2></div>';
    if (!rows.length) return '<section class="ll ll-since" data-ll="since" data-priv="market" aria-label="Since you last looked"><p class="ll-line">Nothing moved since ' + esc(fmtET(p.visit)) + (p.snap && p.snap === c.D.generatedAt ? ' (no newer snapshot yet)' : '') + '.</p></section>';
    return '<section class="ll ll-since" data-ll="since" data-priv="market" aria-label="Since you last looked">' + head + rows.slice(0, 4).map(function (r) {
      return '<button type="button" class="ll-ev" data-ll-go="' + r.route + '"><i class="' + r.cls + '"></i><span class="t"><b>' + esc(r.title) + '</b><small>' + esc(r.sub) + '</small></span><em>' + esc(r.act) + ' ›</em></button>';
    }).join('') + '<details class="ll-note"><summary>How this is worked out</summary><p>Compared with a small summary saved on this phone at your last visit (time, snapshot time, each holding\'s price and distance to its research stop and target, the pick names, the count of orders waiting and the rule readings). No balances or account numbers are saved. The saved copy is replaced only when it is 30 minutes old or more.</p></details></section>';
  }

  /* ---------- 3 · picked vs turned away ---------- */
  var GATE_LABELS = ['Scanned', 'Scored', 'R/R', 'Limit', 'Stop', 'Weight'];
  function gateSegs(c, r) {
    var T = c.T, rrMin = c.A.C && c.A.C.RR_MIN != null ? c.A.C.RR_MIN : null;
    var w = T.targets && num(T.targets[r.sym]);
    var rr = c.A.displayEntryRR(r), comp = num(r.composite);
    return [
      { s: num(T.universeCount) > 0 ? 'p' : 'u', t: num(T.universeCount) > 0 ? 'In the ' + T.universeCount + '-name scan' : 'Scan size not in the file' },
      { s: comp !== null ? 'p' : 'u', t: comp !== null ? 'Score ' + comp.toFixed(1) : 'No score in the file' },
      { s: rr === null || rrMin === null ? 'u' : rr >= rrMin ? 'p' : 'f', t: rr === null ? 'No R/R in the file' : 'R/R ' + c.A.formatRR(rr) + ' at entry' },
      { s: num(r.limit) > 0 ? 'p' : 'u', t: 'Research limit' },
      { s: num(r.stop) > 0 ? 'p' : 'u', t: 'Research stop' },
      { s: w > 0 ? 'p' : 'u', t: w > 0 ? 'Research weight ' + w + '%' : 'No weight in the file' }
    ];
  }
  function counted(n, noun) {
    return (n == null ? '—' : n) + ' ' + noun + (n === 1 ? '' : 's');
  }
  function fiveDayMark(row) {
    return row.marks.find(function (m) { return m.horizon === 5 && m.alpha !== null; });
  }
  function ledgerHtml() {
    var P = window.__APEX_PAPER, AP = window.ApexPaper;
    function study(body, sample) {
      var tag = sample ? '<small class="ll-sample">' + esc(sample) + '</small>' : '';
      return '<details class="ll-note ll-study"><summary>Rejected stocks vs SPY' + tag +
        '<span class="ll-pill">Paper</span></summary>' + body + '</details>';
    }
    if (P === undefined) { try { window.__apexPaperLoad && window.__apexPaperLoad(); } catch (_) {} return study('<p class="ll-empty">Loading the paper ledger…</p>'); }
    if (!P || !AP || typeof AP.research !== 'function') return study('<p class="ll-empty">No paper ledger file loaded, so there is nothing to compare.</p>');
    var r; try { r = AP.research(P, Date.now()); } catch (_) { r = null; }
    if (!r || (!r.ledgerPresent && !r.present)) return study('<p class="ll-empty">The paper file has no rejected-names ledger yet.</p>');
    var rej = r.ledger.filter(function (x) { return x.gate.group !== 'live-pick'; });
    var gradedDays = new Set(rej.filter(fiveDayMark).map(function (x) { return x.cohortDay; }).filter(Boolean));
    // Only count a v2.9 mark for an entered member of its own Monday cohort.
    var marks = Array.isArray(P.marks) ? P.marks : [];
    (Array.isArray(P.cohorts) ? P.cohorts : []).forEach(function (co) {
      if (!co || !fmtDay(co.asOf) || !Array.isArray(co.picks)) return;
      var entered = new Set(co.picks.filter(function (p) { return p && p.status === 'entered'; }).map(function (p) { return p.sym; }));
      if (marks.some(function (m) { return m && m.asOf === co.asOf && entered.has(m.sym) && m.horizon === 5 && num(m.alpha) !== null; })) {
        gradedDays.add(co.asOf.slice(0, 10));
      }
    });
    var weeks = gradedDays.size;
    var bars = [['paper', 'v2.9 picks'], ['rejectedLive', 'Legacy-rule rejects'], ['rejectedPaper', 'Paper-test rejects']].map(function (pair) {
      var arm = r.arms.find(function (a) { return a.key === pair[0]; });
      var hz = arm.horizons.find(function (x) { return x.h === 5; });
      // The writer omits an ungraded horizon. A missing arm has unknown coverage.
      var n = hz.n == null && arm.entered != null ? 0 : hz.n;
      return { label: pair[1], n: n, value: n > 0 ? hz.avgAlpha : null };
    });
    var scale = Math.max.apply(null, bars.map(function (b) { return Math.abs(b.value || 0); }));
    var firstDay = null;
    try { (Array.isArray(P.cohorts) ? P.cohorts : []).concat(P.shadow && Array.isArray(P.shadow.cohorts) ? P.shadow.cohorts : []).forEach(function (co) { (co && Array.isArray(co.picks) ? co.picks : []).forEach(function (pk) { if (pk && pk.status === 'entered' && /^\d{4}-\d{2}-\d{2}$/.test(String(pk.entryDate)) && (!firstDay || pk.entryDate < firstDay)) firstDay = pk.entryDate; }); }); } catch (_) {}
    var h5 = null; try { h5 = firstDay && window.PFTodayModel ? window.PFTodayModel.addTradingDays(firstDay, 5) : null; } catch (_) {} if (!h5 && r.firstMarks) h5 = r.firstMarks.h5;
    var msg;
    if (weeks || bars.some(function (b) { return b.n > 0; })) msg = 'Average points vs SPY at 5 trading days';
    else if (h5) msg = Date.parse(h5 + 'T23:00:00-05:00') < Date.now() ? 'No marks recorded yet. First results were due about ' + fmtDay(h5) + '.' : 'Too early: first results after 5 trading days (about ' + fmtDay(h5) + ').';
    else msg = 'Too early: no Monday cohort is recorded yet.';
    var h = '<p class="ll-sub">' + esc(msg) + '</p>' + bars.map(function (b) {
      var width = scale ? Math.abs(b.value) / scale * 50 : 0;
      var value = b.value !== null ? pts(b.value) : b.n === 0 ? 'Awaiting marks' : '—';
      return '<div class="ll-arm"><span>' + b.label + '</span><small>' + counted(b.n, 'name') + '</small><b class="ll-num ' +
        tone(b.value) + '">' + value + '</b><div class="ll-axis" aria-hidden="true"><i class="' +
        (b.value < 0 ? 'negative' : 'positive') + '" style="width:' + width + '%"></i></div></div>';
    }).join('');
    var groups = {}, order = [];
    rej.forEach(function (x) { if (!groups[x.gate.key]) { groups[x.gate.key] = { g: x.gate, rows: [] }; order.push(x.gate.key); } groups[x.gate.key].rows.push(x); });
    if (!order.length) h += '<p class="ll-empty">No rejected names are logged yet.</p>';
    h += order.map(function (k, i) {
      var g = groups[k], stats = P.shadow.metrics && P.shadow.metrics[k] && P.shadow.metrics[k][5];
      var right = stats && stats.n > 0 ? pts(stats.avgAlphaNet) + ' net' : '—';
      var graded = [], waiting = [];
      g.rows.slice().sort(function (a, b) { return (num(b.composite) || 0) - (num(a.composite) || 0); }).forEach(function (x) {
        var m = fiveDayMark(x);
        var name = '<span><b>' + esc(x.sym) + '</b> <small>' + esc(fmtDay(x.cohortDay) || 'Date unknown') + '</small></span>';
        if (m) {
          graded.push('<div class="ll-nm">' + name + '<span class="ll-num">' + esc(pct(m.ret, 1, true) + ' · ' + pts(m.alpha) + ' vs SPY · 5d') + '</span></div>');
        } else {
          waiting.push('<div class="ll-nm">' + name + '</div>');
        }
      });
      var pending = waiting.length ? '<details class="ll-waiting"><summary>' + waiting.length + ' still waiting</summary>' + waiting.join('') + '</details>' : '';
      return '<details class="ll-grp"' + (i === 0 ? ' open' : '') + '><summary><span>' + esc(g.g.short) + '</span><span class="ll-muted">' + counted(g.rows.length, 'name') + '</span><span class="r">' + esc(right) + '</span></summary><p class="ll-sub">' + esc(g.g.label) + '</p>' + graded.join('') + pending + '</details>';
    }).join('');
    h += '<details class="ll-note"><summary>How this is measured</summary><p>These are simulated results from the next session’s open. Each bar shows its group’s published average points above or below SPY after five trading days, before costs. The tag counts Mondays with a grade in any displayed group and graded v2.9 picks. Legacy-rule rejects are historical. Rule summaries marked net include the file’s slippage adjustment.</p></details>';
    return study(h, counted(weeks, 'week') + ' · ' + counted(bars[0].n, 'pick'));
  }
  function researchHtml(c, entries) {
    var T = c.T, h = '<div class="ll-head"><h2>Apex v2.9 selections</h2></div>';
    function study() { return ledgerHtml() + '<button class="ll-link" type="button" data-ll-go="apexpaper">Compare returns in Apex Simulation →</button>'; }
    if (window.ApexWeek && !c.A.researchStatus(T).ready)
      return '<div class="ll-head"><h2>Research history</h2></div>' + study();
    if (!T) return h + '<p class="ll-empty">No research file loaded, so the current picks are unknown.</p>' + study();
    var picks = (Array.isArray(T.top5) ? T.top5 : []).filter(function (r) { return r && r.picked === true; });
    h += '<p class="ll-sub">Research ' + esc(fmtStamp(T.asOf) || 'date not in the file') + ' · ' + (num(T.gatedCount) !== null && num(T.universeCount) !== null ? T.gatedCount + ' of ' + T.universeCount + ' passed the gates' : 'gate counts not in the file') + '</p>';
    if (!picks.length) h += '<p class="ll-empty">' + esc(T.liveReason || 'No active selections.') + '</p>';
    else {
      /* v313 (Jack, Dec 9 2026: "Lot of space for a small amount of info"): one compact row per pick — ticker, six small gate marks, score · R/R · weight,
         status chip; the reason is one muted line. Rows sit two-up on wide screens. The column header moved into How to read (same six gates, same order). */
      h += '<p class="ll-sub">Research weights · entry eligibility and order size live on Apex Actions.</p><div class="ll-picks">';
      h += picks.map(function (r) {
        var segs = gateSegs(c, r), rr = c.A.displayEntryRR(r), w = T.targets && num(T.targets[r.sym]);
        var status = entries.find(function (x) { return x.sym === r.sym; });
        var st = status && status.entryStatus, tn = st === 'ready' || st === 'placed' ? 'ok' : st === 'pending' ? 'warn' : st === 'review' ? 'bad' : 'muted';
        var chip = status ? '<span class="ll-chip" data-tone="' + tn + '" data-priv="on">' + esc(status.entryLabel) + '</span>' : '';
        var detail = status && status.watchReason ? '<p class="ll-why" data-priv="on" title="' + esc(status.watchReason) + '">' + esc(status.watchReason) + '</p>' : '';
        var line = [num(r.composite) !== null ? r.composite.toFixed(1) + ' score' : null, rr !== null ? 'R/R ' + c.A.formatRR(rr) : null, w !== null ? w + '% wt' : null].filter(Boolean).join(' · ');
        return '<div class="ll-pick" data-sym="' + esc(r.sym) + '"><div class="ll-pick-top"><b>' + esc(r.sym) + '</b><small>' + esc(line || '—') + '</small>' + chip + '</div><div class="ll-gates" role="img" aria-label="' + esc(r.sym + ': ' + segs.map(function (s, i) { return GATE_LABELS[i] + ' ' + (s.s === 'p' ? 'passed' : s.s === 'f' ? 'failed' : 'not in the file'); }).join(', ')) + '">' +
          segs.map(function (s) { return '<i class="' + (s.s === 'p' ? '' : s.s) + '" title="' + esc(s.t) + '"></i>'; }).join('') + '</div>' + detail + '</div>';
      }).join('') + '</div>';
      h += '<details class="ll-note"><summary>How to read these picks</summary><p>The six marks, left to right: ' + esc(GATE_LABELS.join(' · ')) + '.</p><p>Dark marks show recorded v2.9 research fields. Red marks a reward/risk ratio below the minimum. Stripes indicate missing data.</p></details>';
    }
    return h + study();
  }

  /* ---------- 4 · weekend wrap ---------- */
  function mondayOf(ymd) { var d = new Date(ymd + 'T12:00:00Z'), k = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - k); return d.toISOString().slice(0, 10); }
  function nextMonday(ymd) { var d = new Date(ymd + 'T12:00:00Z'); do { d.setUTCDate(d.getUTCDate() + 1); } while (d.getUTCDay() !== 1); return d.toISOString().slice(0, 10); }
  function isWeekend() { var w = new Date().toLocaleDateString('en-US', { timeZone: ET, weekday: 'short' }); return w === 'Sat' || w === 'Sun'; }
  function tile(label, val, sub, cls) { return '<div class="ll-tile"><small>' + esc(label) + '</small><b class="ll-num ' + (cls || '') + '">' + esc(val) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>'; }
  function wrapCards(c) {
    var cards = [], D = c.D, P = window.__APEX_PAPER;
    if (P === undefined) { try { window.__apexPaperLoad && window.__apexPaperLoad(); } catch (_) {} }
    /* A (models vs SPY) removed Nov 29 2026 (Jack): it repeated the Scoreboard card further down Today. */
    /* B · best and worst Apex holding over five daily closes */
    try {
      var wk = [], bars = D.hist && D.hist.day || {};
      holdings(c).forEach(function (h) { var w = weekChange(bars[h.sym]); if (w) wk.push({ sym: h.sym, w: w }); });
      if (wk.length >= 2) {
        wk.sort(function (a, b) { return b.w.pct - a.w.pct; });
        var best = wk[0], worst = wk[wk.length - 1], sp = weekChange(bars.SPY);
        cards.push({ title: best.sym + ' led the week.', text: 'Five daily closes, ' + (fmtDay(best.w.from) || '') + ' to ' + (fmtDay(best.w.to) || '') + '.',
          tiles: tile('Best', best.sym, pct(best.w.pct, 1, true), tone(best.w.pct)) + tile('Worst', worst.sym, pct(worst.w.pct, 1, true), tone(worst.w.pct)) + (sp ? tile('SPY', pct(sp.pct, 1, true), 'same span', tone(sp.pct)) : ''), next: 'Change = last close ÷ close five bars earlier − 1.' });
      }
    } catch (_) {}
    /* C · rule reading closest to its limit */
    try {
      var rl = rules(c).map(function (r) { r.ratio = r.v / r.l; return r; }).sort(function (a, b) { return b.ratio - a.ratio; });
      if (rl.length) { var r0 = rl[0], room = r0.l - r0.v;
        cards.push({ title: r0.name + ' is closest to its limit.', text: 'It reads ' + fmtRule(r0, r0.v) + ' against a ' + fmtRule(r0, r0.l) + ' limit.',
          tiles: tile('Reading', fmtRule(r0, r0.v), r0.name) + tile('Limit', fmtRule(r0, r0.l), 'from the app') + tile(room >= 0 ? 'Room' : 'Over by', r0.unit === '%' ? Math.abs(room).toFixed(0) + ' pts' : Math.abs(room).toFixed(2) + '×', ''), next: rl.length > 1 ? rl.length - 1 + ' other rule reading' + (rl.length > 2 ? 's are' : ' is') + ' further away.' : '' }); }
    } catch (_) {}
    /* D · what waits on Jack */
    try {
      var w = waiting(c);
      if (w.total !== null) cards.push({ title: w.total ? w.total + (w.total === 1 ? ' order waits' : ' orders wait') + ' on you.' : 'Nothing waits on you.', text: 'Rows still on the ticket, from the same lists as Waiting on you.',
        tiles: tile('Apex orders', String(w.apex), 'on the ticket') + tile('Review-only', String(w.review), 'no orders') + tile('Agentic', w.agentic ? 'Open' : 'None', w.agentic || 'no ticket waiting'), next: 'Orders are placed only from the ticket and Confirm.' });
    } catch (_) {}
    /* E · what Monday's research run will refresh, by the dates the files state */
    try {
      var Tg = c.T, mon = nextMonday(etDay()), tl = [], earn = [];
      if (Tg && Tg.asOf) tl.push(tile('Apex v2.9 selections', fmtDay(Tg.asOf) || '—', fmtStamp(Tg.asOf)));
      if (P && P.asOf) tl.push(tile('Apex Simulation', fmtDay(P.asOf) || '—', (P.nextRun ? 'next run stated ' + fmtDay(P.nextRun) : 'no next run stated')));
      var ea = c.S.earn || {}; holdings(c).forEach(function (h) { var e = ea[h.sym]; if (e && num(e.daysAway) !== null && e.daysAway >= 0 && e.daysAway <= 10) earn.push(h.sym + ' ' + e.daysAway + 'd'); });
      if (tl.length) cards.push({ title: 'Monday refreshes the research.', text: 'The weekly Apex scan runs ' + (fmtDay(mon) || 'Monday') + '. Last files, by their own dates.', tiles: tl.join('') + (earn.length ? tile('Earnings ahead', earn.slice(0, 3).join(' · '), 'held names, 10 days') : ''), next: 'Paper file marked PAPER; it feeds no live rule.' });
    } catch (_) {}
    return cards;
  }
  function wrapHtml(c) {
    var cards = wrapCards(c);
    if (cards.length < 2) return '';
    var i = clamp(st.wrapIdx, 0, cards.length - 1), k = cards[i], mon = mondayOf(etDay());
    return '<section class="ll ll-wrap" data-ll="wrap" data-priv="market" aria-label="Weekend wrap"><div class="ll-head"><h2>' + (isWeekend() ? '' : 'Preview · ') + 'Week of ' + esc(fmtDay(mon) || '') + ' · card ' + (i + 1) + ' of ' + cards.length + '</h2>' + (isWeekend() ? '' : '<button type="button" class="ll-link" style="margin:0;min-width:0" data-ll-act="close">Close</button>') + '</div>' +
      '<div class="ll-pips" aria-hidden="true">' + cards.map(function (_, j) { return '<i class="' + (j <= i ? 'on' : '') + '"></i>'; }).join('') + '</div>' +
      '<h3>' + esc(k.title) + '</h3><p>' + esc(k.text) + '</p><div class="ll-tiles' + ((k.tiles.match(/class="ll-tile"/g) || []).length === 3 ? ' ll-t3' : '') + '">' + k.tiles + '</div>' + (k.next ? '<p style="font-size:12.5px;margin:6px 0 0">' + esc(k.next) + '</p>' : '') +
      '<div class="ll-nav"><button type="button" data-ll-act="back"' + (i === 0 ? ' disabled' : '') + '>Back</button><small>' + (i + 1) + ' / ' + cards.length + '</small><button type="button" data-ll-act="next"' + (i === cards.length - 1 ? ' disabled' : '') + '>Next</button></div></section>';
  }

  /* ---------- placement ---------- */
  function sigOf(c, extra) { return JSON.stringify([c.D.generatedAt, c.T && c.T.asOf, c.T && c.T.heldAsOf, c.T && c.T.targets, c.T && Array.isArray(c.T.heldLevels) ? c.T.heldLevels.map(function (r) { return r && [r.sym, r.stop, r.tp1, r.limit, r.entryPlan ? 1 : 0].join(':'); }).join(',') : null, c.D.main && c.D.main.openOrders ? c.D.main.openOrders.asOf : null, window.__APEX_PAPER === undefined ? 'u' : window.__APEX_PAPER ? window.__APEX_PAPER.asOf || 1 : 0, c.R ? 1 : 0, !!window.ApexPaper, extra]); }
  function fill(el, html, key) { if (el && el.getAttribute('data-ll-sig') !== key) { var open = {}; el.querySelectorAll('details[open]').forEach(function (d, i) { open[i] = 1; }); el.innerHTML = html; el.querySelectorAll('details').forEach(function (d, i) { if (open[i]) d.open = true; }); el.setAttribute('data-ll-sig', key); try { window.__privScan && window.__privScan(); } catch (_) {} } }

  function syncPositions(c) {
    var app = document.getElementById('app'), rt = route(), ac = account(), want = rt === 'holdings' && ac === 'main' && shown(app, 'page-portfolio');
    var el = document.getElementById('ll-tracks');
    if (!want) { if (el) el.remove(); return; }
    var html = '<section class="ll" data-ll="tracks" data-priv="market" aria-label="Research levels" style="margin:0 0 12px">' + tracksHtml(c) + '</section>';
    if (!el) { el = document.createElement('div'); el.id = 'll-tracks'; el.setAttribute('data-priv', 'market'); }
    if (el.nextSibling !== app) app.parentNode.insertBefore(el, app);
    fill(el, html, sigOf(c, 'tr' + Math.floor(Date.now() / 300000)));
  }
  function syncResearch(c) {
    var app = document.getElementById('picks-app'), rt = route(), ac = account(), want = rt === 'acctresearch' && ac === 'main' && shown(app, 'page-picks');
    var el = document.getElementById('ll-research');
    if (!want) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'll-research'; el.setAttribute('data-priv', 'market'); }
    if (el.nextSibling !== app) app.parentNode.insertBefore(el, app);
    var entries = window.PFExperience?.apexEntries?.() || [];
    var states = entries.map(function (r) { return [r.sym, r.entryLabel, r.watchReason]; });
    var history = window.ApexWeek && !c.A.researchStatus(c.T).ready;
    var source = history ? ' data-refresh-feed="paper"' : '';
    fill(el, '<section class="ll" data-ll="research"' + source + ' data-priv="market" aria-label="' +
      (history ? 'Research history' : 'Apex v2.9 selections') + '" style="margin:0 0 12px">' +
      researchHtml(c, entries) + '</section>', sigOf(c, ['rs', states, !!history]));
  }
  function syncToday(c) {
    var host = document.getElementById('page-ex-today'), lay = host && host.querySelector('.td-layout'), hero = lay && lay.querySelector('.td-hero'), shell = host && host.querySelector('.td-shell');
    var el = document.getElementById('ll-today'), pv = document.getElementById('ll-preview');
    if (!host || !lay || !hero) { if (el) el.remove(); if (pv) pv.remove(); return; }
    var showWrap = isWeekend() || st.preview;
    var html = sinceHtml(c) + (showWrap ? wrapHtml(c) : '');
    if (!html) { if (el) el.remove(); }
    else { if (!el) { el = document.createElement('div'); el.id = 'll-today'; el.setAttribute('data-priv', 'market'); } if (el.nextSibling !== lay || el.parentNode !== lay.parentNode) lay.parentNode.insertBefore(el, lay); fill(el, html, sigOf(c, 'td' + st.wrapIdx + (st.preview ? 'p' : '') + (st.prev ? st.prev.visit : 0) + Math.floor(Date.now() / 300000))); }
    var needPrev = !isWeekend() && !st.preview;
    if (!needPrev) { if (pv) pv.remove(); }
    else if (shell) { if (!pv) { pv = document.createElement('div'); pv.id = 'll-preview'; pv.className = 'll-prevrow'; pv.innerHTML = '<button type="button" class="ll-link" data-ll-act="preview">Preview weekend wrap</button>'; } if (pv.parentNode !== shell || pv !== shell.lastElementChild) shell.appendChild(pv); }
  }
  function sync() {
    var c = ctx(); if (!c) return;
    try { init(c); } catch (_) {}
    try { syncPositions(c); } catch (e) { fail(e); }
    try { syncResearch(c); } catch (e) { fail(e); }
    try { syncToday(c); } catch (e) { fail(e); }
  }
  function fail(e) { try { if (window.console) console.warn('living', e); } catch (_) {} }

  var timer = null;
  function soon() { clearTimeout(timer); timer = setTimeout(sync, 30); }
  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-ll-go],[data-ll-act]') : null; if (!t) return;
    if (t.hasAttribute('data-ll-go')) { go(t.getAttribute('data-ll-go'), 'main'); return; }
    var a = t.getAttribute('data-ll-act'), c = ctx(); if (!c) return;
    if (a === 'next') st.wrapIdx++; else if (a === 'back') st.wrapIdx = Math.max(0, st.wrapIdx - 1);
    else if (a === 'preview') { st.preview = true; st.wrapIdx = 0; } else if (a === 'close') { st.preview = false; st.wrapIdx = 0; }
    var el = document.getElementById('ll-today'); if (el) el.removeAttribute('data-ll-sig');
    sync();
    var f = a === 'next' || a === 'back' ? document.querySelector('[data-ll-act="' + a + '"]:not(:disabled)') || document.querySelector('[data-ll-act="' + (a === 'next' ? 'back' : 'next') + '"]:not(:disabled)') : a === 'preview' ? document.querySelector('[data-ll-act="next"]') : null;
    if (f) { try { f.focus({ preventScroll: true }); } catch (_) {} }
  });
  ['pf:route', 'pf:render', 'pf:account', 'pf:duo-change'].forEach(function (n) { document.addEventListener(n, soon); });
  function watch() {
    var host = document.getElementById('page-ex-today');
    if (host && !host._llMo && window.MutationObserver) { host._llMo = new MutationObserver(function () { var e = document.getElementById('ll-today'); if (!e || !e.isConnected) { sync(); } }); host._llMo.observe(host, { childList: true }); }
  }
  setInterval(function () { watch(); sync(); }, 1000);
  document.addEventListener('DOMContentLoaded', function () { watch(); soon(); });
  window.PFLabLive = Object.freeze({ sync: sync, KEY: KEY });
})();
