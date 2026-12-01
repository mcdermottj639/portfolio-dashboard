// v277 (2026-12-01): Daily Picks "Live price" / RSI read only quotes and bars from THIS snapshot's run.
// Dec 1 9:25 AM the Screens page showed MS $184.30 (pre-market $173.70): a carried-forward quote for a
// name new to the list. These checks run the page's own helpers from index.html in a VM.
const test=require('node:test'), assert=require('node:assert'), fs=require('node:fs'), vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
function load(data){
  const ctx={window:{__DATA:data}, console};
  vm.createContext(ctx);
  const a=html.indexOf('function calcRSI('), b=html.indexOf('\n}',a)+2;
  assert.ok(a>0,'calcRSI present'); vm.runInContext(html.slice(a,b),ctx);
  const r=html.indexOf('function rsiFromHist('); vm.runInContext(html.slice(r,html.indexOf('\n}',r)+2),ctx);
  const s=html.indexOf('function pickQuoteFresh('), e=html.indexOf('async function fetchPicksLive(');
  assert.ok(s>0&&e>s,'freshness helpers sit right before fetchPicksLive'); vm.runInContext(html.slice(s,e),ctx);
  return ctx;
}
const GEN='2026-12-01T13:39:00.000Z';
test('only quotes stamped by this run are live', ()=>{
  const c=load({generatedAt:GEN, quotes:{
    BAC:{last_trade_price:'52.1',_fetchedAt:GEN},
    MS:{last_trade_price:'184.30',_fetchedAt:'2026-11-20T21:35:00.000Z'},   // carried forward for days
    GS:{last_trade_price:'906.38'},                                         // no stamp, no updated_at
  }});
  const live=c.pickFreshLive({BAC:{price:52.1},MS:{price:184.3},GS:{price:906.38}});
  assert.deepStrictEqual(Object.keys(live),['BAC']);
});
test('a pre-stamp snapshot trusts the broker updated_at only within 18 h', ()=>{
  const c=load({generatedAt:GEN, quotes:{
    BAC:{last_trade_price:'52.1',updated_at:'2026-12-01T13:30:00Z'},
    CRM:{last_trade_price:'216.07',updated_at:'2026-11-24T21:00:00Z'},
  }});
  assert.strictEqual(c.pickQuoteFresh('BAC'),true);
  assert.strictEqual(c.pickQuoteFresh('CRM'),false);
});
test('RSI needs a current series and never uses a bar spliced from a stale quote', ()=>{
  const day=(n)=>new Date(Date.UTC(2026,9,1)+n*864e5).toISOString().slice(0,10);
  const ser=(len,last,stalePx)=>{ const o=[]; for(let i=0;i<len;i++) o.push({t:day(i),c:100+Math.sin(i)*3}); if(stalePx) o.push({t:'2026-12-01',c:stalePx,live:true}); return o; };
  const spyLast=day(59);
  const c=load({generatedAt:GEN, hist:{day:{SPY:[{begins_at:spyLast+'T00:00:00Z',close_price:'600'}]}}, quotes:{
    AAA:{last_trade_price:'101',_fetchedAt:GEN}, OLD:{last_trade_price:'300'}, BBB:{last_trade_price:'300'} }});
  const h={AAA:ser(60,null,101), OLD:ser(40,null,300), BBB:ser(60,null,300)};
  const r=c.pickFreshRSI(h,['AAA','OLD','BBB']);
  assert.ok(r.AAA!=null,'current series with a fresh quote gets an RSI');
  assert.strictEqual(r.OLD,undefined,'series ending weeks before SPY: no live RSI (scan RSI shows)');
  assert.ok(r.BBB!=null,'current bars still give an RSI');
  const withStale=c.rsiFromHist({BBB:h.BBB},['BBB']).BBB;
  assert.notStrictEqual(r.BBB,withStale,'the bar spliced from the stale $300 quote is dropped');
});
test('the table re-applies live prices after every re-render', ()=>{
  const a=html.indexOf('function renderPicksTable('), b=html.indexOf('function updatePicksPrices(');
  assert.ok(/updatePicksPrices\(\);/.test(html.slice(a,b)));
});
