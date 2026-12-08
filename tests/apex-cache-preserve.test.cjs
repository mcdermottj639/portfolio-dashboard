const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const {webcrypto}=require('node:crypto');
const source=fs.readFileSync('sw.js','utf8'),html=fs.readFileSync('index.html','utf8');
const scope='https://example.test/portfolio-dashboard/';
const resolveURL=r=>new URL(r.url||r,scope).href;

async function fixture(){
  const {buildManifest,embedManifest}=await import('../scripts/generate-shell.mjs');
  const files={'index.html':'<!doctype html><script src="asset.js?v=1"></script>','asset.js':'window.synthetic=true;'};
  const manifest=buildManifest(path=>Buffer.from(files[path]));
  const own='portfolio-cache-v1:'+encodeURIComponent(scope)+':',current=own+'shell:'+manifest.build;
  const stores=new Map([['sibling',new Map()],['pf-v1',new Map()],['pf-data',new Map()]]);
  const state={claims:0,skips:0,failPut:false,failRead:false,offline:false};
  const cache=name=>{
    const entries=stores.get(name);
    return {
      put:async(r,res)=>{if(state.failPut)throw Error('synthetic quota');entries.set(resolveURL(r),res.clone());},
      match:async(r,opts={})=>{
        if(state.failRead)throw Error('synthetic cache read');
        const key=x=>opts.ignoreSearch?x.split('?')[0]:x;
        for(const [k,res] of entries)if(key(k)===key(resolveURL(r)))return res.clone();
      }
    };
  };
  const caches={keys:async()=>[...stores.keys()],delete:async name=>stores.delete(name),open:async name=>{
    if(!stores.has(name))stores.set(name,new Map());return cache(name);
  }};
  const listeners={};
  const self={location:new URL(scope),registration:{scope},clients:{claim:async()=>{state.claims++;},get:async()=>({url:scope})},
    skipWaiting:()=>state.skips++,addEventListener:(k,f)=>{listeners[k]=f;}};
  const fetch=async r=>{
    if(state.offline)throw Error('offline');
    const path=new URL(resolveURL(r)).pathname.split('/').pop();
    if(!Object.hasOwn(files,path))return new Response('missing',{status:404});
    return new Response(files[path],{headers:{'Content-Type':path.endsWith('.html')?'text/html':'text/javascript'}});
  };
  vm.runInNewContext(embedManifest(source,manifest),{self,caches,fetch,URL,Request,Response,AbortController,TextEncoder,crypto:webcrypto,btoa,atob,setTimeout,clearTimeout});
  const dispatch=async(type,path)=>{
    const pending=[];let result;
    listeners[type]({request:path&&new Request(resolveURL(path)),waitUntil:p=>pending.push(p),respondWith:p=>{result=p;}});
    const response=await result;await Promise.all(pending);return response;
  };
  return {state,cache,caches,stores,files,current,dispatch,get:path=>dispatch('fetch',path)};
}

test('complete installation/activation preserve ambiguous legacy and sibling caches without claiming tabs',async()=>{
  const f=await fixture();
  await f.dispatch('install');await f.dispatch('activate');
  assert.equal(f.state.claims,0);assert.equal(f.state.skips,0);
  for(const name of ['sibling','pf-v1','pf-data',f.current])assert.ok((await f.caches.keys()).includes(name));
  f.state.offline=true;
  assert.match(await (await f.get('./?open=1')).text(),/doctype html/);
  assert.match(await (await f.get('./asset.js?v=1')).text(),/synthetic/);
  for(const path of ['./lab/','/sibling/','./asset.js?v=2','./data/apex-targets.json?t=2','./data/apex-live-v29.json?t=2'])assert.equal(await f.get(path),undefined);
});

test('failed storage and same-build read failures never remove a completed shell',async()=>{
  const f=await fixture();await f.dispatch('install');
  const names=await f.caches.keys();
  f.state.failRead=true;
  await assert.rejects(f.dispatch('install'),/cache read/);
  await f.dispatch('activate');
  assert.deepEqual(await f.caches.keys(),names);
  f.state.failRead=false;f.state.failPut=true;
  await f.dispatch('install'); // verified complete same-build retry needs no writes
  assert.deepEqual(await f.caches.keys(),names);
  const missing=await fixture();missing.state.failPut=true;
  await assert.rejects(missing.dispatch('install'),/quota/);
  assert.deepEqual(await missing.caches.keys(),['sibling','pf-v1','pf-data']);
});

