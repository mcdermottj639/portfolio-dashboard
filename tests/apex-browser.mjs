// Run against tests/preview.mjs; all account and research inputs are synthetic.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const { chromium } = await import(process.env.PF_PLAYWRIGHT || 'playwright');
const stub = fs.readFileSync(new URL('../producer/privacy-audit.mjs', import.meta.url), 'utf8').match(/const CHART_STUB = `([\s\S]*?)`;/)[1];
const browser = await chromium.launch({ ...(process.env.PF_CHROME ? { executablePath: process.env.PF_CHROME } : {}), args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: 'America/New_York' });
  await page.clock.setFixedTime(new Date('2026-12-07T16:00:00Z'));
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(stub);
  await page.addInitScript(() => { localStorage.setItem('pf_acct', 'main'); localStorage.setItem('pf_experience_route', 'today'); });
  await page.route('https://**/*', r => r.abort());
  await page.goto(process.env.PF_PREVIEW_URL || 'http://127.0.0.1:8767');
  await page.waitForFunction(() => window.__SNAP && document.querySelector('#ex-combined-equity')?.textContent.includes('$'));
  await page.locator('#page-ex-today [data-ex-route="plan"][data-ex-account="main"]').first().click();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#picks-app')).display !== 'none');
  const render = mode => page.evaluate(mode => {
    const current = new Date().toISOString();
    window.__DATA.generatedAt = current;
    window.__DATA.quotes.Y={last_trade_price:'100',last_trade_at:current,_fetchedAt:current};
    const p = (symbol, qty, px, avg = px) => ({ symbol, qty, px, avg, val: qty * px });
    const pos = [p('IREN', 50, 100), p('X', 10, mode === 'stop' ? 79 : mode === 'winner' ? 130 : 100, 100)];
    const top5 = [{ sym: 'Y', trigger: 100, limit: 100, tp1: 120, stop: 90, orderType: 'limit', maxPx: 105, tradable: true, composite: 8, why: 'Synthetic research' }];
    window.__APEX_TGT = mode === 'missing' ? null : { asOf: mode === 'stale' ? '2020-01-01T00:00:00Z' : current, targets: { Y: 20 }, themeMap: { X: 'industrial', Y: 'health' }, top5, heldLevels: [{ sym: 'X', stop: 80, tp1: 150, stopBasis: 'held support' }] };
    if (mode === 'owner') { top5[0].stopBasis = 'owner stop'; top5[0].atr = 5; }
    if (mode === 'invalid') top5[0].stop = null;
    if (mode === 'overlap') { top5.push({ sym: 'X', trigger: 110, limit: 110, tp1: 150, stop: 105, orderType: 'limit', tradable: true }); window.__APEX_TGT.targets.X = 20; }
    const t=window.__APEX_TGT, now=window.__DATA.generatedAt;
    if(t){
      t.rulesVersion='test';t.top5[0].picked=true;
      const orders={asOf:now,bySym:{}};
      window.__DATA.main={...window.__DATA.main,asOf:now,positionsCarried:false,openOrders:orders,placedBuys:orders,
        apexChecks:{Y:{...t.top5[0],book:'Apex',symbol:'Y',scan:t.asOf,version:t.rulesVersion,qty:20,ask:100,
          checkedAt:now,accountAt:now,ordersAt:now,askAt:now,...Object.fromEntries(ApexReview.checks.map(k=>[k,true]))}}};
    }
    window.__APEX_CFG = {};
    window.__SNAP = { enriched: pos, stats: { totalVal: 10000, cashVal: 0 }, smaMap: {}, earn: mode === 'earnings' ? { Y: { daysAway: 1 } } : {} };
    renderApexCard(window.__SNAP);
    const el = document.querySelector('#apex-content');
    const href = el.querySelector('a[href^="https://claude.ai/new?q="]')?.href;
    return { text: el.textContent, visible: el.innerText, trades: [...el.querySelectorAll('[data-apex-trade]')].map(e => ({ sym: e.dataset.apexTrade, text: e.textContent })), prompt: href ? new URL(href).searchParams.get('q') : '' };
  }, mode);
  let r = await render('normal');
  assert.deepEqual(r.trades.map(t => t.sym), ['Y']);
  assert.match(r.trades[0].text, /limit entry/);
  assert.match(r.prompt, /REVIEW X/); assert.doesNotMatch(r.prompt, /^• SELL/m);
  assert.match(r.text, /1 proposal/);
  assert.match(r.visible,/Review with Claude/);
  assert.doesNotMatch(r.visible,/Leverage loop|Recommended trades|Rules firing now/);
  for (const mode of ['missing', 'stale', 'invalid', 'owner', 'earnings']) {
    r = await render(mode); assert.equal(r.trades.length, 0, mode);
    assert.match(r.text, /Review · no order/, mode);
  }
  r = await render('overlap');
  assert.doesNotMatch(r.text, /X is through its research stop/, 'entry level did not replace held stop');
  // v258 morning ticket: the same Y buy with entry and target, at the top of the card
  { const tk = await page.evaluate(() => { const t = document.querySelector('#apex-ticket'); const rows = [...t.querySelectorAll('[data-apex-ticket-row]')];
      return { state: t.dataset.apexTicket, rows: rows.map(e => ({ sym: e.dataset.apexTicketRow, side: e.dataset.side, text: e.querySelector('summary').innerText })), first: document.querySelector('#apex-content').firstElementChild.contains(t) }; });
    assert.equal(tk.state, 'ready'); assert.ok(tk.first, 'ticket leads the Apex card');
    const y = tk.rows.find(x => x.sym === 'Y' && x.side === 'buy'); assert.ok(y, 'Y buy row'); assert.match(y.text, /100\.00/); assert.match(y.text, /120\.00/); assert.match(y.text, /90\.00/);
    assert.ok(tk.rows.some(x => x.sym === 'X' && x.side === 'stop'), 'held X shows its research stop'); assert.ok(!tk.rows.some(x => x.sym === 'IREN'), 'no IREN row'); }
  // A current price without a private review must never display a proposal.
  await render('normal');
  assert.match(await page.locator('#apex-ticket').innerText(),/Ready to act · 1/);
  await page.evaluate(()=>{delete window.__DATA.main.apexChecks;recheckApexWeek();});
  assert.equal(await page.locator('[data-apex-watch="Y"]').count(),1);
  assert.equal(await page.locator('[data-apex-trade="Y"]').count(),0);
  assert.match(await page.locator('#apex-ticket').innerText(),/checks pending/);
  await render('normal');
  await page.evaluate(()=>{window.__DATA.main.apexChecks.Y.ordersAt=new Date(Date.now()-300000).toISOString();recheckApexWeek();});
  assert.equal(await page.locator('[data-apex-watch="Y"]').count(),1,'old order checks expire even with fresh prices');
  // A vetted backup stays outside the order book. Aging a quote must update
  // an already open tab even when account and research bytes have not changed.
  await render('normal');
  await page.evaluate(()=>{
    const t=window.__APEX_TGT;
    t.rulesVersion='test';
    t.alternatives={schema:1,asOf:t.asOf,rulesVersion:'test',complete:true,rows:[
      {sym:'ALT',rank:3,limit:100,stop:90,target:120,maxPx:101,orderType:'limit',passed:[...ApexAlternatives.gates]}
    ]};
    t.themeMap.ALT='health';
    window.__DATA.quotes.Y={last_trade_price:'115',last_trade_at:window.__DATA.generatedAt,_fetchedAt:window.__DATA.generatedAt};
    renderApexCard(window.__SNAP);
  });
  assert.match(await page.locator('#apex-ticket').textContent(),/Deep pullback/);
  assert.match(await page.locator('[data-apex-alternatives]').textContent(),/ALT/);
  assert.equal(await page.locator('[data-apex-ticket-row="ALT"]').count(),0);
  assert.equal(await page.locator('[data-apex-confirm]').count(),0,'no confirmation while waiting');
  assert.equal(await page.locator('[data-apex-watch="Y"]').count(),1);
  assert.equal(await page.locator('[data-apex-trade="Y"]').count(),0);
  assert.match(await page.locator('#apex-ticket').innerText(),/No new buys ready/);
  await page.locator('[data-apex-scan-details]').evaluate(e=>{e.open=true;});
  await page.locator('[data-apex-alternatives]').evaluate(e=>{e.open=true;});
  for(const [width,height] of [[320,640],[390,844],[466,677],[678,453],[951,669],[960,676]]){
    await page.setViewportSize({width,height});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'entry review fits '+width);
  }
  await page.evaluate(()=>{
    window.__DATA.quotes.Y.last_trade_at='2020-01-01T00:00Z';
    recheckApexWeek();
    delete window.__DATA.quotes.Y;
  });
  assert.match(await page.locator('#apex-ticket').textContent(),/Fresh quote needed|Quote missing or stale/);
  r = await render('stale');
  assert.equal(await page.evaluate(() => document.querySelector('#apex-ticket').dataset.apexTicket), 'stale');
  assert.match(r.text, /Stale weekly research/);
  assert.match(r.text, /Held exits still apply/);
  assert.equal(await page.locator('#apex-ticket [data-side="stop"][data-apex-ticket-row="X"]').count(), 1);
  assert.match(r.prompt || 'No orders', /WAIT on all buys|No orders/);
  assert.doesNotMatch(r.prompt, /^• BUY/m);
  // The optional receipt explains missing publication without becoming a trade.
  const day = await page.evaluate(()=>apexEntryStatus().dueDate);
  await page.route('**/apex-receipts/*.json', route=>route.fulfill({json:{
    schema:1,scanAsOfReported:day+'T07:13:00-05:00',completeSelectionListReported:true,
    selections:[{sym:'DEMO',limit:100,stop:90,target:120}]
  }}));
  await page.evaluate(()=>{apexReceiptCache=null;});
  r=await render('stale');
  await page.locator('[data-apex-receipt]').waitFor({state:'attached'});
  assert.match(await page.locator('[data-apex-receipt]').textContent(),/DEMO.*review|review.*DEMO/);
  assert.match(await page.locator('#apex-ticket').innerText(),/New buys paused/);
  assert.equal(await page.locator('[data-apex-receipt]').isVisible(),false,'old scan stays tucked away');
  assert.equal(await page.locator('[data-side="stop"][data-apex-ticket-row="X"]').isVisible(),true);
  await page.locator('[data-apex-scan-details] > summary').click();
  assert.equal(await page.locator('[data-apex-receipt]').isVisible(),true);
  assert.doesNotMatch(r.prompt,/DEMO/);
  assert.equal(await page.locator('#apex-ticket [data-side="buy"]').count(),0);
  await render('normal');
  assert.equal(await page.locator('[data-apex-receipt]').count(),0);
  // A failed refresh must stop new entries without discarding validated exit
  // levels. Recovery needs no new account snapshot or page reload.
  await render('normal');
  const target = await page.evaluate(() => window.__APEX_TGT);
  const url = /\/data\/apex-targets\.json(?:\?.*)?$/;
  await page.route(url, route => route.fulfill({status:503,body:'unavailable'}));
  await page.evaluate(() => loadApexTargets());
  assert.match(await page.locator('#apex-ticket').textContent(), /refresh failed/);
  assert.equal(await page.locator('#apex-ticket [data-side="buy"]').count(),0);
  assert.equal(await page.locator('#apex-ticket [data-side="stop"][data-apex-ticket-row="X"]').count(),1);
  for (const [width,height] of [[320,640],[390,844],[466,677],[678,453],[951,669],[960,676]]) {
    await page.setViewportSize({width,height});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true,'warning fits '+width);
  }
  await page.route(url, route => route.fulfill({json:target}));
  await page.evaluate(() => loadApexTargets());
  assert.equal(await page.locator('#apex-ticket [data-side="buy"]').count(),1);
  for(const bad of [{...target,asOf:new Date(Date.parse(target.asOf)-60000).toISOString()},{...target,heldLevels:null}]){
    await page.route(url, route => route.fulfill({json:bad}));
    await page.evaluate(() => loadApexTargets());
    assert.equal(await page.locator('#apex-ticket [data-side="buy"]').count(),0);
    assert.equal(await page.locator('#apex-ticket [data-side="stop"][data-apex-ticket-row="X"]').count(),1);
    await page.route(url, route => route.fulfill({json:target}));
    await page.evaluate(() => loadApexTargets());
  }
  await page.unroute(url);
  r = await render('stop');
  assert.equal(r.trades.filter(t => t.sym === 'X').length, 1);
  assert.match(r.trades.find(t => t.sym === 'X').text, /Sell 10 X/);
  r = await render('winner');
  assert.ok(!r.trades.some(t => t.sym === 'X'));
  assert.match(r.text, /NOT a full sell/); assert.match(r.text, /Skip if you already trimmed X this run-up/);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `no overflow at ${width}`);
  }
  // v258: at the folded Duo / phone width the ticket fits, rows tap open, and a screenshot is kept as evidence
  await page.setViewportSize({ width: 390, height: 844 });
  await render('stop');
  { const row = page.locator('#apex-ticket [data-apex-ticket-row]').first(); await row.locator('summary').click();
    assert.equal(await row.evaluate(e => e.open), true, 'a ticket row opens on tap');
    assert.equal(await page.evaluate(() => { const t = document.querySelector('#apex-ticket'); return t.scrollWidth <= t.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth; }), true, 'ticket fits 390px');
    assert.ok((await row.locator('summary').boundingBox()).height >= 44, '44px touch target');
    fs.mkdirSync('tmp/journey-evidence', { recursive: true });
    await page.locator('#apex-ticket').screenshot({ path: 'tmp/journey-evidence/apex-ticket-390.png' }); }
  // v266 placed rows fold into ONE summary row per section: none / some / all placed, expand and collapse, at phone and Duo widths
  { const renderFold = placedSyms => page.evaluate(placedSyms => {
      window.__DATA.generatedAt = new Date().toISOString();
      const p = (symbol, qty, px) => ({ symbol, qty, px, avg: px, val: qty * px });
      const pos = [p('IREN', 50, 100), p('AA', 10, 100), p('BB', 10, 100), p('CC', 10, 100)];
      const top5 = [{ sym: 'Y', trigger: 100, limit: 100, tp1: 120, stop: 90, orderType: 'limit', maxPx: 105, tradable: true, composite: 8, why: 'Synthetic research' }];
      window.__APEX_TGT = { asOf: new Date().toISOString(), targets: { Y: 20 }, themeMap: { AA: 'industrial', BB: 'industrial', CC: 'industrial', Y: 'health' }, top5,
        heldLevels: ['AA', 'BB', 'CC'].map(sym => ({ sym, stop: 80, tp1: 150, stopBasis: 'held support' })) };
      window.__APEX_CFG = {};
      window.__DATA.main = Object.assign({}, window.__DATA.main, { openOrders: placedSyms.length ? { asOf: new Date().toISOString(), bySym: Object.fromEntries(placedSyms.map(s => [s, { stop: 80, stopQty: 10, limit: 150, limitQty: 10, market: false, placedAt: null }])) } : null });
      window.__SNAP = { enriched: pos, stats: { totalVal: 10000, cashVal: 0 }, smaMap: {}, earn: {} };
      renderApexCard(window.__SNAP);
    }, placedSyms);
    const sells = () => page.locator('#apex-ticket [data-side="stop"]:not([data-placed]), #apex-ticket [data-side="sell"]:not([data-placed])');
    const fold = page.locator('#apex-ticket [data-apex-placed-fold="sell"]');
    const noOverflow = async label => assert.equal(await page.evaluate(() => { const t = document.querySelector('#apex-ticket'); return t.scrollWidth <= t.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth; }), true, label);
    for (const [w, h] of [[390, 844], [466, 677], [960, 676]]) {
      await page.setViewportSize({ width: w, height: h });
      // none placed: no fold row, all three held-name rows fully visible
      await renderFold([]);
      assert.equal(await fold.count(), 0, `${w}: none placed, no fold row`); assert.equal(await sells().count(), 3, `${w}: none placed, three to-do rows`);
      assert.doesNotMatch(await page.locator('#apex-ticket').innerText(), /placed/i, `${w}: no placed text`);
      // some placed: AA placed -> two to-do rows + ONE summary row, closed by default
      await renderFold(['AA']);
      assert.equal(await sells().count(), 2, `${w}: some placed, two rows still need him`); assert.equal(await fold.count(), 1);
      assert.equal(await fold.evaluate(e => e.open), false, `${w}: fold starts closed`);
      assert.equal(await page.locator('#apex-ticket [data-placed]:visible').count(), 0, `${w}: placed rows hidden while closed`);
      assert.match(await fold.locator(':scope > summary').innerText(), /1 on file/i);
      assert.ok((await fold.locator(':scope > summary').boundingBox()).height >= 44, `${w}: 44px touch target`);
      // all placed: header + just the summary row, no to-do rows
      await renderFold(['AA', 'BB', 'CC']);
      assert.equal(await sells().count(), 0, `${w}: all placed, no to-do rows`); assert.equal(await fold.count(), 1);
      assert.match(await page.locator('#apex-ticket').innerText(), /3 on file/i);
      assert.match(await fold.locator(':scope > summary').innerText(), /3 on file/i);
      await noOverflow(`${w}: all placed, closed, fits`);
      // expand in place, then collapse again
      await fold.locator(':scope > summary').click();
      assert.equal(await fold.evaluate(e => e.open), true, `${w}: tap opens`);
      assert.equal(await page.locator('#apex-ticket [data-placed]:visible').count(), 3, `${w}: all three placed rows shown when open`);
      assert.match(await fold.locator(':scope > summary').innerText(), /3 on file/i);
      await noOverflow(`${w}: all placed, open, fits`);
      await fold.locator(':scope > summary').click();
      assert.equal(await fold.evaluate(e => e.open), false, `${w}: tap closes`);
      assert.equal(await page.locator('#apex-ticket [data-placed]:visible').count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    await page.setViewportSize({ width: 390, height: 844 }); }
  // v267 buys Jack already placed fold the same way: a buy order after the research time marks the row; before it, or none, does not
  { const renderBuy = at => page.evaluate(at => {
      const stamp=new Date().toISOString();
      window.__DATA.quotes.Y={last_trade_price:'100',last_trade_at:stamp,_fetchedAt:stamp};
      window.__DATA.generatedAt = new Date().toISOString();
      const p = (symbol, qty, px) => ({ symbol, qty, px, avg: px, val: qty * px });
      const top5 = [{ sym: 'Y', trigger: 100, limit: 100, tp1: 120, stop: 90, orderType: 'limit', maxPx: 105, tradable: true, composite: 8, why: 'Synthetic research' }];
      window.__APEX_TGT = { asOf: new Date().toISOString(), targets: { Y: 20 }, themeMap: { AA: 'industrial', Y: 'health' }, top5, heldLevels: [{ sym: 'AA', stop: 80, tp1: 150, stopBasis: 'held support' }] };
      window.__APEX_CFG = {};
      window.__DATA.main = Object.assign({}, window.__DATA.main, { openOrders: null, placedBuys: at ? { asOf: new Date().toISOString(), bySym: { Y: { at: new Date(Date.now() + at).toISOString(), state: 'open' } } } : null });
      window.__SNAP = { enriched: [p('IREN', 50, 100), p('AA', 10, 100)], stats: { totalVal: 10000, cashVal: 0 }, smaMap: {}, earn: {} };
      renderApexCard(window.__SNAP);
    }, at);
    const bfold = page.locator('#apex-ticket [data-apex-placed-fold="buy"]');
    for (const [w, h] of [[390, 844], [466, 677], [960, 676]]) {
      await page.setViewportSize({ width: w, height: h });
      await renderBuy(0);
      assert.equal(await bfold.count(), 0, `${w}: missing account checks keep entry on watch`); assert.equal(await page.locator('[data-apex-watch="Y"]').count(), 1);
      await renderBuy(-3600000);
      assert.equal(await bfold.count(), 1, `${w}: older open order still prevents a duplicate`);
      await renderBuy(60000);
      assert.equal(await bfold.count(), 1, `${w}: buy placed, folded`); assert.equal(await page.locator('#apex-ticket [data-side="buy"]:not([data-placed])').count(), 0);
      assert.match(await page.locator('#apex-ticket').innerText(), /1 on file/i);
      assert.match(await bfold.locator(':scope > summary').innerText(), /1 on file/i);
      assert.equal(await page.evaluate(() => { const t = document.querySelector('#apex-ticket'); return t.scrollWidth <= t.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth; }), true, `${w}: fits`);
      if (w === 390 && process.env.PD_SHOT) { await page.locator('#apex-ticket').scrollIntoViewIfNeeded(); await page.screenshot({ path: process.env.PD_SHOT }); }
      await bfold.locator(':scope > summary').click();
      assert.equal(await page.locator('#apex-ticket [data-side="buy"][data-placed]:visible').count(), 1, `${w}: placed buy row shown when open`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${w}: open fits`);
    }
    await page.setViewportSize({ width: 390, height: 844 }); }
  // A rejected limit just below the floor must stay out of the ticket on every screen.
  await render('normal');
  await page.locator('#ex-subnav [data-ws-tab="research"]').click();
  await page.evaluate(() => {
    const row = {sym:'EDGE', composite:7, limit:100.02, trigger:100.02, stop:90, tp1:115.04, rr:1.50,
      dataGap:'growth missing', why:'R/R at entry 1.50 < 1.5 — no new buy (resting limit)'};
    window.__APEX_TGT.vetoed = [row];
    window.__APEX_TGT.top5.push(row);
    renderApexCard(window.__SNAP);
  });
  const near = page.locator('#apex-content [data-apex-opp="near"]');
  assert.match(await near.textContent(), /1 also missing growth data/);
  assert.match(await near.textContent(), /1\.499.*\$100\.01/);
  assert.equal(await page.locator('[data-apex-trade="EDGE"]').count(), 0);
  const analyze = await page.evaluate(() => labAzModelsInner('EDGE'));
  assert.match(analyze, /Rejected/);
  assert.match(analyze, /R\/R at entry 1\.499/);
  assert.doesNotMatch(analyze, /1\.50/);
  for (const width of [320, 1024]) {
    await page.setViewportSize({width, height:844});
    assert.ok(await near.evaluate(el => {
      for (let node = el; node; node = node.parentElement) if (node.tagName === 'DETAILS') node.open = true;
      el.querySelector('details').open = true;
      return el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1;
    }), width + 'px expanded R/R review fits');
  }
  // v258 deep link: #apex-ticket opens the Apex Plan page and the Apex card with the ticket on screen
  { const p2 = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: 'America/New_York' });
    const e2 = []; p2.on('pageerror', e => e2.push(e.message));
    await p2.addInitScript(stub);
    await p2.addInitScript(() => { localStorage.setItem('pf_acct', 'agentic'); localStorage.setItem('pf_experience_route', 'today'); });
    await p2.route('https://**/*', r => r.abort());
    await p2.goto((process.env.PF_PREVIEW_URL || 'http://127.0.0.1:8767') + '#apex-ticket');
    await p2.waitForFunction(() => window.PFExperience?.route === 'plan' && window.PFExperience?.account === 'main' && document.querySelector('#apex-ticket')?.offsetParent, null, { timeout: 30000 });
    await p2.waitForTimeout(1200);
    assert.equal(await p2.evaluate(() => { const r = document.querySelector('#apex-ticket').getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }), true, 'ticket on screen after the deep link');
    assert.deepEqual(e2, []); await p2.close(); }
  assert.deepEqual(errors, []);
  console.log('apex-browser: adapter, action/prompt parity, review-only states, held exits and 320–1440px layouts PASS');
} finally { await browser.close(); }
