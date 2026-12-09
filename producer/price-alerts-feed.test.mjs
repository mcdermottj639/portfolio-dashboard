import {selection,instruments} from './apex-alert-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scanPrices,isWindow} from './price-alerts/feed.mjs';

const env={ALPACA_KEY:'synthetic',ALPACA_SECRET:'private-test-value'};
const now=Date.parse('2026-12-07T14:35:00Z');
const scan=selection('2026-12-07T07:00:00-05:00'),row=scan.top5[0];
const coverage={strategy:'v2.9',scan:scan.asOf,watched:['Y']};
const bar=(i,low=103,at=now)=>({t:new Date(at+(i-5)*60000).toISOString(),o:104,h:105,l:low,c:104,n:1,v:100});
const series=()=>[bar(0),bar(1),bar(2),bar(3),{...bar(4,100),c:100}];
function source({research=scan,versions=[],pages=[{bars:{Y:series()}}]}={}){
  const requests=[];
  let publication=0,market=0;
  async function fetcher(input,options){
    const url=new URL(input);
    requests.push({url,options});
    assert.equal(options.redirect,'error');
    if(url.hostname==='data.alpaca.markets'){
      assert.equal(url.pathname,'/v2/stocks/bars');
      assert.equal(options.headers['APCA-API-KEY-ID'],env.ALPACA_KEY);
      assert.equal(options.headers['APCA-API-SECRET-KEY'],env.ALPACA_SECRET);
      assert.ok(!input.includes(env.ALPACA_SECRET));
      const page=pages[market++];
      return page instanceof Response?page:Response.json(page);
    }
    assert.ok(['raw.githubusercontent.com','mcdermottj639.github.io'].includes(url.hostname));
    assert.ok(url.pathname.endsWith('/data/apex-live-v29.json'));
    assert.deepEqual(Object.keys(options.headers),['Cache-Control']);
    return Response.json(versions[publication++]??research);
  }
  return {requests,fetcher,market:()=>market};
}
const run=(opts,at=now)=>scanPrices(env,at,source(opts).fetcher);

test('one raw USD IEX request, completed session minutes only, stable cross-sender key',async()=>{
  const s=source();
  const result=await scanPrices(env,now,s.fetcher);
  const key=createHash('sha256').update(JSON.stringify([scan.asOf,'v2.9','Y','limit',100,100,90,120])).digest('hex');
  assert.deepEqual(result,{...coverage,status:'ok',events:[{key,symbol:'Y',limit:100,at:'2026-12-07T14:34:00.000Z',observed:100,kind:'review'}]});
  assert.equal(s.market(),1);
  assert.equal(s.requests.length,5);
  assert.deepEqual(Object.fromEntries(s.requests[2].url.searchParams),{
    symbols:'Y',feed:'iex',timeframe:'1Min',start:'2026-12-07T14:30:00.000Z',
    end:'2026-12-07T14:34:59.999Z',asof:'-',adjustment:'raw',currency:'USD',sort:'asc',limit:'10000'
  });
  assert.equal((await run({})).events[0].key,key);
  const changed={...scan,top5:[{...row,tp1:121}]};
  assert.notEqual((await run({research:changed})).events[0].key,key);
});

test('no network on closed dates, preopen or after catch-up, DST and early closes enforced',async()=>{
  const s=source();
  for(const stamp of ['2026-12-07T14:30Z','2026-12-25T16:00Z','2026-12-12T16:00Z',
    '2026-11-27T18:10Z','2026-12-07T21:10Z','2026-07-03T15:00Z']){
    assert.equal(isWindow(Date.parse(stamp)),false);
    assert.deepEqual(await scanPrices({},Date.parse(stamp),s.fetcher),{status:'closed',events:[]});
  }
  assert.equal(isWindow(Date.parse('2026-07-06T13:35Z')),true);
  assert.equal(isWindow(Date.parse('2026-11-27T18:05Z')),true);
  assert.throws(()=>isWindow(Date.parse('2030-12-02T16:00Z')));
  assert.equal(s.requests.length,0);
});

test('replays touches after close with actual minute and original price, as review only',async()=>{
  const close=Date.parse('2026-11-27T18:00Z');
  const research=selection('2026-11-23T12:00:00Z');
  const s=source({research,pages:[{bars:{Y:[bar(4,97,close)]}}]});
  const result=await scanPrices(env,close+300000,s.fetcher);
  assert.equal(result.status,'partial');
  assert.equal(result.events[0].kind,'review');
  assert.equal(result.events[0].at,'2026-11-27T17:59:00.000Z');
  assert.equal(result.events[0].observed,97);
  assert.equal(s.requests[2].url.searchParams.get('end'),'2026-11-27T17:59:59.999Z');
});

test('no price alert for withdrawn names or unverified breakouts',async()=>{
  for(const research of [
    {...scan,targets:{},top5:[],checks:{}},{...scan,withdrawn:['Y']},
    {...scan,top5:[{...row,setup:'A',orderType:'stop_limit',trigger:null}]}
  ]){
    const s=source({research});
    assert.deepEqual(await scanPrices({},now,s.fetcher),{...coverage,watched:[],status:'empty',events:[]});
    assert.equal(s.market(),0);
  }
  await assert.rejects(run({},Date.parse('2026-12-14T14:35Z')));
});

