// A separate, single-owner price notifier. No dashboard credentials, broker
// access, LLM, public tick endpoint or changes to the private approval protocol.
import {requestReview} from './wake.mjs';
import {scanPrices,isWindow} from './feed.mjs';
import {sendPush,validateSubscription} from './push.mjs';

const site='https://mcdermottj639.github.io';
const paths=new Set(['/pair','/subscribe','/unsubscribe','/test','/confirm','/status','/events']);
const internal='https://private.invalid/tick';
const encoder=new TextEncoder();
const iso=t=>new Date(t).toISOString();
const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const digest=async s=>b64(await crypto.subtle.digest('SHA-256',encoder.encode(s)));
const valid=s=>typeof s==='string' && /^[a-zA-Z0-9_-]{43}$/.test(s);
function equal(a,b){
  if(!valid(a)||!valid(b))return false;
  let diff=0;
  for(let i=0;i<43;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
function json(data,status=200){
  return Response.json(data,{status,headers:{
    'Cache-Control':'no-store','Access-Control-Allow-Origin':site,
    'Access-Control-Allow-Headers':'Authorization, Content-Type',
    'Access-Control-Allow-Methods':'POST, OPTIONS','X-Content-Type-Options':'nosniff'
  }});
}
const error=(status=400)=>json({error:'unavailable'},status);
const stub=env=>env.ALERTS.get(env.ALERTS.idFromName('owner'));
export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(!paths.has(url.pathname)||url.search||request.headers.get('Origin')!==site)return error(403);
    if(request.method==='OPTIONS')return json({});
    if(request.method!=='POST'||request.headers.get('Content-Type')?.split(';')[0]!=='application/json')return error();
    // Forward only the fixed path. A client cannot address the internal tick.
    try{return await stub(env).fetch(new Request('https://private.invalid'+url.pathname,request));}
    catch{return error(503);}
  },
  async scheduled(controller,env){
    const now=Date.now();
    if(!isWindow(now)||now-controller.scheduledTime>=300000)return;
    const res=await stub(env).fetch(internal,{method:'POST'});
    if(!res.ok)throw Error('Price coverage incomplete');
  }
};

async function keys(){
  const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  return {VAPID_PUBLIC:b64(await crypto.subtle.exportKey('raw',pair.publicKey)),
    VAPID_PRIVATE:(await crypto.subtle.exportKey('jwk',pair.privateKey)).d};
}
function cutover(env){
  const s=env.PRICE_OWNER_FROM;
  const t=Date.parse(s);
  return Number.isFinite(t)&&iso(t).replace('.000Z','Z')===s&&t%3600000===0?t:Infinity;
}
function mode(state,env,now){
  if(env.PRICE_DISABLED==='1')return 'off';
  // A new device or replacement subscription must be commissioned again.
  return state.subscription && state.confirmedAt && Date.parse(state.confirmedAt)<cutover(env)
    && now>=cutover(env)?'live':'shadow';
}
async function body(req){
  if(!req.body)throw Error();
  const reader=req.body.getReader(), chunks=[];
  let size=0;
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.length;
    if(size>8192){await reader.cancel();throw Error();}
    chunks.push(...value);
  }
  const obj=JSON.parse(new TextDecoder().decode(new Uint8Array(chunks)));
  if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error();
  return obj;
}

