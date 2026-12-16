import {mockApexFeeds} from './apex-live-fixture.mjs';
import assert from 'node:assert/strict';

// Exercise the actual grid after a queue changes height, a fold, and a resize.
export async function runLayoutChecks({browser,base,sample,stub}){
  const ctx=await browser.newContext({viewport:{width:951,height:669},serviceWorkers:'block'});
  try {
    const p=await ctx.newPage();
    await p.addInitScript(stub);
    await p.addInitScript(()=>localStorage.setItem('pf:duo-mode','standard'));
    await p.route('**/*',r=>{
      const url=r.request().url();
      if(r.request().method()!=='GET')return r.abort();
      if(/\/data\.json(?:\?|$)/.test(url))return r.fulfill({json:sample});
      return url.startsWith(base)?r.continue():r.abort();
    });
    await mockApexFeeds(p);
    await p.goto(base);
    await p.waitForFunction(()=>window.__SNAP&&window.PFExperience);
    const nav=async(route,account='main')=>{await p.evaluate(([r,a])=>PFExperience.navigate(r,{account:a}),[route,account]);await p.waitForTimeout(450);};
    const box=s=>p.locator(s+':visible').first().boundingBox();
    const follows=async(a,b)=>{
      const x=await box(a),y=await box(b),gap=y.y-x.y-x.height;
      assert.ok(Math.abs(x.x-y.x)<2&&gap>=8&&gap<=16,a+' to '+b+' gap '+gap);
    };
    await nav('today');
    await follows('.td-waiting','.td-market');
    await follows('.td-hero','.td-waiting');
    await follows('.td-holdings','.td-score');
    await follows('.td-score','.td-movers');
    assert.ok(Math.abs((await box('.td-hero')).y-(await box('.td-holdings')).y)<2,'portfolio and holdings map align at the top');
    await p.locator('.td-waiting').evaluate(e=>e.style.paddingBottom='180px');
    await p.waitForTimeout(150);
    await follows('.td-waiting','.td-market');
    await nav('risk','main');
    const risk=await box('#app [data-sec="risk"]');
    assert.ok(risk.y>=0 && risk.y<300,'section navigation lands on the heading after reflow');
    // A short Apex queue leaves room for both Overview shortcuts on the right.
    await nav('accounts','main');
    await p.locator('#ws-actions .ws-acts:not([hidden])>.ws-act').evaluateAll(rows=>rows.slice(1).forEach(e=>e.remove()));
    for(const width of [740,951,1141,1440]){
      await p.setViewportSize({width,height:800});
      await p.waitForTimeout(350);
      await follows('#ws-actions','#ws-more');
      const shortcut=await box('#ws-more'),summary=await box('#app [data-sec="snapshot"]');
      assert.ok(shortcut.x>=summary.x+summary.width,'Apex shortcuts stay right of account metrics at '+width);
      const week=await box('#ws-actions [data-apex-week]'),fold=await box('#page-portfolio>.pf-foldbar .pf-foldall');
      assert.ok(week.y>=fold.y+fold.height-1,'weekly status clears Collapse all at '+width);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    await p.setViewportSize({width:951,height:669});
    await nav('accounts','agentic');
    const balance=await box('#agentic-app>.header'),actions=await box('#ws-actions');
    assert.ok(actions.x>balance.x+balance.width && Math.abs(actions.y-balance.y)<2);
    assert.equal(await p.locator('#ws-strip:visible').count(),0,'cash shown once');
    // Reproduce the single alert in the reported layout without changing account data.
    await p.locator('#ws-actions .ws-act').evaluateAll(rows=>rows.slice(1).forEach(e=>e.style.display='none'));
    await p.waitForTimeout(200);
    const metrics='#agentic-app [data-sec="snapshot"]';
    assert.ok((await box(metrics)).y<balance.y+balance.height+80,'metrics rise below a short queue');
    await p.locator(metrics).evaluate(e=>e.style.display='none');
    await p.locator('#ws-strip').waitFor({state:'visible'});
    await p.locator(metrics).evaluate(e=>e.style.removeProperty('display'));
    await p.locator('#ws-strip').waitFor({state:'hidden'});
    await p.locator('#ws-actions .ws-act').evaluateAll(rows=>rows.forEach(e=>e.style.removeProperty('display')));
    const toggle='#page-portfolio>.pf-foldbar .pf-foldall';
    await p.locator(toggle).click();await p.waitForTimeout(300);
    await p.locator(toggle).click();await p.waitForTimeout(300);
    // v318 (Jack, Dec 11 2026: "Tiles left, Action right"): the six tiles sit right under the balance in the left column; Action Center stays beside the balance.
    {const tiles=await box('#agentic-app [data-sec="snapshot"]'),act=await box('#ws-actions');
      assert.ok(Math.abs(tiles.x-balance.x)<2 && tiles.y>=balance.y+balance.height && tiles.y<=balance.y+balance.height+16 && tiles.x+tiles.width<=act.x,'tiles under the balance, left of Action Center');
      assert.ok(Math.abs(act.y-balance.y)<2,'Action Center beside the balance after fold all');}
    await p.setViewportSize({width:390,height:844});await p.waitForTimeout(250);
    assert.equal(await p.locator('[data-stack-grid]').count(),0);
    assert.ok((await box('#ws-actions')).y>(await box('#agentic-app>.header')).y);
    await p.setViewportSize({width:951,height:669});await p.waitForTimeout(250);
    await p.evaluate(()=>PFDuo.setMode('book'));await p.waitForTimeout(450);
    assert.equal(await p.locator('[data-stack-grid]').count(),0,'Book owns the panes');
    await p.evaluate(()=>PFDuo.setMode('standard'));await nav('today');
    await follows('.td-waiting','.td-market');
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }finally{await ctx.close();}
}
