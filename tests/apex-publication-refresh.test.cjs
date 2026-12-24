const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm');
const html=require('node:fs').readFileSync('index.html','utf8');
const code=html.slice(html.indexOf('function watchPublishedAccount('),html.indexOf('// SW: register, then actively'));
function setup({newer=false,store={}}={}){
  const events={}, calls=[], out=[], strip=[], state={stamp:2000,ct:'new'};
  const window={__pfPublished:1000,__PF_SNAP_FP:'old',__pfRemembered:true,__pfNewer:newer,__pfNudge:()=>out.push('notice')};
  const document={hidden:false,addEventListener:(k,f)=>events[k]=f,querySelectorAll:()=>[],getElementById:()=>({getClientRects:()=>[1]})};
  const ctx={window,document,navigator:{onLine:true},location:{reload:()=>out.push('reload')},
    setInterval:(f,ms)=>{assert.equal(ms,30000);events.tick=f;},setTimeout,clearTimeout,AbortController,
    sessionStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=v;}},paint:on=>strip.push(on),
    fetch:async(url,opts)=>{assert.equal(url,'./data.json');assert.equal(opts.cache,'no-store');calls.push(opts.method||'GET');
      const ct=state.ct;
      if(!opts.method){
        assert.equal(opts.headers['x-portfolio-wait'],'1','the offline worker knows this page can wait');
        // On a weak signal the file is a while coming.
        if(state.slow)await new Promise((resolve,reject)=>{state.slow.arrive=resolve;opts.signal.addEventListener('abort',()=>reject(Error('aborted')));});
      }
      const newer=!opts.method&&state.patience-->0?'arriving':null; // held a while, then answered with the saved numbers again
      return {ok:!state.failed,headers:{get:name=>name==='last-modified'?new Date(state.stamp).toUTCString():name==='x-portfolio-newer'?newer:null},json:async()=>({ct:newer?'old':state.slow?state.ct:ct})};}};
  vm.runInNewContext(code+';watchPublishedAccount(paint)',ctx);
  return {events,calls,out,strip,state,store,window,document};
}
const turn=()=>new Promise(resolve=>setImmediate(resolve));
test('visible idle ticket refreshes only on changed account bytes',async()=>{
  const {events,calls,out,state}=setup();
  state.stamp=1000;await events.tick();assert.deepEqual(calls,['HEAD']);
  state.stamp=2000;state.ct='old';await events.tick();assert.deepEqual(out,[]);
  state.stamp=3000;state.ct='new';await events.tick();assert.deepEqual(out,['reload']);
});
test('hidden and failed checks preserve the view, short resume retries',async()=>{
  const {events,calls,out,state,document}=setup();
  document.hidden=true;await events.tick();assert.deepEqual(calls,[]);
  document.hidden=false;state.failed=true;await events.tick();assert.deepEqual(out,[]);
  state.failed=false;await events.visibilitychange();assert.deepEqual(out,['reload']);
});
test('editing, open dialogs and temporary unlock get a notice instead of reload',async()=>{
  for(const mode of ['editing','dialog','temporary']){
    const {events,out,document,window}=setup();
    if(mode==='editing')events.input({isTrusted:true});
    if(mode==='dialog')document.querySelectorAll=()=>[{getClientRects:()=>[1]}];
    if(mode==='temporary')window.__pfRemembered=false;
    await events.tick();assert.deepEqual(out,['notice']);
  }
});
test('opened with the saved numbers, the page says so, waits and loads the new ones by itself',async()=>{
  const slow={},{calls,out,strip,state,events}=setup({newer:true});state.slow=slow;
  await turn();await turn();
  assert.deepEqual(calls,['HEAD','GET'],'it asks at once, not after half a minute');
  assert.deepEqual(strip,[true]);assert.deepEqual(out,[]);
  await events.tick();assert.equal(calls.length,2,'one question at a time');
  slow.arrive();await turn();await turn();
  assert.deepEqual(out,['reload']);assert.deepEqual(strip,[true,false]);
});
test('someone who started reading gets a notice, even after a pause',async()=>{
  const slow={},{out,state,events,document}=setup({newer:true});state.slow=slow;
  document.getElementById=()=>null; // not on the ticket
  await turn();await turn();
  events.pointerdown();const now=Date.now;Date.now=()=>now()+60000;
  try{slow.arrive();await turn();await turn();}finally{Date.now=now;}
  assert.deepEqual(out,['notice']);
});
test('a device that cannot keep the new file does not reload for ever',async()=>{
  const store={},first=setup({newer:true,store});await turn();await turn();await turn();
  assert.deepEqual(first.out,['reload']);
  const second=setup({newer:true,store});await turn();await turn();await turn();
  assert.deepEqual(second.out,['notice'],'the same file came and went');
  const third=setup({newer:true,store});third.state.ct='newest';await turn();await turn();await turn();
  assert.deepEqual(third.out,['reload'],'the next numbers load as usual');
});
test('coming back to the app starts a waiting look over',async()=>{
  const slow={},{calls,out,strip,state,events}=setup({newer:true});state.slow=slow;
  await turn();await turn();
  const back=events.visibilitychange();await turn();await turn();
  assert.deepEqual(calls,['HEAD','GET','HEAD','GET']);
  slow.arrive();await back;
  assert.deepEqual(out,['reload'],'and only the new look speaks');assert.equal(strip.at(-1),false);
});
test('an answer that only says it is still coming keeps the page waiting',async()=>{
  const {calls,out,strip,state}=setup({newer:true});state.patience=2;
  await turn();await turn();
  assert.deepEqual(calls,['HEAD','GET','GET','GET']);assert.deepEqual(out,['reload']);assert.deepEqual(strip,[true,false]);
});
test('nothing is said when there is nothing newer',async()=>{
  const {calls,strip,out,state,events}=setup();
  state.stamp=1000;await events.tick();
  assert.deepEqual(calls,['HEAD']);assert.deepEqual(strip,[false]);assert.deepEqual(out,[]);
});
