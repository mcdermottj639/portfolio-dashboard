// Run against tests/preview.mjs; all account and research inputs are synthetic.
import {liveFixture,legacyFixture,mockApexFeeds,approveSyntheticY} from './apex-live-fixture.mjs';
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
  const now='2026-12-07T16:00:00.000Z';
  const pick=asOf=>liveFixture({asOf,sym:'Y',limit:100,stop:90,tp1:120});
  const held=symbols=>({...legacyFixture(symbols.map(sym=>({sym,stop:80,tp1:150,stopBasis:'held support'}))),
    asOf:now,themeMap:Object.fromEntries(symbols.map(sym=>[sym,'industrial'])),
    alternatives:{schema:1,asOf:now,rulesVersion:'v2.8',complete:true,rows:[{sym:'ALT'}]}});
  let manifest=null,legacy=held(['X']);
  const serve=(r,json)=>r.fulfill(json?{json}:{status:503,body:'unavailable'});
  await page.route(/\/data\/apex-live-v29\.json(?:\?.*)?$/,r=>serve(r,manifest));
  await page.route(/\/data\/apex-targets\.json(?:\?.*)?$/,r=>serve(r,legacy));
  const refresh=()=>page.evaluate(()=>loadApexTargets());
  await page.goto(process.env.PF_PREVIEW_URL || 'http://127.0.0.1:8767');
  await page.waitForFunction(() => window.__SNAP && document.querySelector('#ex-combined-equity')?.textContent.includes('$'));
  await page.locator('#page-ex-today [data-ex-route="plan"][data-ex-account="main"]').first().click();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#picks-app')).display !== 'none');
  await refresh();
  const render = async mode => {
    legacy=held(['X']);
    manifest=pick(mode==='stale'?'2020-01-06T12:00:00Z':now);
    if(mode==='owner')manifest.top5[0].stopBasis='owner stop';
    if(mode==='invalid')manifest.top5[0].stop=null;
    if(mode==='overlap'){
      manifest.gatedCount=2;
      manifest.top5.push({...manifest.top5[0],sym:'X',entry:110,trigger:110,limit:110,tp1:150,stop:105});
      manifest.targets.X=20;
    }
    await page.evaluate(()=>{window.__DATA.generatedAt=new Date().toISOString();});
    await page.evaluate(approveSyntheticY,manifest);
    if(mode==='missing')manifest=null;
    await refresh();
    return page.evaluate(mode => {
      const current = new Date().toISOString();
      window.__DATA.generatedAt = current;
      window.__DATA.quotes.Y={last_trade_price:'100',last_trade_at:current,_fetchedAt:current};
      const p = (symbol, qty, px, avg = px) => ({ symbol, qty, px, avg, val: qty * px });
      const pos = [p('IREN', 50, 100), p('X', 10, mode === 'stop' ? 79 : mode === 'winner' ? 130 : 100, 100)];
      window.__APEX_CFG = {};
      window.__SNAP = { enriched: pos, stats: { totalVal: 10000, cashVal: 0 }, smaMap: {}, earn: mode === 'earnings' ? { Y: { daysAway: 1 } } : {} };
      renderApexCard(window.__SNAP);
      const el = document.querySelector('#apex-content');
      const href = el.querySelector('a[href^="https://claude.ai/new?q="]')?.href;
      return { text: el.textContent, visible: el.innerText, trades: [...el.querySelectorAll('[data-apex-trade]')].map(e => ({ sym: e.dataset.apexTrade, text: e.textContent })), prompt: href ? new URL(href).searchParams.get('q') : '' };
    }, mode);
  };
  // Exercise an actually stale publication before the anti-rollback guard has seen a current one.
  await render('stale');
  assert.equal(await page.evaluate(()=>__APEX_TGT.liveStatus),'stale');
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
  await render('normal');
  // v258 morning ticket: the same Y buy with entry and target, at the top of the card
  { const tk = await page.evaluate(() => { const t = document.querySelector('#apex-ticket'); const rows = [...t.querySelectorAll('[data-apex-ticket-row]')];
      return { state: t.dataset.apexTicket, rows: rows.map(e => ({ sym: e.dataset.apexTicketRow, side: e.dataset.side, text: e.querySelector('summary').innerText })), first: document.querySelector('#apex-content').firstElementChild.contains(t) }; });
    assert.equal(tk.state, 'ready'); assert.ok(tk.first, 'ticket leads the Apex card');
    const y = tk.rows.find(x => x.sym === 'Y' && x.side === 'buy'); assert.ok(y, 'Y buy row'); assert.match(y.text, /Proposed 20 sh\b/); assert.match(y.text, /100\.00/); assert.match(y.text, /120\.00/); assert.match(y.text, /90\.00/);
    assert.ok(tk.rows.some(x => x.sym === 'X' && x.side === 'stop'), 'held X shows its research stop'); assert.ok(!tk.rows.some(x => x.sym === 'IREN'), 'no IREN row'); }
  // A current price without a private review must never display a proposal.
  await render('normal');
  const pendingY=page.locator('#apex-ticket [data-apex-pending] [data-apex-selected="Y"]');
  const watchY=page.locator('#apex-ticket [data-apex-watch="Y"]');
  const checkPending=async()=>{
    assert.doesNotMatch(await page.locator('#apex-ticket').innerText(),/Ready to buy · [1-9]/i); // Option A (Dec 10): zero ready shows no group
    assert.match(await page.locator('#apex-ticket [data-apex-pending]').innerText(),/Buy selected · verification pending/i);
    assert.equal(await pendingY.isVisible(),true);
    assert.match(await pendingY.innerText(),/100\.00/);
    assert.equal(await watchY.count(),0,'a pending selection is not a price watch');
    assert.equal(await page.locator('[data-apex-trade="Y"], [data-apex-confirm]').count(),0,'no action or confirmation without all checks');
  };
  assert.match(await page.locator('#apex-ticket').innerText(),/Ready to buy · 1/i); // group labels are uppercase via CSS
  assert.match(await page.evaluate(()=>labAzModelsInner('Y')),/Ready to buy/);
  assert.equal(await pendingY.count(),0);
  assert.equal(await watchY.count(),0);
  // v301 (Jack, Dec 9 2026, "Ticket stays up"): with checks missing or expired, a last quote inside the
  // limit keeps the buy ticket on screen. Display only: no trade or confirm control appears.
  const inRangeY=page.locator('#apex-ticket [data-apex-in-range-box] [data-apex-ticket-row="Y"]');
  const checkInRange=async()=>{
    const all=await page.locator('#apex-ticket').innerText();
    assert.match(all,/Buy · in range · 1/i);
    assert.doesNotMatch(all,/No new buys ready/);
    assert.equal(await inRangeY.isVisible(),true);
    const t=await inRangeY.innerText();
    assert.match(t,/Buy 20 sh/); assert.match(t,/In range/); assert.match(t,/100\.00/); assert.match(t,/90\.00/); assert.match(t,/120\.00/);
    assert.equal(await pendingY.count(),0);
    assert.equal(await watchY.count(),0);
    assert.equal(await page.locator('[data-apex-trade="Y"], [data-apex-confirm]').count(),0,'no action or confirmation without all checks');
  };
  await page.evaluate(()=>{delete window.__DATA.main.apexChecks;recheckApexWeek();});
  await checkInRange();
  assert.match(await page.evaluate(()=>labAzModelsInner('Y')),/Buy selected · verification pending/i);
  await page.setViewportSize({width:320,height:640});
  assert.ok(await inRangeY.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth),'in-range ticket fits a narrow phone');
  await page.setViewportSize({width:390,height:844});
  await render('normal');
  await page.evaluate(()=>{window.__DATA.main.apexChecks.Y.ordersAt=new Date(Date.now()-300000).toISOString();recheckApexWeek();});
  await checkInRange();
  // Legacy backups stay outside the order book. Aging a quote must update
  // an already open tab even when account and research bytes have not changed.
  await render('normal');
  await page.evaluate(()=>{
    window.__DATA.quotes.Y={last_trade_price:'115',last_trade_at:window.__DATA.generatedAt,_fetchedAt:window.__DATA.generatedAt};
    renderApexCard(window.__SNAP);
  });
  assert.equal(await watchY.getAttribute('data-apex-entry'),'deep','keep the size of the pullback in the watch classification');
  assert.equal(await page.locator('[data-apex-alternatives]').count(),0);
  assert.equal(await page.locator('[data-apex-ticket-row="ALT"]').count(),0);
  assert.equal(await page.locator('[data-apex-confirm]').count(),0,'no confirmation while waiting');
  assert.equal(await watchY.isVisible(),true);
  assert.match(await watchY.innerText(),/above|pullback|decline/i);
  assert.equal(await pendingY.count(),0,'a current above-limit quote is a genuine watch');
  assert.equal(await page.locator('[data-apex-trade="Y"]').count(),0);
  assert.match(await page.locator('#apex-ticket').innerText(),/No new buys ready/);
  await page.locator('[data-apex-scan-details]').evaluate(e=>{e.open=true;});
  for(const [width,height] of [[320,640],[390,844],[466,677],[678,453],[951,669],[960,676]]){
    await page.setViewportSize({width,height});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'entry review fits '+width);
  }
  await page.evaluate(()=>{
    window.__DATA.quotes.Y.last_trade_at='2020-01-01T00:00Z';
    recheckApexWeek();
    delete window.__DATA.quotes.Y;
  });
  await checkPending();
  assert.match(await pendingY.innerText(),/quote|price|session/i);
  r = await render('stale');
  assert.equal(await page.evaluate(() => document.querySelector('#apex-ticket').dataset.apexTicket), 'stale');
  assert.match(r.text, /v2\.9/);
  assert.match(r.text, /Held exits still apply/);
  assert.equal(await page.locator('#apex-ticket [data-side="stop"][data-apex-ticket-row="X"]').count(), 1);
  assert.match(r.prompt || 'No orders', /WAIT on all buys|No orders/);
  assert.doesNotMatch(r.prompt, /^• BUY/m);
  // Neither old receipts nor old picks are substitutes for missing live research.
  assert.equal(await page.locator('[data-apex-receipt]').count(),0);
  assert.match(await page.locator('#apex-ticket').innerText(),/New buys paused/);
  assert.equal(await page.locator('[data-side="stop"][data-apex-ticket-row="X"]').isVisible(),true);
  await render('normal');
  const noBuy=async label=>{
    await refresh();
    assert.equal(await page.locator('#apex-ticket [data-side="buy"]').count(),0,label);
    assert.equal(await page.locator('#apex-ticket [data-side="stop"][data-apex-ticket-row="X"]').count(),1,label);
    assert.equal(await page.locator('[data-apex-trade="OLD"]').count(),0,label);
    assert.doesNotMatch(await page.evaluate(()=>labAzModelsInner('OLD')),/Selected for entry/);
  };
  const recover=async()=>{
    legacy=held(['X']);manifest=pick(now);
    await refresh();
    assert.deepEqual(await page.evaluate(()=>Object.keys(window.__APEX_TGT.targets)),['Y']);
    assert.equal(await page.locator('#apex-ticket [data-side="buy"]').count(),1);
  };
  manifest=null;
  await noBuy('live outage blocks all entries, preserving exits');
  assert.deepEqual(await page.evaluate(()=>window.__APEX_TGT.top5),[]);
  for (const [width,height] of [[320,640],[390,844],[466,677],[678,453],[951,669],[960,676]]) {
    await page.setViewportSize({width,height});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true,'warning fits '+width);
  }
  await recover();
  for (const bad of [pick('2026-12-07T15:59:00Z'),{...pick(now),top5:[]},{...pick(now),targets:{Y:10}}]){
    manifest=bad;
    await noBuy('regressing or invalid selection');
    assert.deepEqual(await page.evaluate(()=>window.__APEX_TGT.top5),[]);
    await recover();
  }
  for (const bad of [null,{...held(['X']),asOf:'2026-12-07T15:59:00Z'},{...held(['X']),heldLevels:null}]){
    legacy=bad;
    await noBuy('failed or regressing held-plan source');
    assert.equal(await page.evaluate(()=>window.__APEX_TGT.top5[0].watchOnly),true);
    await recover();
  }
  // Fresh whole-book checks alone cannot substitute for private instrument proof.
  await page.evaluate(()=>{delete __DATA.main.apexLiveChecks;recheckApexWeek();});
  await checkPending();
  assert.match(await pendingY.innerText(),/Robinhood|tradability/i);
  await page.evaluate(()=>{delete __DATA.main.apexChecks;delete __DATA.quotes.Y;renderApexCard(__SNAP);});
  await checkPending();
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
  { legacy=held(['AA','BB','CC']);
    manifest=pick(now);
    await refresh();
    const renderFold = placedSyms => page.evaluate(placedSyms => {
      window.__DATA.generatedAt = new Date().toISOString();
      const p = (symbol, qty, px) => ({ symbol, qty, px, avg: px, val: qty * px });
      const pos = [p('IREN', 50, 100), p('AA', 10, 100), p('BB', 10, 100), p('CC', 10, 100)];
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
  { legacy=held(['AA']);
    manifest=pick(now);
    await refresh();
    const renderBuy = at => page.evaluate(at => {
      const stamp=new Date().toISOString();
      window.__DATA.quotes.Y={last_trade_price:'100',last_trade_at:stamp,_fetchedAt:stamp};
      window.__DATA.generatedAt = new Date().toISOString();
      const p = (symbol, qty, px) => ({ symbol, qty, px, avg: px, val: qty * px });
      window.__APEX_CFG = {};
      window.__DATA.main = Object.assign({}, window.__DATA.main, { openOrders: null, placedBuys: at ? { asOf: new Date().toISOString(), bySym: { Y: { at: new Date(Date.now() + at).toISOString(), state: 'open' } } } : null });
      window.__SNAP = { enriched: [p('IREN', 50, 100), p('AA', 10, 100)], stats: { totalVal: 10000, cashVal: 0 }, smaMap: {}, earn: {} };
      renderApexCard(window.__SNAP);
    }, at);
    const bfold = page.locator('#apex-ticket [data-apex-placed-fold="buy"]');
    for (const [w, h] of [[390, 844], [466, 677], [960, 676]]) {
      await page.setViewportSize({ width: w, height: h });
      await renderBuy(0);
      assert.equal(await bfold.count(), 0, `${w}: missing account checks keep entry pending`); assert.equal(await pendingY.count() + await inRangeY.count(), 1); // v301: in range shows the ticket
      await renderBuy(-3600000);
      assert.equal(await bfold.count(), 1, `${w}: older open order still prevents a duplicate`);
      assert.equal(await pendingY.count(),0,'placed buys stay out of pending');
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
  await page.evaluate(()=>{delete __DATA.main.apexChecks;recheckApexWeek();});
  await page.locator('#ex-subnav [data-ws-tab="research"]').click();
  const selection=page.locator('#ll-research .ll-pick[data-sym="Y"]');
  await selection.waitFor({state:'visible'});
  assert.match(await selection.innerText(),/Buy selected · verification pending/i);
  await page.evaluate(() => {
    const row = {sym:'EDGE', score:7, composite:7, limit:100.02, trigger:100.02, stop:90, tp1:115.04, rr:1.50,
      dataGap:'growth missing', why:'R/R at entry 1.50 < 1.5 — no new buy (resting limit)'};
    // Keep the archived R/R display regression isolated from live inputs.
    const {st,out,cfg}=window.__PF_APEX_REVIEW;
    const opps=Apex.opportunities({vetoed:[row],top5:[row]});
    const archive=document.createElement('div');
    archive.id='archived-research';
    document.body.append(archive);
    Apex.render(archive,st,out,{...cfg,researchVersion:'v2.8'},{rows:[row],vetoed:[row],opps});
  });
  const near = page.locator('#archived-research [data-apex-opp="near"]');
  assert.match(await near.textContent(), /1 also missing growth data/);
  assert.match(await near.textContent(), /1\.499.*\$100\.01/);
  assert.equal(await page.locator('[data-apex-trade="EDGE"]').count(), 0);
  const analyze = await page.evaluate(() => labAzModelsInner('EDGE'));
  assert.doesNotMatch(analyze, /R\/R at entry|Rejected/, 'archived vetoes stay out of live Analyze');
  for (const width of [320, 1024]) {
    await page.setViewportSize({width, height:844});
    assert.ok(await near.evaluate(el => {
      for (let node = el; node; node = node.parentElement) if (node.tagName === 'DETAILS') node.open = true;
      el.querySelector('details').open = true;
      return el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1;
    }), width + 'px expanded R/R review fits');
  }
  await page.locator("#archived-research").evaluate(e=>e.remove());
  // Withdrawal is one-way even if a cache later serves the old selection.
  await render('normal');
  manifest.withdrawn=['Y'];
  await noBuy('withdrawn selection');
  assert.deepEqual(await page.evaluate(()=>__APEX_TGT.targets),{});
  manifest.withdrawn={};
  await noBuy('malformed withdrawal');
  manifest=pick(now);
  await noBuy('rollback cannot revive a withdrawal');
  assert.deepEqual(await page.evaluate(()=>__APEX_TGT.targets),{});

  // Independent Monday scenario. A frozen selection cannot be replaced on
  // the open page, so start with fresh state before testing an overlapping name.
  manifest=null;
  await page.reload();
  await page.waitForFunction(()=>window.__SNAP&&window.PFExperience);
  await page.evaluate(()=>PFExperience.navigate('plan',{account:'main'}));
  await refresh();
  r=await render('overlap');
  assert.deepEqual(await page.evaluate(()=>[__PF_APEX_REVIEW.cfg.levels.X.stop,__PF_APEX_REVIEW.cfg.exitLevels.X.stop]),[105,80]);
  assert.doesNotMatch(r.text,/X is through its research stop/,'entry level did not replace held stop');
  assert.equal(await page.locator('#apex-ticket [data-side="stop"][data-apex-ticket-row="X"]').count(),1);

  // v258 deep link: #apex-ticket opens the Apex Plan page and the Apex card with the ticket on screen
  { const p2 = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: 'America/New_York' });
    const e2 = []; p2.on('pageerror', e => e2.push(e.message));
    await p2.addInitScript(stub);
    await p2.addInitScript(() => { localStorage.setItem('pf_acct', 'agentic'); localStorage.setItem('pf_experience_route', 'today'); });
    await p2.route('https://**/*', r => r.abort());
    await mockApexFeeds(p2);
    await p2.goto((process.env.PF_PREVIEW_URL || 'http://127.0.0.1:8767') + '#apex-ticket');
    await p2.waitForFunction(() => window.PFExperience?.route === 'plan' && window.PFExperience?.account === 'main' && document.querySelector('#apex-ticket')?.offsetParent, null, { timeout: 30000 });
    await p2.waitForTimeout(1200);
    assert.equal(await p2.evaluate(() => { const r = document.querySelector('#apex-ticket').getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }), true, 'ticket on screen after the deep link');
    assert.deepEqual(e2, []); await p2.close(); }
  assert.deepEqual(errors, []);
  console.log('apex-browser: adapter, action/prompt parity, review-only states, held exits and 320–1440px layouts PASS');
} finally { await browser.close(); }
