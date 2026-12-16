import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { publicPerformance } from './perf-public.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const fn = html.slice(html.indexOf('function recordedAccountReturn('), html.indexOf('function agCorrectnessCard('));
const dashboard = runInNewContext(fn+'\nrecordedAccountReturn');
const generatedAt = '2026-12-16T21:10:00.000Z';
function sample() {
  const account = { asOf: generatedAt, positions: [{ symbol:'SECRET', qty:710 }], buyingPower:7193,
    equityHistory: [
      {t:'2026-11-16',equity:100,cumFlow:0},
      {t:'2026-12-09',equity:100,cumFlow:0},
      {t:'2026-12-10',equity:205,cumFlow:100},
      {t:'2026-12-16',equity:207.17,cumFlow:100}
    ] };
  return {generatedAt, main:account, agentic:structuredClone(account), ira:account,
    refreshInputs:{agenticValuation:true}, hist:{day:{
      SPY:[{t:'2026-12-09',c:100},{begins_at:'2026-12-16T00:00:00Z',close_price:'98.75'}],
      QQQ:[{t:'2026-12-09',c:321},{t:'2026-12-16',c:321}]
    }}};
}
test('cash-flow-adjusted percentages match dashboard and include only the four series', () => {
  const data=sample(), out=publicPerformance(data);
  const actual=dashboard(data.main.equityHistory,'2026-12-09','2026-12-16');
  assert.equal(out.accounts.apex.ret['1W'], +actual.returnPct.toFixed(2));
  assert.deepEqual(out.accounts.apex.ret,{'1W':6.11,'1M':6.11,YTD:null,'12M':null});
  assert.deepEqual(out.accounts.agentic.ret,out.accounts.apex.ret);
  assert.equal(out.bench.SPY.ret['1W'],-1.25);
  assert.equal(out.bench.QQQ.ret['1W'],0); // measured flat
  assert.deepEqual(Object.keys(out.accounts),['apex','agentic']);
  assert.doesNotMatch(JSON.stringify(out),/SECRET|7193|equity|qty|buyingPower|positions|ira/i);
  assert.ok(Buffer.byteLength(JSON.stringify(out)) < 512000);
});
test('carried, stale, partial or ambiguous sources cannot impersonate fresh returns', () => {
  for (const mutate of [
    d => d.main.positionsCarried=true,
    d => d.main.asOf='2026-12-14T18:01:00.000Z',
    d => d.main.equityHistory.pop(),
    d => d.main.equityHistory[2].cumFlow=null,
    d => d.main.equityHistory[2].basisShift=true,
    d => d.main.equityHistory.push(d.main.equityHistory[1])
  ]) {
    const d=sample(); mutate(d); d.refreshInputs.agenticValuation=false;
    d.hist.day.SPY.pop(); d.hist.day.QQQ.push({t:'2026-12-16',c:999});
    const out=publicPerformance(d);
    for (const row of [...Object.values(out.accounts),...Object.values(out.bench)])
      assert.equal(row.ret['1W'],null);
  }
});
test('only same-run regular-session quotes can extend a benchmark intraday', () => {
  const d=sample(); d.generatedAt='2026-12-16T16:00:00.000Z';
  const q={_fetchedAt:d.generatedAt, last_trade_at:'2026-12-16T15:59:58Z',last_trade_price:'101'};
  d.quotes={SPY:q};
  assert.equal(publicPerformance(d).bench.SPY.ret['1W'],1);
  q.stale=true;
  assert.equal(publicPerformance(d).bench.SPY.ret['1W'],null);
});
