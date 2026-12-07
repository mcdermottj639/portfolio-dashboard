import test from 'node:test';
import assert from 'node:assert/strict';
import {wake} from './apex-watch-claude.mjs';
const now=Date.parse('2026-12-07T16:00:00Z');
const request={schema:1,id:'bd87c109-e96f-41e5-903a-a21d18d89b67',symbols:['TEST'],expiresAt:'2026-12-07T16:03:00Z'};
test('only a confirmed new private refresh session acknowledges a wake',async()=>{
  let calls=0;
  const result=await wake(request,'trig_Example','fake',async(url,opts)=>{
    calls++;
    assert.equal(url,'https://api.anthropic.com/v1/claude_code/routines/trig_Example/fire');
    assert.equal(opts.body,'{}');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers.Authorization,'Bearer fake');
    return Response.json({type:'routine_fire',claude_code_session_id:'session_example'});
  },now);
  assert.equal(calls,1);
  assert.deepEqual(result,{id:request.id,accepted:true});
});
test('no request outside the session, after expiry, or to an arbitrary destination',async()=>{
  let calls=0;
  const post=async()=>{calls++;};
  for(const [task,clock] of [['trig_bad/other',now],['trig_X',now+180000],['trig_X',Date.parse('2026-12-07T21:00Z')]]){
    await assert.rejects(wake({...request,expiresAt:new Date(clock===now+180000?clock:clock+120000).toISOString()},task,'fake',post,clock));
  }
  assert.equal(calls,0);
});
test('errors, ambiguous timeouts and incomplete receipts never retry or acknowledge',async()=>{
  for(const result of [null,Response.json({}, {status:401}),Response.json({type:'routine_fire'})]){
    let calls=0;
    await assert.rejects(wake(request,'trig_X','fake',async()=>{calls++;if(!result)throw Error();return result;},now));
    assert.equal(calls,1);
  }
});
