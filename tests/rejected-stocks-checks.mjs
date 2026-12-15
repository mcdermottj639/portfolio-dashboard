import assert from 'node:assert/strict';
import {archive, mockApexFeeds} from './apex-live-fixture.mjs';

export async function checkRejectedStocks(page, out, engine) {
  const first = '2026-11-30', second = '2026-12-07';
  const pick = (sym, gate) => ({sym, gate, status:'entered'});
  const mark = (sym, horizon, alpha) => ({asOf:first, sym, horizon, ret:1, alpha});
  const arm = (n, avgAlpha) => ({entered:n, horizons:{5:{n, avgAlpha}, 30:{n, avgAlpha:91}}});
  const picks = [{sym:'V29A',status:'entered',entryDate:'2026-12-01'}, {sym:'V29B',status:'entered',entryDate:'2026-12-08'}];
  const simulation = {...archive,
    cohorts:[{asOf:first,picks:[picks[0]]},{asOf:second,picks:[picks[1]]}],
    marks:[mark('V29A',5,0),{...mark('V29B',5,0),asOf:second}],
    shadow:{
    cohorts:[
      {asOf:first, picks:[pick('AAA','live-pick'), pick('REGN','paper-rr'), pick('BBB','live-rr')]},
      {asOf:second, picks:[pick('REGN','paper-rr')]}
    ],
    marks:[mark('AAA',5,0), mark('REGN',5,2), mark('BBB',5,-4), mark('REGN',30,91)],
    metrics:{'paper-rr':{5:{n:1,avgAlphaNet:1.8},30:{n:1,avgAlphaNet:90.8}}}
  }, evaluation:{arms:{paper:arm(2,0), live:arm(1,91), rejectedLive:arm(1,-4), rejectedPaper:arm(1,2)}}};
  await mockApexFeeds(page, undefined, simulation);
  await page.reload();
  await page.waitForFunction(()=>window.__SNAP && window.PFExperience);
  await page.evaluate(()=>PFExperience.navigate('acctresearch',{account:'main'}));
  const card = page.locator('#ll-research .ll-study');
  const heading = card.locator(':scope > summary');
  await heading.getByText('2 weeks · 2 picks').waitFor();
  assert.match(await heading.innerText(), /Rejected stocks vs SPY/i);
  await heading.click();
  const bars = card.locator('.ll-arm');
  assert.deepEqual(await bars.locator(':scope > span').allTextContents(), ['v2.9 picks','Legacy-rule rejects','Paper-test rejects']);
  assert.deepEqual(await bars.locator('.ll-num').allTextContents(), ['0.0 pts','-4.0 pts','+2.0 pts']);
  assert.deepEqual(await bars.locator('small').allTextContents(), ['2 names','1 name','1 name']);
  assert.deepEqual(await bars.locator('i').evaluateAll(nodes=>nodes.map(n=>n.style.width)), ['0%','50%','25%']);
  const group = card.locator('.ll-grp').filter({has:page.getByText('1 still waiting',{exact:true})});
  if (!await group.evaluate(e=>e.open)) await group.locator(':scope > summary').click();
  assert.match(await group.innerText(), /2 names/);
  assert.match(await group.innerText(), /REGN\s+Nov 30/);
  assert.doesNotMatch(await group.innerText(), /Dec 7|91\.0/);
  const waiting = group.locator('.ll-waiting > summary');
  await waiting.click();
  assert.match(await group.innerText(), /REGN\s+Dec 7/);
  await waiting.click();
  assert.ok(await card.getByText('How this is measured',{exact:true}).isVisible());
  for (const [width,height,mode] of [[390,844,'standard'],[951,669,'book']]) {
    await page.setViewportSize({width,height});
    await page.evaluate(m=>PFDuo.setMode(m),mode);
    for (const theme of ['light','dark']) {
      await page.evaluate(t=>PFTheme.set(t),theme);
      await page.waitForFunction(m=>document.documentElement.dataset.duoLayout===m || m==='standard',mode);
      await card.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
      await heading.click({trial:true});
      assert.ok(await bars.evaluateAll(rows=>rows.every(row=>{
        const rect=row.getBoundingClientRect();
        return rect.width>0 && rect.left>=0 && rect.right<=innerWidth+1 && row.scrollWidth<=row.clientWidth+1;
      })), engine+' '+mode+' '+theme+' bars fit');
      await card.screenshot({path:out+'/rejected-stocks-'+mode+'-'+theme+'-'+engine+'.png'});
    }
  }
  await page.evaluate(()=>PFExperience.navigate('today'));
  const scoreboard = page.locator('[data-td-scoreboard]');
  const rows = scoreboard.locator('[data-sb-row]');
  await rows.first().waitFor();
  assert.deepEqual(await rows.locator('strong').allTextContents(), ['SPY','Apex v2.9','Agentic']);
  assert.equal(await scoreboard.locator('[data-sb-row="paper"] .td-sb-val').innerText(), '+1.0%');
  for (const [width,height,mode] of [[390,844,'standard'],[951,669,'book']]) {
    await page.setViewportSize({width,height});
    await page.evaluate(m=>PFDuo.setMode(m),mode);
    for (const theme of ['light','dark']) {
      await page.evaluate(t=>PFTheme.set(t),theme);
      await scoreboard.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
      assert.ok(await rows.evaluateAll(rs=>rs.length===3 && rs.every(r=>r.clientWidth>0 && r.scrollWidth<=r.clientWidth+1)));
      await scoreboard.screenshot({path:out+'/v29-scoreboard-'+mode+'-'+theme+'-'+engine+'.png'});
    }
  }
}
