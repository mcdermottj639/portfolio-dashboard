const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm');
const html=require('node:fs').readFileSync('index.html','utf8');
const code=html.slice(html.indexOf('function watchPublishedAccount('),html.indexOf('// SW: register, then actively'));
function setup(){
  const events={}, calls=[], out=[], state={stamp:2000,ct:'new'};
  const window={__pfPublished:1000,__PF_SNAP_FP:'old',__pfRemembered:true,__pfNudge:()=>out.push('notice')};
  const document={hidden:false,addEventListener:(k,f)=>events[k]=f,querySelectorAll:()=>[],getElementById:()=>({getClientRects:()=>[1]})};
  const ctx={window,document,navigator:{onLine:true},location:{reload:()=>out.push('reload')},
    setInterval:(f,ms)=>{assert.equal(ms,30000);events.tick=f;},setTimeout,clearTimeout,AbortController,
    fetch:async(url,opts)=>{assert.equal(url,'./data.json');assert.equal(opts.cache,'no-store');calls.push(opts.method||'GET');
      return {ok:!state.failed,headers:{get:()=>new Date(state.stamp).toUTCString()},json:async()=>({ct:state.ct})};}};
  vm.runInNewContext(code+';watchPublishedAccount(()=>{})',ctx);
  return {events,calls,out,state,window,document};
}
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
