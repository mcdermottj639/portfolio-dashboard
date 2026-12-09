import test from 'node:test';
import assert from 'node:assert/strict';
import {requestReview} from './price-alerts/wake.mjs';
test('only an opted-in, timely, bounded wake may call the fixed host with an empty body',async()=>{
  const db=new Map(),store={get:k=>db.get(k),put:(k,v)=>db.set(k,v)};
  const env={REVIEW_MODE:'live',REVIEW_TASK:'trig_example',REVIEW_TOKEN:'synthetic'};
  let calls=0;
  const post=async(url,init)=>{
    calls++;
    assert.equal(url,'https://api.anthropic.com/v1/claude_code/routines/trig_example/fire');
    assert.equal(init.redirect,'error');assert.equal(init.body,'{}');
    return Response.json({type:'routine_fire',claude_code_session_id:'session_test'});
  };
  const now=Date.parse('2026-12-07T15:00Z');
  for(const change of [{REVIEW_MODE:'off'},{REVIEW_TASK:'../other'},{PRICE_DISABLED:'1'}])
    await requestReview(store,{...env,...change},now,now,post);
  for(const delta of [-1,300000])await requestReview(store,env,now-delta,now,post);
  await requestReview(store,env,now+2100000,now+2100000,post);
  assert.equal(calls,0);
  for(let i=0;i<2;i++)await requestReview(store,env,now-60000,now,post);
  assert.equal(calls,1);assert.equal(db.get('reviewWake').result,'accepted');
  await requestReview(store,env,now+3600000,now+3600000,async()=>{throw Error();});
  await requestReview(store,env,now+7200000,now+7200000,post);
  assert.equal(calls,1);assert.equal(db.get('reviewWake').result,'uncertain');
});
