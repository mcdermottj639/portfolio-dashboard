/* lab19 — design cleanup pass (Jack, Nov 29 2026). DISPLAY ONLY: this file never reads or writes account
   data, never changes a number, a rule or a calculation. It does four things to what is already on screen:
   (2) swaps emoji used as icons for line icons drawn in the app's own nav-icon style (24 grid, 1.7 stroke),
   (3) hides a pill that only repeats a word from its own row title,
   (5) gives every Chart.js chart axis titles with units,
   (10) one short highlight on a headline number that is different after a refresh.
   Idempotent: after a pass no mapped emoji is left, so the observer settles. Opt out with .no-unslop. */
(function () {
  'use strict';
  var P = {
    chart: 'M4 20h16M5 15l4-4 3 3 6-7', chartdown: 'M4 20h16M5 8l4 4 3-3 6 7', bars: 'M5 20V11M10 20V5M15 20v-6M20 20V9',
    chip: 'M8 8h8v8H8ZM10 3v3M14 3v3M10 18v3M14 18v3M3 10h3M3 14h3M18 10h3M18 14h3',
    clip: 'M9 4h6v3H9zM9 5H6v15h12V5h-3M9 12h6M9 16h6', doc: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5',
    book: 'M4 5h6a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h6z', folder: 'M3 7h6l2 2h10v10H3z',
    target: 'M12 3a9 9 0 1 0 .01 0M12 8a4 4 0 1 0 .01 0M12 12h.01', check: 'M12 3a9 9 0 1 0 .01 0M8 12l3 3 5-6',
    dollar: 'M12 3v18M16 7.5C16 5.8 14.2 5 12 5S8 6 8 7.8c0 4 8 2.2 8 6.2 0 1.8-1.8 3-4 3s-4-1-4-2.8',
    bank: 'M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18', search: 'M11 4a7 7 0 1 0 .01 0M16 16l4.5 4.5',
    eye: 'M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12zM12 9a3 3 0 1 0 .01 0',
    eyeoff: 'M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12zM4 4l16 16',
    cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
    grid: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z',
    signal: 'M12 20v-8M8 16a5.5 5.5 0 0 1 0-8M16 16a5.5 5.5 0 0 0 0-8M5 19a10 10 0 0 1 0-14M19 19a10 10 0 0 0 0-14',
    phone: 'M8 3h8v18H8zM11 18h2', bolt: 'M13 3L5 13h6l-1 8 8-10h-6z',
    hour: 'M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9', clock: 'M12 4a8 8 0 1 0 .01 0M12 8v4l3 2',
    pause: 'M9 6v12M15 6v12', skip: 'M6 6l8 6-8 6zM17 6v12', warn: 'M12 4l9 16H3zM12 10v4M12 17v.01',
    ban: 'M12 3a9 9 0 1 0 .01 0M6 6l12 12', xc: 'M12 3a9 9 0 1 0 .01 0M9 9l6 6M15 9l-6 6', cart: 'M3 5h2l2.5 10h9L19 8H7M9 19v.01M16 19v.01',
    scale: 'M12 4v16M6 20h12M5 7h14M5 7l-2.5 6a3 3 0 0 0 5 0zM19 7l-2.5 6a3 3 0 0 0 5 0z',
    therm: 'M12 4a2 2 0 0 0-2 2v8a4 4 0 1 0 4 0V6a2 2 0 0 0-2-2z',
    calc: 'M6 3h12v18H6zM9 7h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01',
    ladder: 'M8 3v18M16 3v18M8 7h8M8 12h8M8 17h8', ruler: 'M3 16L16 3l5 5L8 21zM7 14l2 2M10 11l2 2M13 8l2 2',
    lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3', unlock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 6.5-1.5',
    repeat: 'M4 11V9a3 3 0 0 1 3-3h11l-3-3M20 13v2a3 3 0 0 1-3 3H6l3 3',
    globe: 'M12 3a9 9 0 1 0 .01 0M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', chat: 'M4 5h16v11H10l-4 4v-4H4z',
    box: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
    link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
    gear: 'M12 9a3 3 0 1 0 .01 0M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1',
    compass: 'M12 3a9 9 0 1 0 .01 0M15.5 8.5l-2 5-5 2 2-5z', cut: 'M6 7a2.5 2.5 0 1 0 .01 0M6 17a2.5 2.5 0 1 0 .01 0M8 8.5L20 18M8 15.5L20 6',
    anchor: 'M12 7a2 2 0 1 0 .01 0M12 7v13M5 13a7 7 0 0 0 14 0M9 11h6',
    flask: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M8 15h8',
    trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8',
    star: 'M12 4l2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8z', news: 'M4 5h13v14H4zM17 9h3v10h-3M7 9h7M7 13h7M7 16h4',
    pin: 'M12 3a5 5 0 0 1 5 5c0 4-5 9-5 9s-5-5-5-9a5 5 0 0 1 5-5zM12 21v-4M12 7a1.5 1.5 0 1 0 .01 0',
    pencil: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3', home: 'M4 11l8-7 8 7v9H4zM10 20v-6h4v6', scope: 'M4 18l10-5M8 9l8-4 2 4-8 4zM13 14l3 6M11 15l-3 5',
    help: 'M12 3a9 9 0 1 0 .01 0M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7M12 17v.01', minus: 'M6 12h12', up: 'M12 19V5M6 11l6-6 6 6',
    swap: 'M4 8h14l-3-3M20 16H6l3 3', bulb: 'M9 17h6M10 20h4M8 13a5.5 5.5 0 1 1 8 0c-.7.8-1 1.5-1 2.5H9c0-1-.3-1.7-1-2.5z', broom: 'M14 4l6 6M4 20l6-10 4 4z',
    wind: 'M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h7', puzzle: 'M5 8h4a2 2 0 1 1 4 0h4v4a2 2 0 1 0 0 4v4H5z', dice: 'M5 5h14v14H5zM9 9h.01M15 15h.01M12 12h.01',
    text: 'M5 6h14M12 6v13M8 19h8', run: 'M5 12h10M11 7l5 5-5 5M19 6v12'
  };
  var MAP = {
    '📈': 'chart', '💹': 'chart', '📉': 'chartdown', '🔻': 'chartdown', '📊': 'bars', '🤖': 'chip', '📋': 'clip', '🧾': 'doc', '📒': 'doc', '📝': 'pencil',
    '📖': 'book', '📚': 'book', '📘': 'book', '📂': 'folder', '🗂': 'folder', '🎯': 'target', '✅': 'check', '💵': 'dollar', '💰': 'dollar', '💸': 'dollar', '🪙': 'dollar',
    '🏛': 'bank', '🏦': 'bank', '🔍': 'search', '🔎': 'search', '🔬': 'search', '🔭': 'scope', '👁': 'eye', '👀': 'eye', '🙈': 'eyeoff', '🤫': 'eyeoff',
    '📅': 'cal', '🗓': 'cal', '🛡': 'shield', '🦺': 'shield', '🗺': 'grid', '📡': 'signal', '📲': 'phone', '⚡': 'bolt', '⏳': 'hour', '⌛': 'hour',
    '⏱': 'clock', '🕒': 'clock', '⏸': 'pause', '🅿': 'pause', '⏭': 'skip', '⚠': 'warn', '🚫': 'ban', '⛔': 'ban', '🛑': 'ban', '❌': 'xc', '💀': 'xc',
    '🛒': 'cart', '🧺': 'cart', '⚖': 'scale', '🌡': 'therm', '🧮': 'calc', '🪜': 'ladder', '📏': 'ruler', '📐': 'ruler', '🔒': 'lock', '🔓': 'unlock',
    '🔁': 'repeat', '🔄': 'repeat', '🌍': 'globe', '🌐': 'globe', '🗣': 'chat', '📦': 'box', '🔗': 'link', '⚙': 'gear', '🧭': 'compass', '✂': 'cut',
    '🪨': 'anchor', '🧪': 'flask', '🧬': 'flask', '🏆': 'trophy', '🥇': 'trophy', '⭐': 'star', '🌟': 'star', '📰': 'news', '📌': 'pin', '🏠': 'home',
    '❔': 'help', '➖': 'minus', '⬆': 'up', '↔': 'swap', '💡': 'bulb', '🧹': 'broom', '🌪': 'wind', '🧨': 'bolt', '🔥': 'bolt', '🧩': 'puzzle', '🎲': 'dice',
    '🎡': 'repeat', '🔤': 'text', '🏃': 'run'
  };
  var DOT = { '🔴': 'r', '🟥': 'r sq', '🟢': 'g', '🔵': 'b', '🟠': 'o', '🟡': 'o', '⚪': 'n' };
  var keys = Object.keys(MAP).concat(Object.keys(DOT));
  var RE = new RegExp('(' + keys.map(function (k) { return k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')\\uFE0F?', 'gu');
  var TEST = new RegExp(RE.source, 'u');
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, OPTION: 1, TITLE: 1, NOSCRIPT: 1, CANVAS: 1, INPUT: 1, SELECT: 1 };
  var NS = 'http://www.w3.org/2000/svg';
  function icon(name) {
    var s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'lu-ic'); s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(NS, 'path'); p.setAttribute('d', P[name]); s.appendChild(p); return s;
  }
  function dot(k) { var i = document.createElement('i'); i.className = 'lu-dot ' + k.split(' ').map(function (c) { return 'lu-' + c; }).join(' '); i.setAttribute('aria-hidden', 'true'); return i; }
  function skip(el) {
    for (var e = el; e && e !== document.body; e = e.parentElement) {
      if (SKIP[e.tagName] || e.namespaceURI === NS || e.isContentEditable || (e.classList && e.classList.contains('no-unslop'))) return true;
    }
    return false;
  }
  function swapText(node) {
    var t = node.nodeValue; if (!t || !TEST.test(t)) return;
    var par = node.parentNode; if (!par || skip(par.nodeType === 1 ? par : par.parentElement)) return;
    var frag = document.createDocumentFragment(), last = 0, m; RE.lastIndex = 0;
    while ((m = RE.exec(t))) {
      if (m.index > last) frag.appendChild(document.createTextNode(t.slice(last, m.index)));
      frag.appendChild(DOT[m[1]] ? dot(DOT[m[1]]) : icon(MAP[m[1]])); last = m.index + m[0].length;
    }
    if (last < t.length) frag.appendChild(document.createTextNode(t.slice(last)));
    par.replaceChild(frag, node);
  }
  function sweep(root) {
    if (!root) return;
    if (root.nodeType === 3) { swapText(root); return; }
    if (root.nodeType !== 1 || SKIP[root.tagName]) return;
    var tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), n, hits = [];
    while ((n = tw.nextNode())) if (TEST.test(n.nodeValue)) hits.push(n);
    hits.forEach(swapText);
    dupPills(root);
  }
  /* (3) a tag that only repeats a word already in its row's title carries no information */
  function dupPills(root) {
    var tags = root.querySelectorAll ? root.querySelectorAll('.act-tag:not(.lu-seen)') : [];
    for (var i = 0; i < tags.length; i++) {
      var tag = tags[i]; tag.classList.add('lu-seen');
      var row = tag.closest('.act-item,.flag-card'); if (!row) continue;
      var word = (tag.textContent || '').trim().toLowerCase(); if (!word || /[^a-z]/.test(word)) continue;
      var ttl = row.querySelector('.act-title,b'); if (!ttl) continue;
      var txt = ''; ttl.childNodes.forEach(function (c) { if (c !== tag) txt += ' ' + (c.textContent || ''); });
      txt = txt.toLowerCase();
      if (txt.indexOf(word) >= 0 || (word === 'earnings' && /\breports?\b/.test(txt))) tag.classList.add('lu-dup');
    }
  }
  /* (10) one highlight when a headline number differs from the last one drawn in this visit */
  var HEAD = ['#ex-combined-equity', '#ex-combined-move', '.td-account-value'], seen = {}, reduce = false;
  try { reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
  function changed() {
    if (reduce) return;
    HEAD.forEach(function (sel) {
      var els = document.querySelectorAll(sel);
      for (var i = 0; i < els.length; i++) {
        var el = els[i], k = sel + i, v = (el.textContent || '').trim();
        if (!v || v.indexOf('•') >= 0 || v === '—') continue;                 /* privacy mask / no data: never flash */
        if (seen[k] !== undefined && seen[k] !== v) { el.classList.remove('lu-chg'); void el.offsetWidth; el.classList.add('lu-chg'); }
        seen[k] = v;
      }
    });
  }
  var q = 0;
  function start() {
    sweep(document.body); changed();
    new MutationObserver(function (list) {
      for (var i = 0; i < list.length; i++) {
        var m = list[i];
        if (m.type === 'characterData') swapText(m.target);
        else for (var j = 0; j < m.addedNodes.length; j++) sweep(m.addedNodes[j]);
      }
      if (!q) q = setTimeout(function () { q = 0; changed(); }, 120);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  /* (5) axis titles with units on every Chart.js chart, keyed by canvas id. Display config only. */
  var AX = [
    [/^perf(-chart)?$|^ag-perf-chart$/, { x: 'Date', y: 'Return (%)' }],
    [/^mkt-chart$/, { x: 'Date', y: 'Return this year (%)' }],
    [/^picks-chart$/, { x: 'Composite score (0–10)', y: 'Ticker' }],
    [/^cm-canvas$/, { x: 'Date', y: 'Price ($)' }],
    [/^cm-rsi$/, { x: 'Date', y: 'RSI (0–100)' }],
    [/^pf-(pos|pend|idea)-/, { x: 'Stock price at expiry ($)', y: 'Profit or loss ($)' }]
  ];
  function axes(target, cfg) {
    try {
      var cv = target && (target.canvas || target), id = (cv && cv.id) || '';
      var hit = null; for (var i = 0; i < AX.length; i++) if (AX[i][0].test(id)) { hit = AX[i][1]; break; }
      if (!hit || !cfg) return;
      var o = cfg.options = cfg.options || {}, sc = o.scales = o.scales || {};
      Object.keys(hit).forEach(function (k) {
        var s = sc[k] = sc[k] || {}; if (s.display === false || (s.title && s.title.display)) return;
        var col = (s.ticks && s.ticks.color) || '#9ca3af';
        s.title = { display: true, text: hit[k], color: col, font: { size: 10 }, padding: { top: 2, bottom: 0 } };
      });
    } catch (e) {}
  }
  function wrapChart(tries) {
    var C = window.Chart;
    if (!C) { if (tries > 0) setTimeout(function () { wrapChart(tries - 1); }, 250); return; }
    if (C.__lu) return;
    try {
      var W = new Proxy(C, { construct: function (T, args) { axes(args[0], args[1]); return Reflect.construct(T, args); } });
      W.__lu = true; window.Chart = W;
    } catch (e) {}
  }
  wrapChart(80);
  document.addEventListener('DOMContentLoaded', function () { wrapChart(0); });
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