test('a marker with missing assets cannot validate itself or trigger cache deletion',async()=>{
  const f=await fixture();await f.dispatch('install');
  const name=f.current,markerURL=new URL('./__shell-complete__',scope).href;
  const marker=await (await f.cache(name).match(markerURL)).json();
  marker.assets.pop();
  await f.cache(name).put(markerURL,new Response(JSON.stringify(marker)));
  await assert.rejects(f.dispatch('install'),/manifest mismatch/);
  assert.ok((await f.caches.keys()).includes(name));
});

test('missing marker during a failed same-build retry preserves all pre-existing entries',async()=>{
  const f=await fixture();await f.dispatch('install');
  f.stores.get(f.current).delete(new URL('./__shell-complete__',scope).href);
  const before=[...f.stores.get(f.current).keys()];f.state.offline=true;
  await assert.rejects(f.dispatch('install'),/offline/);
  assert.deepEqual([...f.stores.get(f.current).keys()],before);
});

test('lost entries recover only from verified same-manifest bytes',async()=>{
  const f=await fixture();await f.dispatch('install');
  const asset=new URL('./asset.js?v=1',scope).href,original=f.files['asset.js'];
  f.stores.get(f.current).delete(asset);f.files['asset.js']='newer unverified code';
  assert.equal((await f.get(asset)).status,503);
  assert.equal(await f.cache(f.current).match(asset),undefined);
  f.files['asset.js']=original;
  assert.equal(await (await f.get(asset)).text(),original);
  f.state.offline=true;
  assert.equal(await (await f.get(asset)).text(),original);
});

test('only the exact encrypted snapshot migrates from legacy caches',async()=>{
  const f=await fixture(),payload=JSON.stringify({enc:1,v:1,iter:150000,salt:Buffer.alloc(16).toString('base64'),iv:Buffer.alloc(12).toString('base64'),ct:Buffer.alloc(16).toString('base64')});
  await f.cache('pf-v1').put('./data.json?old=1',new Response(payload));
  await f.cache('sibling').put('./data.json',new Response('sibling must never be read'));
  f.state.offline=true;
  assert.equal(await (await f.get('./data.json')).text(),payload);
  for(const path of ['/sibling/data.json','https://other.test/data.json','./lab/data.json','./producer/research/apex-receipts/day.json'])
    assert.equal(await f.get(path),undefined);
  assert.equal(await (await f.cache('pf-v1').match('./data.json?old=1')).text(),payload);
});

test('manual updates never purge caches, force activation or reload an open page',async()=>{
  const force=html.match(/window\.pfForceUpdate=function\(\)\{[\s\S]*?\n    \};/)[0];
  for(const registration of [undefined,{update:async()=>{throw Error('offline');}},{update:async()=>{}},{waiting:{}}]){
    let reloads=0;const alerts=[],window={alert:text=>alerts.push(text)};
    const navigator={serviceWorker:{getRegistration:async()=>registration}};
    vm.runInNewContext(force,{window,navigator,location:{reload:()=>reloads++},Promise,setTimeout,clearTimeout});
    await window.pfForceUpdate();
    assert.equal(reloads,0);assert.equal(alerts.length,1);
    assert.match(alerts[0],registration?.waiting?/Close all Portfolio tabs/:/stay open/);
  }
});

test('multi-megabyte encrypted snapshots remain available offline',async()=>{
  const f=await fixture(),ct=Buffer.alloc(6000000).toString('base64');
  const payload={enc:1,v:1,iter:150000,salt:Buffer.alloc(16).toString('base64'),iv:Buffer.alloc(12).toString('base64'),ct};
  await f.cache('pf-data').put('./data.json',new Response(JSON.stringify(payload)));
  f.state.offline=true;
  const response=await f.get('./data.json');
  assert.equal(response.status,200);
  assert.equal((await response.json()).ct.length,ct.length);
});
