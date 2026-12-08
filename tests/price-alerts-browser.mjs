// Run against tests/preview.mjs. Exercise the real unlock and private inbox with
// synthetic encrypted data, a mock PushManager and an intercepted test server.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {encryptEnvelope} from '../producer/emit.mjs';
const {chromium}=await import(process.env.PF_PLAYWRIGHT||'playwright');
const url='http://127.0.0.1:8767/',backend='https://example.alerts.workers.dev';
const code='a'.repeat(43),token='b'.repeat(43),pass='synthetic-dashboard',id='1'.repeat(64);
const publicKey=Buffer.concat([Buffer.from([4]),Buffer.alloc(64,2)]).toString('base64url');
const data=await encryptEnvelope(await (await fetch(url+'data.json')).text(),pass);
const stub=readFileSync('producer/privacy-audit.mjs','utf8').match(/const CHART_STUB = `([\s\S]*?)`;/)[1];
const browser=await chromium.launch({...(process.env.PF_CHROME?{executablePath:process.env.PF_CHROME}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  page.setDefaultTimeout(8000);
  const calls=[],errors=[];
  let subscribed=false,confirmed=false,mode='shadow',pairStatus=200,replace=true;
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>replace?d.accept():d.dismiss());
  await page.addInitScript(stub);
  await page.addInitScript(()=>{
    window.prompts=0;
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{
      if(window.blockCopy)throw Error('blocked');
      window.copied=text;
    }}});
    localStorage.setItem('pf_acct','main');
    Object.defineProperty(window,'Notification',{value:{permission:'default',requestPermission:async()=>{
      if(!navigator.userActivation.isActive)throw Error('permission must follow a tap');
      window.prompts++;return Notification.permission='granted';
    }}});
    const sub=()=>({options:{applicationServerKey:new Uint8Array(JSON.parse(sessionStorage.mockKey))},
      toJSON:()=>({endpoint:'synthetic'}),unsubscribe:async()=>{delete sessionStorage.mockKey;return true;}});
    if(sessionStorage.mockKey)Notification.permission='granted';
    navigator.serviceWorker.getRegistration=async()=>({scope:location.origin+'/',active:{scriptURL:location.origin+'/sw.js'},pushManager:{
      getSubscription:async()=>sessionStorage.mockKey?sub():null,
      subscribe:async options=>{sessionStorage.mockKey=JSON.stringify([...options.applicationServerKey]);return sub();}
    }});
  });
  await page.route('**/data.json',r=>r.fulfill({json:data}));
  await page.route('https://**/*',async r=>{
    const req=r.request(),u=new URL(req.url());
    if(u.origin!==backend)return r.abort();
    const headers={'access-control-allow-origin':new URL(url).origin,'access-control-allow-headers':'authorization,content-type'};
    if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
    assert.equal(req.method(),'POST');assert.equal(u.search,'');
    assert.equal(req.headers().referer,undefined);
    const path=u.pathname,body=req.postDataJSON();
    calls.push(path);
    let json;
    if(path==='/pair'){
      assert.equal(req.headers().authorization,undefined);
      if(pairStatus===0)return r.abort();
      if(pairStatus!==200)return r.fulfill({headers,status:pairStatus,json:{error:'unavailable'}});
      assert.deepEqual(body,{code});
      json={token,publicKey};
    }else{
      assert.equal(req.headers().authorization,'Bearer '+token);
      assert.ok(!req.postData().includes(pass));
      if(path==='/subscribe'){assert.deepEqual(body,{subscription:{endpoint:'synthetic'}});subscribed=true;}
      if(path==='/unsubscribe')subscribed=false;
      if(path==='/confirm'){assert.deepEqual(body,{id});confirmed=true;}
      json=path==='/events'?{events:[
        {strategy:'v2.9',symbol:'TEST',limit:123.45,observed:123.401,at:'2026-12-07T15:00:00Z',kind:'touch'},
        {symbol:'OLD',limit:12,at:'2026-12-07T14:59:00Z',kind:'review'},
        {symbol:'BAD',limit:15,observed:-24,at:'2026-12-07T14:59:00Z',kind:'review'}
      ]}:{...(mode==='live'?{strategy:'v2.9',checkedStrategy:'v2.9',lastScan:'2026-12-07T13:00:00Z',watched:['TEST']}:{}),
        mode,feed:'iex',health:'pending',lastCheck:null,subscribed,confirmed,requested:path==='/test'};
    }
    return r.fulfill({headers,json});
  });
  const open=url+'?price-alert=1#apex-ticket';
  await page.goto(open);
  await page.waitForSelector('#pf-pass-input');
  assert.equal(await page.locator('#pa-dialog[open]').count(),0);
  assert.deepEqual(calls,[]);
  await page.fill('#pf-pass-input',pass);await page.click('#pf-pass-go');
  await page.waitForSelector('#pa-pair');
  assert.match(await page.getAttribute('#pa-dialog a','href'),/producer\/price-alerts\/setup\.md$/);
  for(const [width,height] of [[320,680],[390,844],[466,677],[678,453],[951,669],[960,676]]){
    await page.setViewportSize({width,height});
    await page.waitForTimeout(120);
    assert.ok(await page.evaluate(()=>{
      const d=document.querySelector('#pa-dialog');
      return d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().right<=innerWidth &&
        [...d.querySelectorAll('button,input')].filter(x=>x.getClientRects().length).every(x=>x.getBoundingClientRect().height>=44);
    }),'dialog geometry at '+width);
  }
  await page.setViewportSize({width:390,height:844});
  await page.fill('#pa-origin','https://example.alerts.workers.dev.evil.test');
  await page.fill('#pa-code',code);await page.click('#pa-pair');
  assert.match(await page.innerText('#pa-feedback'),/full Worker address/);
  await page.fill('#pa-origin',backend);
  for(const value of ['abc','x'.repeat(44),'x'.repeat(42)+'!']){
    await page.fill('#pa-code',value);
    assert.ok((await page.innerText('#pa-count')).includes(value.length+' of 43'));
    await page.click('#pa-pair');
    assert.match(await page.innerText('#pa-feedback'),value.endsWith('!')?/only letters/:/43 are required/);
  }
  replace=false;
  await page.click('#pa-generate');
  assert.equal(await page.inputValue('#pa-code'),'x'.repeat(42)+'!');
  replace=true;
  await page.click('#pa-generate');
  const generated=await page.inputValue('#pa-code');
  assert.ok(/^[a-zA-Z0-9_-]{43}$/.test(generated)&&Buffer.from(generated,'base64url').length===32);
  assert.equal(await page.evaluate(()=>window.copied),undefined);
  assert.match(await page.innerText('#pa-generated'),/PAIR_CODE.*deploy/);
  await page.evaluate(()=>window.blockCopy=true);
  await page.click('#pa-copy');
  await page.waitForFunction(()=>document.querySelector('#pa-feedback').textContent.includes('Could not copy'));
  await page.evaluate(()=>window.blockCopy=false);
  await page.click('#pa-copy');
  assert.ok(await page.evaluate(value=>window.copied===value&&!location.href.includes(value)&&
    !document.body.textContent.includes(value)&&![localStorage,sessionStorage].some(s=>JSON.stringify(s).includes(value)),generated));
  await page.click('#pa-generate');
  assert.ok((await page.inputValue('#pa-code'))!==generated);
  assert.deepEqual(calls,[]);
  for(const [status,needle] of [[403,'Code rejected'],[409,'already used'],[0,'Check the connection']]){
    pairStatus=status;
    await page.click('#pa-pair');
    await page.waitForFunction(s=>document.querySelector('#pa-feedback').textContent.includes(s),needle);
  }
  pairStatus=200;
  await page.fill('#pa-code',code);
  assert.equal(await page.locator('#pa-copy').isVisible(),false);
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(...args){
      if(args[1]==='pair'){IDBObjectStore.prototype.put=put;throw Error('synthetic storage failure');}
      return put.apply(this,args);
    };
  });
  await page.click('#pa-pair');
  await page.waitForFunction(()=>document.querySelector('#pa-feedback').textContent.includes('Could not save'));
  assert.equal(await page.inputValue('#pa-code'),'');
  await page.click('#pa-generate');
  await page.click('#pa-close');
  await page.waitForSelector('#pa-code',{state:'detached'});
  await page.locator('[data-price-alerts]').first().click();
  assert.equal(await page.inputValue('#pa-code'),'');
  await page.fill('#pa-origin',backend);await page.fill('#pa-code',code);await page.click('#pa-pair');
  await page.waitForSelector('#pa-enable');
  assert.equal(await page.evaluate(()=>window.prompts),0);
  await page.click('#pa-enable');
  await page.waitForSelector('#pa-test');
  assert.equal(await page.evaluate(()=>window.prompts),1);
  assert.equal(calls.includes('/test'),false);
  await page.waitForSelector('#pa-events li');
  assert.match(await page.innerText('#pa-state'),/Automatic alerts are off/);
  assert.match(await page.innerText('#pa-state'),/has not verified the switch/);
  assert.match(await page.innerText('#pa-events'),/Earlier source unverified/);
  assert.match(await page.innerText('#pa-events'),/Apex v2.9/);
  assert.match(await page.innerText('#pa-events'),/TEST.*123.45/);
  assert.match(await page.innerText('#pa-events'),/10:00 AM ET · IEX reported a trade at \$123\.401 during this minute/);
  assert.match(await page.innerText('#pa-events'),/Review only/);
  assert.doesNotMatch(await page.innerText('#pa-events'),/24\.00/);
  await page.evaluate(()=>window.setPrivacy(true));
  await page.waitForSelector('#pa-events',{state:'detached'});
  assert.doesNotMatch(await page.textContent('#pa-dialog'),/TEST|123\.401/);
  await page.evaluate(()=>window.setPrivacy(false));
  await page.click('#pa-test');
  assert.equal(calls.filter(x=>x==='/test').length,1);
  assert.equal(await page.locator('#pa-confirm').count(),0);
  // Execute the same test-id persistence helper as the service worker after
  // showNotification. A request alone must never make confirmation possible.
  const sw=readFileSync('sw.js','utf8');
  await page.evaluate('('+sw.slice(sw.indexOf('function rememberPriceTest')).replace("'pf-price:' + SCOPE","'pf-price:' + location.origin + '/'" )+')('+JSON.stringify(id)+')');
  await page.goto(open);
  await page.click('#pa-confirm');
  await page.waitForFunction(()=>document.querySelector('#pa-dialog')?.innerText.includes('Test receipt recorded'));
  assert.ok(confirmed);
  mode='live';
  await page.click('#pa-refresh');
  await page.waitForFunction(()=>document.querySelector('#pa-state')?.textContent.includes('server is set to send'));
  assert.match(await page.innerText('#pa-state'),/Watched TEST/);
  assert.equal(await page.locator('#pa-test').count(),0);
  await page.waitForSelector('#pa-events li');
  assert.equal(await page.locator('#pa-events li').count(),3);
  assert.equal(calls.filter(x=>x==='/test').length,1);
  assert.ok(await page.evaluate(([code,token])=>![code,token].some(s=>JSON.stringify(localStorage).includes(s)),[code,token]));
  await page.click('#pa-remove');await page.waitForSelector('#pa-pair');assert.equal(subscribed,false);
  await page.click('#pa-close');
  await page.locator('[data-price-alerts]').first().click();
  await page.waitForSelector('#pa-pair');
  assert.deepEqual(errors,[]);
  console.log('Synthetic local codes, pairing errors, Web Push opt-in, privacy, confirmation, reload, widths and revocation passed.');
} finally { await browser.close(); }
