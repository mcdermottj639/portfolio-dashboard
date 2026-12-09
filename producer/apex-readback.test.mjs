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