export class PrivateAlerts {
  constructor(ctx,env){
    this.store=ctx.storage;
    this.env=env;
    this.queue=Promise.resolve();
    this.scan=scanPrices;
    this.send=sendPush;
    this.clock=Date.now;
  }
  // Serialize pair, revoke and ticks even across network awaits. Durable
  // reservations survive restarts. Never replay a send with unknown outcome.
  fetch(req){
    const run=this.queue.then(()=>this.handle(req)).catch(()=>error(503));
    this.queue=run.then(()=>{});
    return run;
  }
  async handle(req){
    const path=new URL(req.url).pathname, now=this.clock();
    const state=await this.store.get('device')??{};
    const save=()=>this.store.put('device',state);
    if(req.url===internal)return this.tick(state);
    let input;
    try{input=await body(req);}catch{return error();}
    if(path==='/pair'){
      if(!equal(input.code,this.env.PAIR_CODE))return error(403);
      const used=await digest(input.code);
      if(await this.store.get('used:'+used))return error(409);
      const token=random();
      const pair=state.keys??await keys();
      // Consuming a replacement code invalidates the old device atomically.
      await this.store.put({['used:'+used]:true,device:{keys:pair,token:await digest(token)}});
      return json({token,publicKey:pair.VAPID_PUBLIC});
    }
    const token=/^Bearer ([a-zA-Z0-9_-]{43})$/.exec(req.headers.get('Authorization')||'')?.[1];
    if(!token||!equal(await digest(token),state.token))return error(403);
    if(path==='/subscribe'){
      let sub;
      try{sub=validateSubscription(input.subscription);}catch{return error();}
      if(JSON.stringify(sub)!==JSON.stringify(state.subscription)){
        state.subscription=sub;
        delete state.expired;
        delete state.confirmedAt;
        delete state.test;
        await save();
      }
    }else if(path==='/unsubscribe'){
      await this.store.put('device',{keys:state.keys});
      return json({mode:'off',subscribed:false,confirmed:false,strategy:'v2.9',checkedStrategy:null,lastScan:null,watched:[],
        feed:'iex',lastCheck:null,health:'pending'});
    }else if(path==='/test'){
      if(!state.subscription||this.env.PRICE_DISABLED==='1'||mode(state,this.env,now)==='live')return error(409);
      if(state.test && now-Date.parse(state.test.at)<60000)return error(429);
      const id=random();
      state.test={id,at:iso(now)};
      delete state.confirmedAt;
      await save();
      const result=await this.deliver(state,{type:'test',id});
      state.test.result=result;
      await save();
      if(result!=='accepted')return error(502);
    }else if(path==='/confirm'){
      if(!state.subscription||!equal(input.id,state.test?.id)||state.test.result!=='accepted'||
         now-Date.parse(state.test.at)>86400000)return error(409);
      state.confirmedAt??=iso(now);
      await save();
    }else if(path==='/events'){
      return json({events:(await this.store.get('history')??[]).map(({strategy,symbol,limit,at,kind,observed})=>({strategy,symbol,limit,at,kind,observed}))});
    }else if(path!=='/status')return error(404);
    const last=await this.store.get('last');
    let health=last?.health??'pending';
    if(isWindow(now)&&(!last||now-Date.parse(last.at)>600000))health='gap';
    if(state.expired)health='expired';
    if(state.test?.result==='uncertain')health='uncertain';
    return json({mode:mode(state,this.env,now),subscribed:!!state.subscription,confirmed:!!state.confirmedAt,
      strategy:'v2.9',checkedStrategy:last?.strategy??null,lastScan:last?.scan??null,watched:last?.watched??[],
      feed:'iex',lastCheck:last?.at??null,health,...(path==='/test'?{requested:true}:{})});
  }
  async deliver(state,payload){
    try{
      const status=await this.send(state.subscription,payload,{...state.keys,VAPID_SUBJECT:this.env.VAPID_SUBJECT});
      if(status>=200&&status<300)return 'accepted';
      if(status===404||status===410){
        delete state.subscription;
        delete state.confirmedAt;
        state.expired=true;
        return 'expired';
      }
    }catch{/* Retain the reservation even on timeout. */}
    return 'uncertain';
  }
  async tick(state){
    const now=this.clock(), env=this.env;
    if(!isWindow(now)||env.PRICE_DISABLED==='1')return json({});
    const last=await this.store.get('last');
    if(last&&Math.floor(Date.parse(last.at)/300000)===Math.floor(now/300000))return json({});
    const record={at:iso(now),health:'gap'};
    await this.store.put('last',record);
    const {status,events,strategy,scan,watched,reviewAt}=await this.scan(env,now);
    if(strategy!=='v2.9'||!(Date.parse(scan)<=now)||!Array.isArray(watched)||
       !['ok','partial','empty'].includes(status)||!Array.isArray(events))return error(503);
    Object.assign(record,{health:status,strategy,scan,watched});
    const muted=(env.PRICE_SUPPRESS||'').split(',').filter(Boolean);
    if(!muted.every(k=>/^[a-f0-9]{64}$/.test(k)))return error(503);
    const history=await this.store.get('history')??[];
    for(const event of events){
      const {key,symbol,limit,at,kind}=event;
      if(!watched.includes(symbol)||!/^[a-f0-9]{64}$/.test(key)||!/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)||
        !Number.isFinite(limit)||limit<=0||!(Date.parse(at)<=now)||!['touch','review'].includes(kind))return error(503);
      const name='seen:'+key;
      const previous=await this.store.get(name);
      if(previous){
        if(previous.result==='uncertain')record.health='uncertain';
        continue;
      }
      const active=!muted.includes(key) && mode(state,env,this.clock())==='live' && Date.parse(at)>=cutover(env);
      const attempt={at:iso(this.clock()),result:active?'uncertain':'observed'};
      history.unshift({strategy,symbol,limit,at,kind,observed:event.observed});
      history.length=Math.min(history.length,50);
      // Never replay shadow observations on cutover, including on device rotation.
      await this.store.put({[name]:attempt,history});
      if(active){
        const id=random();
        attempt.result=await this.deliver(state,{type:'touch',id});
        if(attempt.result!=='accepted')record.health=attempt.result;
        await this.store.put({[name]:attempt,device:state});
      }
    }
    await this.store.put('last',record);
    if(events.length&&state.confirmedAt&&state.subscription&&!state.expired)
      await requestReview(this.store,env,reviewAt,this.clock());
    return json({},['expired','uncertain'].includes(record.health)?503:200);
  }
}
