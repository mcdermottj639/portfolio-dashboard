// Optional owner-only price inbox. Nothing here reads account data, participates
// in trade eligibility, or requests notification permission on page load.
(() => {
  'use strict';
  const scope = new URL('./',location.href).href;
  const clock = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',dateStyle:'medium',timeStyle:'short'});
  const dollars = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:6});
  const keyText = s => typeof s === 'string' && /^[A-Za-z0-9_-]{43}$/.test(s);
  const privateMode = () => document.documentElement.classList.contains('pf-private');
  const fail = () => { throw Error('Unavailable'); };
  let unlocked = false, dialog, panel, notice, active = false, epoch = 0;
  const get = id => dialog.querySelector('#pa-'+id);
  const say = text => { notice.textContent = text; };
  const visible = () => unlocked && dialog?.open && !privateMode();
  const valid = n => n===epoch && visible();
  function endpoint(value) {
    const u = new URL(value);
    const dev = ['localhost','127.0.0.1'].includes(location.hostname) && u.hostname===location.hostname && u.protocol==='http:';
    if ((!dev && !(u.protocol==='https:' && !u.port && /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(u.hostname))) ||
        u.username || u.password || u.href!==u.origin+'/') fail();
    return u.origin;
  }
  function vapid(text) {
    if (typeof text!=='string' || !/^[A-Za-z0-9_-]{87}$/.test(text)) fail();
    const key=Uint8Array.from(atob(text.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
    if (key.length!==65 || key[0]!==4) fail();
    return key;
  }
  async function post(origin,path,body,token) {
    const headers={'Content-Type':'application/json'};
    if(token) headers.Authorization='Bearer '+token;
    const res=await fetch(endpoint(origin)+'/'+path,{method:'POST',headers,body:JSON.stringify(body),
      cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});
    if (!res.ok) throw Object.assign(Error('Unavailable'),{status:res.status});
    return res.json();
  }

  // Only the revocable device credential is retained. Wrapping prevents a
  // plaintext token in storage. As with all browser storage, same-origin scripts
  // must be trusted. No dashboard passphrase or pairing code enters this store.
  function store(key,value) {
    return new Promise((resolve,reject)=>{
      const r=indexedDB.open('pf-price:'+scope,1);
      r.onupgradeneeded=()=>r.result.createObjectStore('device');
      r.onerror=()=>reject(r.error);
      r.onsuccess=()=>{
        const db=r.result;
        try{
          const tx=db.transaction('device',value===undefined?'readonly':'readwrite'),table=tx.objectStore('device');
          const q=value===undefined ? table.get(key) : value===null ? table.delete(key) : table.put(value,key);
          tx.oncomplete=()=>resolve(q.result);
          tx.onabort=()=>reject(tx.error);
        }catch(error){reject(error);}
        finally{db.close();}
      };
    });
  }
  async function save(device) {
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(device)));
    await store('test',null);
    await store('pair',{key,iv,data});
  }
  async function restore() {
    const row=await store('pair');
    if (!row) return null;
    const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:row.iv},row.key,row.data);
    const {origin,token,publicKey}=JSON.parse(new TextDecoder().decode(bytes));
    if (!keyText(token)) fail();
    vapid(publicKey);
    return {origin:endpoint(origin),token,publicKey};
  }
  const call=(device,path,body={})=>post(device.origin,path,body,device.token);
  const button=(id,text,main=false)=>'<button type="button" id="pa-'+id+'"'+(main?' class="pa-primary"':'')+'>'+text+'</button>';
  function support() {
    const ios=/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
    if(ios && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches)
      return 'Add Portfolio to your Home Screen from Safari. Open that icon to turn on alerts.';
    if(!window.isSecureContext || !navigator.serviceWorker || !window.Notification || !window.PushManager || !window.indexedDB)
      return 'This browser cannot receive Web Push. On iPhone, open Portfolio from your Home Screen.';
    return '';
  }
  async function registration() {
    const r=await navigator.serviceWorker.getRegistration(scope);
    if (!r?.active || r.scope!==scope || r.active.scriptURL.split('?')[0]!==scope+'sw.js' || !r.pushManager || r.waiting) fail();
    return r;
  }
  function statusLine(s,enabled) {
    const modes={off:'Sending is off.',shadow:'Testing prices. Automatic alerts are off.',live:'The server is set to send price alerts.'};
    const health={pending:'Waiting for a price check.',ok:'Last check completed.',partial:'Some prices are missing.',
      gap:'Price coverage is incomplete.',closed:'Market closed.',empty:'No eligible symbols to watch.',
      expired:'The setup expired.',uncertain:'Delivery is uncertain.'};
    if(s.feed!=='iex' || !Object.hasOwn(modes,s.mode) || typeof s.subscribed!=='boolean')fail();
    const t=Date.parse(s.lastCheck), age=Date.now()-t;
    const scan=Date.parse(s.lastScan);
    const checked=s.strategy==='v2.9'&&s.checkedStrategy==='v2.9'&&Number.isFinite(scan)&&
      Array.isArray(s.watched)&&s.watched.every(sym=>typeof sym==='string'&&/^[A-Z][A-Z0-9.-]{0,9}$/.test(sym));
    const source=checked?'Apex v2.9 selection from '+clock.format(scan)+' ET. Price checks cover plain limits only.'+
      (s.watched.length?' Watched '+s.watched.join(', ')+'.':''):
      s.strategy==='v2.9'?'Waiting for a verified v2.9 price check.':
      'This alert service has not verified the switch to Apex v2.9. Treat any alerts as unverified.';
    return [enabled?'This device is subscribed.':'This device needs setup.',modes[s.mode],source,
      Object.hasOwn(health,s.health)?health[s.health]:'Check status unavailable.',
      Number.isFinite(t)&&age>=0?'Last check '+clock.format(t)+' ET.'+(age>600000?' No recent check.':''):'Last check unknown.'].join(' ');
  }
  async function events(device,n) {
    const list=get('events');
    try {
      const result=await call(device,'events');
      if(!valid(n))return;
      if(!Array.isArray(result.events))fail();
      for(const e of result.events.slice(0,10)){
        if(typeof e.symbol!=='string'||!/^[A-Z][A-Z0-9.-]{0,9}$/.test(e.symbol)||!Number.isFinite(e.limit)||e.limit<=0||
           !Number.isFinite(Date.parse(e.at))||!['touch','review'].includes(e.kind))continue;
        const li=document.createElement('li'), title=document.createElement('strong'), note=document.createElement('small');
        title.textContent=e.symbol+' · Watched limit '+dollars.format(e.limit);
        const price=Number.isFinite(e.observed)&&e.observed>0?' at '+dollars.format(e.observed):'';
        note.textContent=(e.strategy==='v2.9'?'Apex v2.9':'Earlier source unverified')+' · '+clock.format(Date.parse(e.at))+' ET · IEX reported a trade'+price+' during this minute. '+
          (e.kind==='touch'?'The limit was touched.':'Review only.');
        li.append(title,note);list.append(li);
      }
      if(!list.children.length)list.textContent=result.events.length?'No readable observations.':'No recorded observations yet.';
    }catch{if(valid(n))list.textContent='Recent observations unavailable.';}
  }
  function busy(value){
    active=value;
    panel.querySelectorAll('button,input').forEach(b=>b.disabled=value);
  }
  // Button handlers start synchronously so the OS permission prompt keeps the
  // initiating tap. Never auto-retry an ambiguous request, especially a test.
  function action(id,fn){
    const n=epoch;
    get(id).onclick=async()=>{
      if(active||!valid(n))return;
      busy(true);
      try{await fn(n);}
      catch{if(valid(n))say(id==='test'?'Test delivery is unknown. Check Notification Center before trying again.':
        'Could not verify this change. Check the connection and refresh.');}
      finally{if(n===epoch)busy(false);}
    };
  }
  function pairing(){
    panel.innerHTML='<p>Use your own Worker address and its one-time PAIR_CODE. Never enter your dashboard password or a brokerage key.</p>'+
      '<label>Server address<input id="pa-origin" type="url" inputmode="url" placeholder="https://…workers.dev" autocomplete="off" autocapitalize="none" spellcheck="false"></label>'+
      '<label>Pairing code<input id="pa-code" type="password" aria-describedby="pa-count" autocomplete="off" autocapitalize="none" spellcheck="false"></label>'+
      '<p id="pa-count" aria-live="polite"></p>'+
      button('generate','Generate a new code')+
      '<div id="pa-generated" hidden><p>Copy this code only to your Cloudflare Worker’s <strong>PAIR_CODE</strong> production Secret. Choose Edit → Rotate, paste it and deploy before pairing. Pairing replaces any previous phone.</p>'+
      button('copy','Copy code for Cloudflare')+'</div>'+
      '<p id="pa-feedback" role="alert"></p>'+button('pair','Pair this device',true)+
      '<p><a href="https://github.com/mcdermottj639/portfolio-dashboard/blob/main/producer/price-alerts/setup.md" target="_blank" rel="noopener noreferrer">Setup and pairing help</a></p>';
    const input=get('code'),address=get('origin'),generated=get('generated');
    const feedback=text=>{get('feedback').textContent=text;};
    function count(){
      const code=input.value;
      const invalid=/[^A-Za-z0-9_-]/.test(code);
      get('count').textContent=code.length+' of 43 characters. '+(invalid?
        'Use only letters, digits, hyphens and underscores. Remove spaces.':keyText(code)?'Format looks right.':'Exactly 43 are required.');
      input.setAttribute('aria-invalid',String(!!code&&!keyText(code)));
    }
    count();
    input.oninput=()=>{generated.hidden=true;feedback('');count();};
    address.oninput=()=>feedback('');
    action('generate',()=>{
      if(input.value&&!confirm('Replace the code in this field? You will need to update PAIR_CODE in Cloudflare.'))return;
      const bytes=crypto.getRandomValues(new Uint8Array(32));
      input.value=btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
      count();generated.hidden=false;
      feedback('The app does not save this code. Copy it before closing this window.');
    });
    action('copy',async n=>{
      if(generated.hidden||!keyText(input.value))return;
      try{
        await navigator.clipboard.writeText(input.value);
        if(valid(n))feedback('Copied. Deploy PAIR_CODE in Cloudflare, then return here to pair. If the app reloaded, paste the same code. Clear your clipboard afterward.');
      }catch{if(valid(n))feedback('Could not copy. Allow clipboard access for Portfolio and tap Copy again.');}
    });
    action('pair',async n=>{
      let origin;
      try{origin=endpoint(address.value.trim());}
      catch{return feedback('Enter your full Worker address, such as https://worker.account.workers.dev, without a path or query.');}
      count();
      if(!keyText(input.value))return feedback(get('count').textContent);
      feedback('Checking the code with your Worker…');
      let reply;
      try{reply=await post(origin,'pair',{code:input.value});}
      catch(error){
        if(valid(n))feedback(error.status===403?
          'Code rejected (403). Check your Worker address and that its deployed PAIR_CODE Secret matches exactly, including capitals.':
          error.status===409?'Code already used (409). Generate a new code and deploy it as PAIR_CODE before pairing again.':
          'Could not confirm a response. Check the connection, Worker address and deployment. If the code was used, replace it.');
        return;
      }
      input.value='';generated.hidden=true;
      try{
        const {token,publicKey}=reply;
        if(!keyText(token))fail();
        vapid(publicKey);
        await save({origin,token,publicKey});
      }catch{
        if(valid(n)){
          count();
          feedback('Could not save this pairing. Check device storage, then generate and deploy a new PAIR_CODE. The previous code may have been used.');
        }
        return;
      }
      if(valid(n))await render('Paired. Allow notifications on this device next.');
    });
  }
  async function render(message='') {
    const n=++epoch;
    panel.replaceChildren();busy(false);say('');
    if(!visible()){say(unlocked?'Turn off privacy mode to view price alerts.':'Unlock the dashboard to view price alerts.');return;}
    const problem=support();
    if(problem){say(problem);return;}
    say('Checking this device…');
    try{
      const device=await restore();
      if(!valid(n))return;
      if(!device){say('This device is not paired.');pairing();return;}
      panel.innerHTML='<div class="pa-actions">'+button('refresh','Refresh')+button('remove','Disconnect')+'</div>'+
        '<p id="pa-state"></p><div class="pa-actions" id="pa-controls"></div>'+
        '<strong>Past observations</strong><ul id="pa-events" class="pa-list"></ul>';
      action('refresh',()=>render());
      // If the server was replaced or this device was revoked remotely, its
      // old token may no longer work. Local reset must not claim remote success.
      const recover=()=> {
        if(get('forget'))return;
        panel.insertAdjacentHTML('beforeend',button('forget','Reset local pairing'));
        action('forget',async k=>{
          if(!confirm('Remove the saved pairing from this device? This cannot revoke the server token. Rotate it on the server before pairing again.'))return;
          const r=await registration(),sub=await r.pushManager.getSubscription();
          if(sub && !await sub.unsubscribe())fail();
          await store('pair',null);await store('test',null);
          if(valid(k))await render();
        });
      };
      action('remove',async k=>{
        if(!confirm('Disconnect alerts on this device? Pairing again requires a new code.'))return;
        const r=await registration(),sub=await r.pushManager.getSubscription();
        if(sub && !await sub.unsubscribe())fail();
        const result=await call(device,'unsubscribe');
        if(result.subscribed!==false)fail();
        await store('pair',null);await store('test',null);
        if(valid(k))await render();
      });
      const [state,r,test]=await Promise.all([call(device,'status'),registration(),store('test')]).catch(()=>{if(valid(n))recover();fail();});
      const sub=await r.pushManager.getSubscription();
      if(!valid(n)||active)return;
      const key=vapid(device.publicKey);
      const current=sub && key.every((b,i)=>new Uint8Array(sub.options.applicationServerKey)[i]===b);
      const enabled=current && state.subscribed===true && Notification.permission==='granted';
      get('state').textContent=statusLine(state,enabled);
      say(message);
      if(Notification.permission==='denied'){
        say('Allow notifications for Portfolio in device settings, then refresh.');
      }else if(!enabled){
        get('controls').innerHTML=button('enable','Allow notifications',true);
        action('enable',async k=>{
          if(await Notification.requestPermission()!=='granted'){if(valid(k))say('Notifications were not allowed. Check device settings.');return;}
          if(!valid(k))return;
          if(sub && !current){
            if(!await sub.unsubscribe())fail();
          }
          const subscription=await r.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
          const result=await call(device,'subscribe',{subscription:subscription.toJSON()});
          if(result.subscribed!==true)fail();
          if(valid(k))await render('Subscription saved. Send a test to check delivery.');
        });
      }else{
        get('controls').innerHTML=(state.mode==='live'?'':button('test','Send a test'))+(test&&!state.confirmed?button('confirm','I received the test',true):'');
        if(state.confirmed&&!message)say('Test receipt confirmed for this device.');
        if(get('test'))action('test',async k=>{
          const result=await call(device,'test');
          if(result.requested!==true)fail();
          if(valid(k))await render('Test requested. Open the notification when it arrives, or refresh after receipt.');
        });
        if(get('confirm'))action('confirm',async k=>{
          const result=await call(device,'confirm',{id:test});
          if(result.confirmed!==true)fail();
          await store('test',null);
          if(valid(k))await render('Test receipt recorded. Automatic sending follows the server setting.');
        });
      }
      await events(device,n);
    }catch{if(valid(n))say('Status unavailable. Check your connection and reopen the updated Home Screen app.');}
  }
  function show(){
    if(!dialog){
      dialog=document.createElement('dialog');dialog.id='pa-dialog';dialog.setAttribute('aria-labelledby','pa-title');
      dialog.innerHTML='<header><h2 id="pa-title">Apex price alerts</h2>'+button('close','Close')+'</header>'+
        '<p>Checks run every five minutes during market hours when configured. IEX covers one exchange and can miss trades. A price touch may have passed. Verify eligibility and orders separately.</p>'+
        '<p role="status" aria-live="polite"></p><section class="pa-sensitive"></section>';
      document.body.append(dialog);panel=dialog.querySelector('section');notice=dialog.querySelector('[role=status]');
      get('close').onclick=()=>dialog.close();
      dialog.onclose=()=>{epoch++;panel.replaceChildren();say('');};
      // Do not leave a pairing code in the back/forward page cache.
      window.addEventListener('pagehide',()=>{if(dialog.open){panel.replaceChildren();dialog.close();}});
      let hidden=privateMode();
      new MutationObserver(()=>{
        if(hidden===privateMode())return;
        hidden=privateMode();
        if(dialog.open)render();
      }).observe(document.documentElement,{attributes:true,attributeFilter:['class']});
    }
    if(!dialog.open)dialog.showModal();
    render();
  }
  document.addEventListener('click',e=>{if(e.target.closest?.('[data-price-alerts]'))show();});
  window.addEventListener('pf-dashboard-unlocked',()=>{
    unlocked=true;
    const url=new URL(location.href);
    if(url.searchParams.get('price-alert')==='1'){
      url.searchParams.delete('price-alert');
      history.replaceState(history.state,'',url);
      show();
    }else if(dialog?.open)render();
  },{once:true});
})();
