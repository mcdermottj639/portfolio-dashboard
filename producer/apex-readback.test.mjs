import test from 'node:test';
import assert from 'node:assert/strict';
import {poll} from './apex-readback.mjs';
test('wait for deployment, match exact shares, reject late or mismatched evidence',async()=>{
  let now=0,n=0;
  const c={symbol:'Y',qty:7,key:'test',until:new Date(12000).toISOString()};
  const batch={generatedAt:new Date(0).toISOString(),candidates:[c]};
  const opts={clock:()=>now,wait:async ms=>{now+=ms;},verify:async(b,k,terms)=>{
    terms({...c});if(!n++)throw Error('old publication');
    return {servedHash:'a',mainHash:'a',generatedAt:b.generatedAt};
  }};
  const r=await poll(batch,opts);
  assert.equal(r.tickets[0].qty,7);assert.equal(r.tickets[0].secondsLeft,7);
  const original=opts.verify;
  opts.verify=(b,k,cb)=>original(b,k,t=>cb({...t,qty:8}));
  assert.deepEqual((await poll(batch,opts)).tickets,[]);
  now=0;opts.verify=async(...args)=>{now=12000;return original(...args);};
  assert.deepEqual((await poll(batch,opts)).tickets,[]);
  assert.equal((await poll({candidates:[]},opts)).state,'no-candidates');
});
test('share a publication across tickets, wait through slow deployment and distinguish denied access',async()=>{
  let now=0,reads=0;
  const batch={generatedAt:new Date(0).toISOString(),candidates:['X','Y'].map(symbol=>({symbol,key:symbol,qty:2,until:new Date(180000).toISOString()}))};
  const opts={clock:()=>now,wait:async ms=>{now+=ms;},reader:async()=>{
    reads++;
    if(now<100000)throw Error('deployment-lag');
    return async(b,k,terms)=>{terms(b.candidates.find(c=>c.key===k));return {mainHash:'x',servedHash:'x',generatedAt:b.generatedAt};};
  }};
  assert.equal((await poll(batch,opts)).tickets.length,2);
  assert.equal(reads,21);
  opts.reader=async()=>{throw Error('pages-access');};
  assert.equal((await poll(batch,opts)).reason,'pages-access');
});

test('empty ticket batch still checks ordinary publication, retrying deployment lag independently',async()=>{
  const generatedAt='2026-12-14T21:41:00.000Z',servedHash='a'.repeat(64);
  let now=Date.parse(generatedAt)+310000,reads=0;
  const result=await poll({generatedAt,candidates:[]},{
    reader:async()=>assert.fail('research not needed'),
    snapshotReader:async stamp=>{
      reads++;
      assert.equal(stamp,generatedAt);
      if(reads<3)throw Error('deployment-lag');
      return {generatedAt,servedHash,private:'must never copy this'};
    },
    clock:()=>now,wait:async ms=>{assert.equal(ms,30000);now+=ms;}
  });
  assert.equal(reads,3);
  assert.deepEqual(result,{state:'no-candidates',tickets:[],snapshot:{state:'matched',checkedAt:new Date(now).toISOString(),generatedAt,servedHash}});
});

test('empty batch distinguishes terminal failures from bounded Pages lag and redacts private errors',async()=>{
  const generatedAt='2026-12-14T21:41:00.000Z';
  for(const [message,reason,max] of [['setup','setup',1],['pages-access','pages-access',1],
    ['main-mismatch','main-mismatch',1],['deployment-lag','deployment-lag',6],['secret detail','publication-unavailable',6]]){
    let attempts=0;
    const result=await poll({generatedAt,candidates:[]},{
      snapshotReader:async()=>{attempts++;throw Error(message);},wait:async()=>{}
    });
    assert.equal(attempts,max);
    assert.deepEqual(result,{state:'no-candidates',tickets:[],snapshot:{state:'unverified',reason}});
  }
});

test('expired or unavailable ticket evidence cannot authorize, suppress or extend ordinary readback',async()=>{
  const generatedAt=new Date(0).toISOString(),servedHash='a'.repeat(64);
  for(const until of [0,2000]){
    let now=0;
    const result=await poll({generatedAt,candidates:[{until:new Date(until).toISOString()}]},{
      clock:()=>now,wait:async ms=>{now+=ms;},reader:async()=>{throw Error('pages-unavailable');},
      snapshotReader:async()=>({generatedAt,servedHash})
    });
    assert.equal(result.state,'unverified-or-expired');
    assert.equal(result.snapshot.state,'matched');
    assert.deepEqual(result.tickets,[]);
  }
});

test('missing research stops the ticket path while a new head or Pages denial forbids retries',async()=>{
  const generatedAt=new Date(0).toISOString(),servedHash='a'.repeat(64);
  const batch={generatedAt,candidates:[{until:new Date(45000).toISOString()}]};
  for(const reason of ['research-mismatch','main-mismatch','pages-access']){
    let reads=0,snapshots=0;
    const result=await poll(batch,{clock:()=>0,wait:async()=>assert.fail('terminal'),
      reader:async()=>{reads++; throw Error(reason);},
      snapshotReader:async()=>{snapshots++;return {generatedAt,servedHash};}
    });
    assert.equal(reads,1);
    assert.equal(result.reason,reason);
    assert.deepEqual(result.tickets,[]);
    assert.equal(snapshots,reason==='research-mismatch'?1:0);
    assert.equal(result.snapshot.state,snapshots?'matched':'unverified');
  }
});

test('a remote head change during verification invalidates even an earlier match in the batch',async()=>{
  const generatedAt=new Date(0).toISOString(),servedHash='a'.repeat(64);
  const batch={generatedAt,candidates:['X','Y'].map(symbol=>({symbol,key:symbol,qty:1,until:new Date(45000).toISOString()}))};
  const result=await poll(batch,{clock:()=>0,wait:async()=>assert.fail('terminal'),
    verify:async(b,k,terms)=>{
      if(k==='Y')throw Error('main-mismatch');
      terms(b.candidates[0]);
      return {generatedAt,servedHash,mainHash:servedHash};
    }
  });
  assert.equal(result.reason,'main-mismatch');
  assert.deepEqual(result.tickets,[]);
  assert.equal(result.snapshot.state,'unverified');
});
