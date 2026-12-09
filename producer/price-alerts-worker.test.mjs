import test from 'node:test';
import assert from 'node:assert/strict';
import {createECDH,randomBytes} from 'node:crypto';
import worker,{PrivateAlerts} from './price-alerts/worker.mjs';

const origin='https://mcdermottj639.github.io';
const start=Date.parse('2026-12-07T14:35:00Z');
const cut='2026-12-07T15:00:00Z';
const random=()=>randomBytes(32).toString('base64url');
function subscription(){
  return {endpoint:'https://web.push.apple.com/opaque',keys:{auth:randomBytes(16).toString('base64url'),
    p256dh:createECDH('prime256v1').generateKeys().toString('base64url')}};
}
function fixture(){
  const db=new Map(),sent=[];
  const storage={get:async k=>structuredClone(db.get(k)),put:async(k,v)=>{
    for(const [name,data] of Object.entries(typeof k==='string'?{[k]:v}:k))db.set(name,structuredClone(data));
  }};
  const f={now:start,db,sent,events:[],env:{PAIR_CODE:random()},status:201};
  f.restart=()=>{
    const a=f.actor=new PrivateAlerts({storage},f.env);
    a.clock=()=>f.now;
    a.scan=async()=>({strategy:'v2.9',scan:'2026-12-07T13:00:00Z',watched:['Y'],status:'ok',events:f.events});
    a.send=async(_,message)=>{sent.push(message);if(!f.status)throw Error();return f.status;};
  };
  f.restart();
  f.env.ALERTS={idFromName:()=>1,get:()=>({fetch:req=>f.actor.fetch(req)})};
  f.call=(path,obj={},token=f.token,from=origin)=>worker.fetch(new Request('https://example.workers.dev/'+path,{
    method:'POST',headers:{Origin:from,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(obj)
  }),f.env);
  f.pair=async()=>{
    const r=await f.call('pair',{code:f.env.PAIR_CODE});
    assert.equal(r.status,200);
    const p=await r.json();
    assert.equal(p.publicKey.length,87);
    f.token=p.token;
    assert.equal((await f.call('subscribe',{subscription:subscription()})).status,200);
  };
  f.confirm=async()=>{
    assert.equal((await f.call('test')).status,200);
    assert.equal((await f.call('confirm',{id:sent.at(-1).id})).status,200);
  };
  f.tick=()=>f.actor.fetch(new Request('https://private.invalid/tick',{method:'POST'}));
  f.event=(key='a',at=f.now)=>({key:key.repeat(64),symbol:'Y',limit:100,at:new Date(at).toISOString(),kind:'review'});
  return f;
}
test('single use pairing, origin and device checks, rotation and revocation',async()=>{
  const f=fixture();
  assert.equal((await f.call('tick')).status,403);
  assert.equal((await f.call('pair',{code:f.env.PAIR_CODE},null,'https://other.example')).status,403);
  assert.equal((await f.call('pair',{code:random()})).status,403);
  await f.pair();
  assert.equal((await f.call('pair',{code:f.env.PAIR_CODE})).status,409);
  const old=f.token; f.env.PAIR_CODE=random(); await f.pair();
  assert.equal((await f.call('events',{},old)).status,403);
  assert.equal((await f.call('subscribe',{subscription:{endpoint:'https://other.example'}})).status,400);
  assert.equal((await f.call('unsubscribe')).status,200);
  assert.equal((await f.call('status')).status,403);
});
test('receipt and explicit later cutover required, shadow events never replay',async()=>{
  const f=fixture();await f.pair();
  assert.equal((await f.call('test')).status,200);
  assert.equal((await f.call('test')).status,429);
  assert.equal((await f.call('confirm',{id:random()})).status,409);
  f.events=[f.event()]; await f.tick();
  assert.equal(f.sent.length,1);
  assert.equal((await f.call('confirm',{id:f.sent[0].id})).status,200);
  assert.equal((await (await f.call('status')).json()).mode,'shadow');
  f.env.PRICE_OWNER_FROM=cut;
  f.now=Date.parse(cut)+300000;
  f.events.push(f.event('b',start),f.event('c'));
  await Promise.all([f.tick(),f.tick()]);
  f.restart();f.now+=300000;await f.tick();
  assert.deepEqual(f.sent.map(x=>x.type),['test','touch']);
  assert.deepEqual(Object.keys(f.sent[1]).sort(),['id','type']);
  const inbox=await (await f.call('events')).json();
  assert.equal(inbox.events[0].strategy,'v2.9');
  assert.equal(inbox.events.length,3);assert.equal(inbox.events[0].key,undefined);
  assert.equal((await (await f.call('status')).json()).mode,'live');
});
test('ambiguous push remains reserved after restart and expired endpoints stop sending',async()=>{
  for(const status of [null,410]){
    const f=fixture();await f.pair();await f.confirm();
    f.env.PRICE_OWNER_FROM=cut;f.now=Date.parse(cut)+300000;f.status=status;f.events=[f.event()];
    assert.equal((await f.tick()).status,503);
    f.restart();f.now+=300000;await f.tick();
    assert.equal(f.sent.length,2);
    const s=await (await f.call('status')).json();
    assert.equal(s.health,status?'expired':'uncertain');
    if(status)assert.equal(s.subscribed,false);
  }
});
test('unknown feed and disabled or unconfirmed devices never issue a price push',async()=>{
  const f=fixture();await f.pair();f.env.PRICE_OWNER_FROM=cut;f.now=Date.parse(cut)+300000;
  f.events=[f.event()];await f.tick();
  f.now+=300000;f.actor.scan=async()=>{throw Error('private');};
  const r=await f.tick();assert.equal(r.status,503);assert.doesNotMatch(await r.text(),/private/);
  assert.equal((await (await f.call('status')).json()).health,'gap');
  f.env.PRICE_DISABLED='1';
  assert.equal((await f.call('test')).status,409);
  assert.equal(f.sent.length,0);
});
test('previous sender suppressions persist and live retesting cannot revoke commissioning',async()=>{
  const f=fixture();await f.pair();await f.confirm();
  f.env.PRICE_OWNER_FROM=cut;f.now=Date.parse(cut)+300000;
  f.events=[{...f.event(),observed:99.7}];f.env.PRICE_SUPPRESS=f.events[0].key;
  assert.equal((await f.call('test')).status,409);
  assert.equal((await (await f.call('status')).json()).mode,'live');
  await f.tick();delete f.env.PRICE_SUPPRESS;f.now+=300000;await f.tick();
  assert.equal(f.sent.length,1);
  assert.equal((await (await f.call('events')).json()).events[0].observed,99.7);
});

test('an upgrade cannot certify a legacy check or send from an unversioned feed',async()=>{
  const f=fixture();await f.pair();await f.confirm();
  f.db.set('last',{at:new Date(start).toISOString(),health:'ok'});
  const status=async()=>await (await f.call('status')).json();
  const before=await status();
  assert.equal(before.strategy,'v2.9');
  assert.equal(before.checkedStrategy,null);
  assert.deepEqual(before.watched,[]);
  f.env.PRICE_OWNER_FROM=cut;f.now=Date.parse(cut)+300000;
  f.actor.scan=async()=>({status:'ok',events:[f.event()]});
  assert.equal((await f.tick()).status,503);
  assert.equal(f.sent.length,1);
  assert.equal((await status()).checkedStrategy,null);
  f.restart();f.now+=300000;await f.tick();
  const after=await status();
  assert.equal(after.checkedStrategy,'v2.9');
  assert.equal(after.lastScan,'2026-12-07T13:00:00Z');
  assert.deepEqual(after.watched,['Y']);
});
test('a previously observed price can wake a review without repeating a notification',async t=>{
  const f=fixture();await f.pair();await f.confirm();
  f.now=Date.parse(cut);f.events=[f.event()];
  await f.tick();
  const sent=f.sent.length;
  let wakes=0;
  t.mock.method(globalThis,'fetch',async()=>{wakes++;return Response.json({type:'routine_fire',claude_code_session_id:'session_example'});});
  Object.assign(f.env,{REVIEW_MODE:'live',REVIEW_TASK:'trig_example',REVIEW_TOKEN:'synthetic'});
  const scan=f.actor.scan;
  f.actor.scan=async()=>({...await scan(),reviewAt:f.now-60000});
  f.now+=300000;await f.tick();
  f.now+=300000;await f.tick();
  assert.equal(wakes,1);assert.equal(f.sent.length,sent);
});
