import test from 'node:test';
import assert from 'node:assert/strict';
import {current} from './price-alerts/bundle.mjs';
import * as source from './price-alerts/worker.mjs';
import * as bundle from './price-alerts/dist/worker.mjs';
import {selection,legacyPlans} from './apex-alert-fixture.mjs';

test('single-file dashboard Worker matches its source files',()=>{
  assert.ok(current(),'Rebuild using producer/price-alerts/README.md');
  assert.deepEqual(Object.keys(bundle),Object.keys(source));
  assert.deepEqual(Object.keys(bundle.default),['fetch','scheduled']);
});
test('bundled and source Workers observe identical live setups and reject legacy data',async t=>{
  const now=Date.parse('2026-12-07T14:35:00Z');
  let manifest=selection();
  const urls=[];
  t.mock.method(globalThis,'fetch',async input=>{
    const u=new URL(input);
    urls.push(u);
    if(u.hostname==='data.alpaca.markets')return Response.json({bars:{Y:[
      {t:'2026-12-07T14:34:00Z',o:101,h:101,l:99,c:99,n:2,v:10}
    ]}});
    return Response.json(manifest);
  });
  async function tick(module){
    const db=new Map();
    const storage={get:async k=>db.get(k),put:async(k,v)=>{
      for(const [key,val] of Object.entries(typeof k==='string'?{[k]:v}:k))db.set(key,structuredClone(val));
    }};
    const actor=new module.PrivateAlerts({storage},{ALPACA_KEY:'synthetic',ALPACA_SECRET:'synthetic'});
    actor.clock=()=>now;
    const res=await actor.fetch(new Request('https://private.invalid/tick',{method:'POST'}));
    return {status:res.status,db};
  }
  const expected=await tick(source);
  assert.equal(expected.status,200);
  assert.equal(expected.db.get('history')[0].strategy,'v2.9');
  assert.deepEqual(expected.db.get('last').watched,['Y']);
  assert.deepEqual(await tick(bundle),expected);
  manifest=legacyPlans();
  assert.equal((await tick(bundle)).status,503);
  assert.ok(urls.every(u=>u.hostname==='data.alpaca.markets'||u.pathname.endsWith('/data/apex-live-v29.json')));
});