test('unknown availability on a plain limit is price review only',async()=>{
  assert.equal((await run({research:{...scan,checks:{}}})).events[0].kind,'review');
});

test('changed scan, mismatched publications, unsupported terms or ambiguous rows block delivery',async()=>{
  const newer={...scan,targets:{}};
  for(const opts of [
    {research:{...scan,rulesVersion:'retired'}},{research:{...scan,kind:'paper'}},
    {research:{...scan,targets:{IREN:20},top5:[{...row,sym:'IREN'}],checks:{}}},
    {research:{...scan,checks:instruments(scan)}},
    {versions:[scan,newer]},{versions:[scan,scan,newer,newer]},
    {research:{...scan,top5:[row,row]}},{research:{...scan,asOf:'2026-12-07T15:01Z'}},
    ...[{picked:false},{tradable:false},{withdrawn:true},{invalidated:true},{firstRecommendedAt:'2026-11-23T12:00Z'},{orderType:'market'},{stop:100},{limit:115},{maxPx:99},{stopBasis:"Jack's open stop"}]
      .map(change=>({research:{...scan,top5:[{...row,...change}]}}))
  ])await assert.rejects(run(opts),/Price coverage unavailable/);
});

test('skip the partial minute of a mid-session publication',async()=>{
  const s=source({research:selection('2026-12-07T14:33:01Z'),pages:[{bars:{Y:[bar(4,99)]}}]});
  assert.equal((await scanPrices(env,now,s.fetcher)).events.length,1);
  assert.equal(s.requests[2].url.searchParams.get('start'),'2026-12-07T14:34:00.000Z');
});

test('record observed touches even on gaps, sharp declines, later exits and rebounds, review only',async()=>{
  for(const bars of [[bar(1,97)], [...series().slice(0,4),bar(4,87)],
    [bar(0,100),...series().slice(1,4),bar(4)], [...series().slice(0,4),{...bar(4,100),h:121,c:100}]]){
    const {events}=await run({pages:[{bars:{Y:bars}}]});
    assert.equal(events.length,1);
    assert.equal(events[0].kind,'review');
  }
  assert.deepEqual(await run({pages:[{bars:{}}]}),{...coverage,status:'partial',events:[]});
  const late=await run({pages:[{bars:{Y:series()}}]},now+600000);
  assert.equal(late.events[0].kind,'review');
});

test('batch active names, consume pagination, flag missing symbols',async()=>{
  const research={...scan,targets:{Y:10,Z:10},top5:[row,{...row,sym:'Z'}]};
  const s=source({research,pages:[{bars:{Y:series().slice(0,2)},next_page_token:'page-2'},
    {bars:{Y:series().slice(2)},next_page_token:null}]});
  const result=await scanPrices(env,now,s.fetcher);
  assert.equal(s.requests[2].url.searchParams.get('symbols'),'Y,Z');
  assert.equal(s.requests[3].url.searchParams.get('page_token'),'page-2');
  assert.equal(result.status,'partial');
  assert.equal(result.events.length,1);
});

test('malformed, overlapping, future, pre-open or untrusted data cannot manufacture a hit',async()=>{
  for(const bars of [[bar(4),bar(4,100)],[bar(5,100)],[bar(-1,100)],
    ...[{t:'2026-12-07T14:34:01Z'},{v:0},{l:0},{h:99},{n:null},{o:120}].map(change=>[{...bar(4,100),...change}])]){
    await assert.rejects(run({pages:[{bars:{Y:bars}}]}));
  }
  await assert.rejects(run({pages:[{bars:{X:series()}}]}));
  const page={bars:{},next_page_token:'same'};
  await assert.rejects(run({pages:[page,page]}));
});

test('no paid fallback, credential forwarding, leaked exception text or retries on failures',async()=>{
  const s=source({pages:[new Response('private-test-value',{status:403})]});
  await assert.rejects(scanPrices(env,now,s.fetcher),e=>e.message==='Price coverage unavailable');
  assert.equal(s.market(),1);
  await assert.rejects(scanPrices({},now,source().fetcher));
  await assert.rejects(scanPrices(env,now,()=>{throw Error(env.ALPACA_SECRET);}),e=>e.message==='Price coverage unavailable');
});
test('a new in-range close can wake independently of an old touch, never on replay alone',async()=>{
  const read=async bars=>scanPrices({...env,REVIEW_MODE:'live'},now,source({pages:[{bars:{Y:bars}}]}).fetcher);
  const bars=series();bars[0].l=99;
  const x=await read(bars);
  assert.equal(x.events[0].observed,99);
  assert.equal(x.reviewAt,now-60000);
  bars[4].c=104;
  assert.equal((await read(bars)).reviewAt,undefined);
  assert.equal((await read([{...bars[0],c:99}])).reviewAt,undefined);
});
