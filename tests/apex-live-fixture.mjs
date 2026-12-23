// Browser tests, including production smoke runs, must never mix the sample
// account with real picks. Keep the two sources visibly distinct so a fallback
// to legacy entries cannot accidentally satisfy an assertion about MSFT.
import {readFileSync} from 'node:fs';
import Apex from '../ui/apex.js';

function thisWeek() {
  const date=Apex.researchStatus({rulesVersion:'v2.9'}).dueDate;
  // 05:00 UTC is already the week's first day in New York all year. During the
  // first daylight-saving hour use the current instant instead of a future stamp.
  return new Date(Math.min(Date.now(),Date.parse(date+'T05:00:00Z'))).toISOString();
}

export function liveFixture({asOf = thisWeek(), sym = 'MSFT',
  limit = 420, stop = 380, tp1 = 500} = {}) {
  return {
    schema:1,kind:'apex-live',rulesVersion:'v2.9',sourceVersion:'v2.9-paper-1',asOf,
    universeCount:2,gatedCount:1,targets:{[sym]:20},
    top5:[{sym,name:'Synthetic '+sym,setup:'B',sector:'Energy',theme:'Energy',composite:8,
      entry:limit,limit,trigger:limit,stop,tp1,atr:(limit-stop)/2,stopBasis:'entry - 2xATR',
      orderType:'limit',earningsDate:null,firstRecommendedAt:asOf,why:'Synthetic entry research',picked:true}],
    checks:{},withdrawn:[]
  };
}

export function legacyFixture(heldLevels=[{sym:'AAPL',stop:170,tp1:230,why:'Synthetic held-name evidence'}]) {
  return {asOf:new Date().toISOString(),rulesVersion:'v2.8',targets:{OLD:20},
    top5:[{sym:'OLD',limit:100,trigger:100,stop:90,tp1:120,orderType:'limit',tradable:true,picked:true}],
    heldLevels};
}

// Pin simulation data in smoke runs too. The dedicated simulation view test
// passes the current committed document explicitly for its data-driven checks.
export const archive=JSON.parse(readFileSync(new URL('./fixtures/apex-paper-v29-2026-11-30.json',import.meta.url),'utf8'));

export async function mockApexFeeds(page, heldLevels, simulation=archive) {
  await page.route(/\/data\/apex-paper-v29\.json(?:\?.*)?$/,r=>r.fulfill({json:simulation}));
  const live=liveFixture(), legacy=legacyFixture(heldLevels);
  await page.route(/\/data\/apex-live-v29\.json(?:\?.*)?$/,r=>r.fulfill({json:live}));
  await page.route(/\/data\/apex-targets\.json(?:\?.*)?$/,r=>r.fulfill({json:legacy}));
}

// For tests of real-account gates only. Execute inside the synthetic browser.
// Keep the private broker and whole-book evidence out of both public feeds.
export function approveSyntheticY(scan) {
  const now=window.__DATA.generatedAt, orders={asOf:now,bySym:{}};
  window.__DATA.main={...window.__DATA.main,asOf:now,positionsCarried:false,openOrders:orders,placedBuys:orders,
    apexLiveChecks:{Y:{source:'Robinhood',scan:scan.asOf,tradable:true,tradableAt:now}},
    apexChecks:{Y:{...scan.top5[0],book:'Apex',symbol:'Y',scan:scan.asOf,version:scan.rulesVersion,qty:20,ask:100,
      checkedAt:now,accountAt:now,ordersAt:now,askAt:now,...Object.fromEntries(ApexReview.checks.map(k=>[k,true]))}}};
}
