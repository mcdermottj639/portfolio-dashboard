const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
function worker(){
  const calls=[],handlers={},scope='https://example.org/portfolio-dashboard/';
  const self={registration:{scope,showNotification:async(title,opts)=>calls.push({title,...opts})},
    clients:{openWindow:async url=>calls.push({url})},addEventListener:(name,fn)=>handlers[name]=fn};
  vm.runInNewContext(fs.readFileSync('sw.js','utf8'),{self,URL});
  async function send(p){let done;handlers.push({data:{json:()=>p},waitUntil:v=>{done=v;}});await done;}
  return {send,handlers,calls,scope};
}
test('price pushes use fixed private templates and distinct tags, never remote links',async()=>{
  const {send,calls,handlers,scope}=worker();
  const extra={symbol:'PRIVATE',message:'PRIVATE',url:'https://invalid.example'};
  for(const type of ['touch','test'])await send({type,id:'12345678',...extra});
  assert.equal(calls.length,2);
  assert.match(calls[0].body,/unverified/);
  assert.match(calls[1].body,/test/);
  assert.notEqual(calls[0].tag,calls[1].tag);
  assert.doesNotMatch(JSON.stringify(calls),/PRIVATE|invalid.example/);
  let closed=false;
  handlers.notificationclick({notification:{close:()=>{closed=true;},data:extra},waitUntil:()=>{}});
  assert.ok(closed);
  assert.equal(calls[2].url,scope+'?price-alert=1#apex-ticket');
});
test('unknown or malformed notifications are discarded',async()=>{
  const {send,calls}=worker();
  for(const p of [null,{}, {type:'order',id:'12345678'},{type:'test',id:'../malformed'},{type:'touch',id:'a'.repeat(129)}])await send(p);
  assert.equal(calls.length,0);
});
