const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const sw=fs.readFileSync('sw.js','utf8'),html=fs.readFileSync('index.html','utf8');
const current=sw.match(/CACHE_VERSION = '([^']+)'/)[1];
const scope='https://example.test/portfolio-dashboard/';
const url=r=>new URL(r.url||r,scope).href;

// CacheStorage spans the entire origin, even for separately scoped workers.
function fixture(){
  const stores=new Map([['sibling',new Map()],['pf-v1',new Map()],['pf-data',new Map()],[current,new Map()]]);
  const cache=name=>{
    const entries=stores.get(name);
    return {
      put:async(r,res)=>entries.set(url(r),res.clone()),
      match:async(r,opts={})=>{
        const key=x=>opts.ignoreSearch?x.split('?')[0]:x;
        for(const [k,res] of entries)if(key(k)===key(url(r)))return res.clone();
      }
    };
  };
  const caches={keys:async()=>[...stores.keys()],delete:async name=>stores.delete(name),open:async name=>cache(name),
    match:async(r,o={})=>{
      for(const n of o.cacheName?[o.cacheName]:stores.keys()){
        const hit=await cache(n).match(r,o);
        if(hit)return hit;
      }
    }};
  const listeners={},state={claims:0,network:null};
  const self={location:new URL(scope),registration:{scope},clients:{claim:async()=>{state.claims++;}},
    addEventListener:(k,f)=>{listeners[k]=f;}};
  const fetch=async()=>{if(!state.network)throw Error('offline');return state.network.clone();};
  vm.runInNewContext(sw,{self,caches,fetch,URL,Request,Response,setTimeout:(fn,n)=>setTimeout(fn,n).unref()});
  const dispatch=async(type,path)=>{
    const pending=[];
    let result;
    listeners[type]({request:path&&new Request(url(path)),waitUntil:p=>pending.push(p),respondWith:p=>{result=p;}});
    const response=await result;
    await Promise.all(pending);
    return response;
  };
  return {state,cache,caches,dispatch,get:path=>dispatch('fetch',path)};
}

test('activation and a failed manual update preserve old shells, the snapshot and unrelated caches',async()=>{
  const {state,caches,dispatch}=fixture(),names=await caches.keys();
  await dispatch('activate');
  assert.equal(state.claims,1);
  assert.deepEqual(await caches.keys(),names);
  const window={caches,alert(){}};
  let updates=0,reloads=0;
  const navigator={serviceWorker:{getRegistration:async()=>({update:async()=>{updates++;throw Error('offline');}})}};
  const force=html.match(/window\.pfForceUpdate=function\(\)\{[\s\S]*?\n    \};/)[0];
  vm.runInNewContext(force,{window,navigator,caches,location:{reload(){reloads++;}},fetch:async()=>new Response('cached')});
  await window.pfForceUpdate();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(await caches.keys(),names);
  assert.equal(updates,1);
  assert.equal(reloads,0);
  navigator.serviceWorker.getRegistration=async()=>({update:async()=>{updates++;}});
  await window.pfForceUpdate();
  assert.equal(reloads,1);
  assert.deepEqual(await caches.keys(),names);
});

test('navigation and assets use the current shell only and recover from HTTP errors',async()=>{
  const {state,cache,get}=fixture();
  for(const n of ['sibling','pf-v1']){
    await cache(n).put('./index.html',new Response('stale'));
    await cache(n).put('./asset.js',new Response('stale'));
  }
  await cache(current).put('./index.html',new Response('good'));
  assert.equal(await (await get('./?open=1')).text(),'good');
  state.network=new Response('outage',{status:503});
  assert.equal(await (await get('./index.html')).text(),'good');
  assert.equal((await get('./asset.js')).status,503);
  assert.equal(await cache(current).match('./asset.js'),undefined);
  state.network=new Response('recovered');
  assert.equal(await (await get('./asset.js')).text(),'recovered');
  state.network=null;
  assert.equal(await (await get('./asset.js')).text(),'recovered');
  assert.equal(await (await get('./index.html')).text(),'good');
});

test('legacy fallback is limited to the dashboard snapshot and weekly checks still bypass caching',async()=>{
  const {state,cache,get}=fixture();
  await cache('pf-v1').put('./data.json?old=1',new Response('legacy'));
  assert.equal(await (await get('./data.json')).text(),'legacy');
  state.network=new Response('other snapshot');
  for(const path of ['/sibling/data.json','https://other.test/data.json','./data/apex-targets.json?t=2',
    './producer/research/apex-receipts/2026-12-07.json'])assert.equal(await get(path),undefined);
  state.network=null;
  assert.equal(await (await get('./data.json')).text(),'legacy');
});
