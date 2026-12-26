const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const {webcrypto}=require('node:crypto');
const source=fs.readFileSync('sw.js','utf8'),html=fs.readFileSync('index.html','utf8');
const scope='https://example.test/portfolio-dashboard/';
const resolveURL=r=>new URL(r.url||r,scope).href;

async function fixture(limits={}){
  const {buildManifest,embedManifest}=await import('../scripts/generate-shell.mjs');
  const files={'index.html':'<!doctype html><script src="asset.js?v=1"></script>','asset.js':'window.synthetic=true;'};
  const manifest=buildManifest(path=>Buffer.from(files[path]));
  const own='portfolio-cache-v1:'+encodeURIComponent(scope)+':',current=own+'shell:'+manifest.build;
  const stores=new Map([['sibling',new Map()],['pf-v1',new Map()],['pf-data',new Map()]]);
  const state={claims:0,skips:0,failPut:false,failRead:false,offline:false,snapshot:null,downloads:[]};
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
  // A published snapshot arrives piece by piece, and stops when the app hangs up. A weak signal pauses between pieces or falls quiet.
  const published=signal=>{
    const {text,stamp,status=200,drop,pause=0,quiet=Infinity}=state.snapshot,bytes=Buffer.from(text),download={sent:0,cut:false};state.downloads.push(download);
    const body=new ReadableStream({
      start:c=>signal.addEventListener('abort',()=>{download.cut=true;c.error(Error('aborted'));}),
      pull:async c=>{
        if(drop&&download.sent>2000)return c.error(Error('connection lost'));
        if(download.sent>=quiet)return new Promise(()=>{});
        if(pause)await new Promise(resolve=>setTimeout(resolve,pause));
        if(download.cut)return;
        const piece=bytes.subarray(download.sent,download.sent+1000);download.sent+=piece.length;
        if(piece.length)c.enqueue(new Uint8Array(piece));else c.close();
      }
    });
    return new Response(body,{status,headers:{'Content-Type':'application/json','Last-Modified':new Date(stamp).toUTCString()}});
  };
  const fetch=async(r,init={})=>{
    if(state.offline)throw Error('offline');
    const path=new URL(resolveURL(r)).pathname.split('/').pop();
    if(path==='data.json'&&state.snapshot)return published(init.signal);
    if(!Object.hasOwn(files,path))return new Response('missing',{status:404});
    return new Response(files[path],{headers:{'Content-Type':path.endsWith('.html')?'text/html':'text/javascript'}});
  };
  const timed=Object.entries(limits).reduce((code,[name,ms])=>{
    const line=new RegExp('const '+name+' = \\d+;');assert.match(code,line);return code.replace(line,'const '+name+' = '+ms+';');
  },embedManifest(source,manifest));
  vm.runInNewContext(timed,{self,caches,fetch,URL,Request,Response,Blob,AbortController,TextEncoder,crypto:webcrypto,btoa,atob,setTimeout,clearTimeout,setInterval,clearInterval});
  const send=(type,path,headers)=>{
    const pending=[];let result;
    listeners[type]({request:path&&new Request(resolveURL(path),{headers}),waitUntil:p=>pending.push(p),respondWith:p=>{result=p;}});
    return {answer:Promise.resolve(result),settled:Promise.all(pending)};
  };
  const dispatch=async(type,path)=>{
    const {answer,settled}=send(type,path),response=await answer;await settled;return response;
  };
  return {state,cache,caches,stores,files,current,dispatch,get:path=>dispatch('fetch',path),ask:headers=>send('fetch','./data.json',headers)};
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

test('a lost page opens the published release instead of an error',async()=>{
  const f=await fixture();await f.dispatch('install');await f.dispatch('activate');
  const saved=f.files['index.html'],newer='<!doctype html><script src="asset.js?v=2"></script>';
  f.files['index.html']=newer;
  assert.equal(await (await f.get('./')).text(),saved,'a complete saved copy still opens first');
  f.stores.get(f.current).clear();
  const page=await f.get('./?open=1');
  assert.equal(page.status,200);assert.equal(await page.text(),newer);
  assert.equal(f.stores.get(f.current).size,0,'and is never saved as the older version');
  assert.equal(await f.get('./asset.js?v=2'),undefined,'its own files come straight from the site');
  f.state.offline=true;
  assert.equal((await f.get('./')).status,503,'with no signal there is nothing to open');
  f.state.offline=false;delete f.files['index.html'];
  assert.equal((await f.get('./')).status,503,'an error page from the site is not the app');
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

// Same shape as producer/emit.mjs: each snapshot opens with its own salt and iv.
const encrypted=(seed,form={v:1})=>JSON.stringify({enc:1,...form,iter:150000,salt:Buffer.alloc(16,seed).toString('base64'),iv:Buffer.alloc(12,seed).toString('base64'),ct:Buffer.alloc(60000,seed).toString('base64')});
const at=minute=>Date.UTC(2026,0,5,15,minute);
async function opened(text,limits){
  const f=await fixture(limits);f.state.snapshot={text,stamp:at(0)};
  f.read=async()=>{f.state.downloads.length=0;const r=await f.get('./data.json');return {status:r.status,text:await r.text(),stamp:Date.parse(r.headers.get('last-modified')),downloads:[...f.state.downloads]};};
  const first=await f.read();
  assert.equal(first.text,text);assert.deepEqual(first.downloads,[{sent:text.length,cut:false}],'a first open downloads the whole file once');
  return f;
}

test('a snapshot already on the device is not downloaded again',async()=>{
  const text=encrypted(1),f=await opened(text);
  for(const minute of [0,15]){ // nothing published since, then published again without new numbers
    f.state.snapshot.stamp=at(minute);
    const again=await f.read(),[download]=again.downloads;
    assert.equal(again.status,200);assert.equal(again.text,text);
    assert.equal(again.stamp,at(minute),'the page still learns the current publish time');
    assert.equal(again.downloads.length,1);assert.ok(download.cut&&download.sent<=5000,'hangs up early, not after '+download.sent+' of '+text.length);
  }
});

test('new numbers are downloaded once, in full, and replace the saved copy',async()=>{
  const f=await opened(encrypted(1)),next=encrypted(2);
  f.state.snapshot={text:next,stamp:at(30)};
  const fresh=await f.read();
  assert.equal(fresh.text,next);assert.equal(fresh.stamp,at(30));
  assert.deepEqual(fresh.downloads,[{sent:next.length,cut:false}]);
  f.state.snapshot={text:encrypted(3),stamp:at(45),drop:true};
  assert.equal((await f.read()).text,next,'a dropped download keeps the last complete copy');
  f.state.snapshot={text:'<h1>Outage</h1>',stamp:at(50),status:503};
  assert.equal((await f.read()).text,next);
  f.state.offline=true;
  assert.equal((await f.read()).text,next);
});

test('both forms of the file are kept, and a form this version cannot open never replaces one it can',async()=>{
  const small={v:2,zip:'gzip'},f=await opened(encrypted(1)),next=encrypted(2,small);
  f.state.snapshot={text:next,stamp:at(30)};
  assert.equal((await f.read()).text,next);
  const [again]=(await f.read()).downloads;
  assert.ok(again.cut&&again.sent<=5000,'the smaller form is not downloaded twice either');
  for(const form of [{v:3},{v:1,zip:'gzip'},{v:2},{v:2,zip:'br'}]){
    f.state.snapshot={text:encrypted(3,form),stamp:at(45)};
    const kept=await f.read();
    assert.equal(kept.text,next,JSON.stringify(form));assert.equal(kept.stamp,at(30),'with the time of the numbers it holds');
  }
  f.state.offline=true;
  assert.equal((await f.read()).text,next);
});

test('a damaged saved copy is replaced even when it opens like the published file',async()=>{
  const text=encrypted(4),f=await opened(text),name=[...f.stores.keys()].find(key=>key.endsWith(':data'));
  await f.cache(name).put('./data.json',new Response(text.slice(0,5000)));
  const repaired=await f.read();
  assert.equal(repaired.text,text);assert.deepEqual(repaired.downloads,[{sent:text.length,cut:false}]);
  assert.equal(await (await f.cache(name).match('./data.json')).text(),text);
});

test('the compared opening always covers what makes a snapshot unique',async()=>{
  const {encryptEnvelope}=await import('../producer/emit.mjs'),chars=+/const OPENING_CHARS = (\d+);/.exec(source)[1];
  const files=await Promise.all([false,false,true,true].map(zip=>encryptEnvelope('{"same":"numbers"}','synthetic-test-only',{zip})));
  const openings=files.map(file=>JSON.stringify(file).slice(0,chars));
  files.forEach((file,i)=>assert.ok(openings[i].includes(file.salt)&&openings[i].includes(file.iv)));
  assert.equal(new Set(openings).size,4,'the same numbers published twice still open differently');
});

// Limits short enough to test: judge the pace after 100 ms, wait at most 400 ms, hang up after 300 ms of silence.
const brisk={LOOK_MS:100,NEAR_MS:400,FETCH_TIMEOUT_MS:300},waiting={'x-portfolio-wait':'1'};
const newer=r=>r.headers.get('x-portfolio-newer');

test('a weak signal opens the saved numbers, and one download brings the new ones however long it takes',async()=>{
  const saved=encrypted(1),next=encrypted(2),f=await opened(saved,brisk);
  f.state.downloads.length=0;f.state.snapshot={text:next,stamp:at(30),pause:15}; // over a second in all
  const opening=f.ask(),first=await opening.answer;
  assert.equal(await first.text(),saved);assert.equal(newer(first),'arriving','the page is told that newer numbers are coming');
  assert.equal(Date.parse(first.headers.get('last-modified')),at(0),'and gets the time of the numbers it shows');
  const again=await f.ask().answer;
  assert.equal(await again.text(),saved,'opening again meanwhile does not wait or start another download');
  const latest=await f.ask(waiting).answer;
  assert.equal(await latest.text(),next);assert.equal(newer(latest),null);assert.equal(Date.parse(latest.headers.get('last-modified')),at(30));
  assert.deepEqual(f.state.downloads,[{sent:next.length,cut:false}]);
  await opening.settled;f.state.offline=true;
  assert.equal(await (await f.get('./data.json')).text(),next,'the new numbers are now the saved ones');
});

test('new numbers that will be here in time are worth the wait',async()=>{
  const next=encrypted(2),f=await opened(encrypted(1),{...brisk,NEAR_MS:5000});
  f.state.snapshot={text:next,stamp:at(30),pause:5};
  const fresh=await f.ask().answer;
  assert.equal(await fresh.text(),next);assert.equal(newer(fresh),null);
});

test('a download that falls quiet is given up, and the next look starts again',async()=>{
  const saved=encrypted(1),next=encrypted(2),f=await opened(saved,brisk);
  f.state.downloads.length=0;f.state.snapshot={text:next,stamp:at(30),pause:1,quiet:3000};
  assert.equal(await (await f.ask().answer).text(),saved);
  assert.equal(await (await f.ask(waiting).answer).text(),saved,'waiting ends with the saved numbers');
  assert.equal(f.state.downloads.length,1);assert.equal(f.state.downloads[0].cut,true);
  f.state.snapshot={text:next,stamp:at(30)};
  assert.equal(await (await f.ask().answer).text(),next);
});

test('with nothing saved yet, a weak signal still gets the whole file',async()=>{
  const text=encrypted(1),f=await fixture(brisk);f.state.snapshot={text,stamp:at(0),pause:15};
  assert.equal(await (await f.get('./data.json')).text(),text);
  assert.deepEqual(f.state.downloads,[{sent:text.length,cut:false}]);
});

// Safari shuts the worker down when a request stays unanswered for 70 seconds. Here the limit is 300 ms.
test('no request waits long for its answer, and asking again joins the same download',async()=>{
  assert.ok(Number(source.match(/const ANSWER_MS = (\d+);/)[1])<=60000);
  const saved=encrypted(1),next=encrypted(2),patient={...brisk,ANSWER_MS:300};
  const timed=async(f,headers)=>{const began=Date.now(),r=await f.ask(headers).answer;return {r,ms:Date.now()-began,text:await r.text()};};
  for(const kind of ['saved','nothing saved','damaged']){
    const f=kind==='nothing saved'?await fixture(patient):await opened(saved,patient);
    if(kind==='damaged'){const [name]=await f.caches.keys().then(names=>names.filter(n=>n.endsWith(':data')));
      await (await f.caches.open(name)).put(scope+'data.json',new Response(saved.slice(0,-9)));}
    f.state.downloads.length=0;f.state.snapshot={text:next,stamp:at(30),pause:15};
    const headers=kind==='saved'?waiting:undefined;let look=await timed(f,headers),held=0;
    for(;newer(look.r);held++){
      assert.ok(look.ms>=250,kind+': answered after '+look.ms+' ms, so the page asks again without a rush');
      if(kind==='saved')assert.equal(look.text,saved);else{assert.equal(look.r.status,503);assert.match(look.text,/still downloading/);}
      look=await timed(f,headers);
    }
    assert.equal(look.text,next,kind);assert.ok(held>1,kind+': answered before the file was here');
    assert.deepEqual(f.state.downloads,[{sent:next.length,cut:false}],kind);
  }
});
