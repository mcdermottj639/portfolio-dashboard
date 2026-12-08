import test from 'node:test';
import assert from 'node:assert/strict';
import {createECDH, createPublicKey, createDecipheriv, hkdfSync, randomBytes, verify} from 'node:crypto';
import {sendPush, validateSubscription} from './price-alerts/push.mjs';

const b64 = bytes => bytes.toString('base64url');
const decode = s => Buffer.from(s,'base64url');
const json = s => JSON.parse(decode(s));
function pair() {
  const key = createECDH('prime256v1');
  key.generateKeys();
  return key;
}
function fixture(host='web.push.apple.com') {
  const device = pair(), signer = pair();
  const env = {
    VAPID_PUBLIC:b64(signer.getPublicKey()),
    VAPID_PRIVATE:b64(Buffer.concat([Buffer.alloc(32),signer.getPrivateKey()]).subarray(-32)),
    VAPID_SUBJECT:'mailto:example@example.org',
  };
  const subscription = {
    endpoint:'https://'+host+'/private-token',
    keys:{auth:b64(randomBytes(16)),p256dh:b64(device.getPublicKey())},
  };
  return {device,env,subscription};
}
const payload = {type:'touch',id:'a'.repeat(64)};

// Decode with Node's classic crypto primitives, independently of the sender.
function receive({device,subscription}, body) {
  const data = Buffer.from(body), salt=data.subarray(0,16);
  assert.equal(data.readUInt32BE(16),4096);
  assert.equal(data[20],65);
  const pub=data.subarray(21,86);
  const info=Buffer.concat([Buffer.from('WebPush: info\0'),device.getPublicKey(),pub]);
  const ikm=hkdfSync('sha256',device.computeSecret(pub),decode(subscription.keys.auth),info,32);
  const derive=(name,n)=>hkdfSync('sha256',ikm,salt,'Content-Encoding: '+name+'\0',n);
  const aes=createDecipheriv('aes-128-gcm',derive('aes128gcm',16),derive('nonce',12));
  aes.setAuthTag(data.subarray(-16));
  const plain=Buffer.concat([aes.update(data.subarray(86,-16)),aes.final()]);
  assert.equal(plain.at(-1),2);
  return JSON.parse(plain.subarray(0,-1));
}

test('receiver authenticates one encrypted record and VAPID signature with origin audience',async()=>{
  for (const host of ['web.push.apple.com','fcm.googleapis.com','updates.push.services.mozilla.com']) {
    const f=fixture(host), {subscription,env}=f;
    const status = await sendPush(subscription,{...payload,privateDetail:'never include'},env,async (url,options)=>{
      assert.equal(url,subscription.endpoint);
      assert.equal(options.redirect,'error');
      assert.equal(options.method,'POST');
      assert.ok(options.signal instanceof AbortSignal);
      assert.equal(options.headers['Content-Encoding'],'aes128gcm');
      assert.equal(options.headers.TTL,'300');
      const [,header,claims,sig,publicKey]=/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(options.headers.authorization);
      assert.equal(publicKey,env.VAPID_PUBLIC);
      assert.deepEqual(json(header),{typ:'JWT',alg:'ES256'});
      const {aud,exp,sub}=json(claims);
      assert.equal(aud,'https://'+host);
      assert.equal(sub,env.VAPID_SUBJECT);
      assert.ok(Math.abs(exp-Date.now()/1000-3600)<5);
      const point=decode(publicKey);
      const key=createPublicKey({format:'jwk',key:{kty:'EC',crv:'P-256',
        x:b64(point.subarray(1,33)),y:b64(point.subarray(33))}});
      assert.ok(verify('sha256',Buffer.from(header+'.'+claims),{key,dsaEncoding:'ieee-p1363'},decode(sig)));
      assert.notDeepEqual(Buffer.from(options.body.subarray(21,86)),point);
      assert.deepEqual(receive(f,options.body),payload);
      const tampered=options.body.slice();
      tampered[87]^=1;
      assert.throws(()=>receive(f,tampered));
      return new Response(null,{status:201});
    });
    assert.equal(status,201);
  }
});

test('each request gets a new sender key and salt, including tests',async()=>{
  const f=fixture(), bodies=[], probe={type:'test',id:'manual-test'};
  for (let i=0;i<2;i++) {
    const status=await sendPush(f.subscription,probe,f.env,async (_,options)=>{
      assert.deepEqual(receive(f,options.body),probe);
      bodies.push(options.body);
      return new Response(null,{status:410});
    });
    assert.equal(status,410);
  }
  assert.notDeepEqual(bodies[0].slice(0,16),bodies[1].slice(0,16));
  assert.notDeepEqual(bodies[0].slice(21,86),bodies[1].slice(21,86));
});

test('reject arbitrary destinations, malformed keys, expired subscriptions and unsafe payloads',async()=>{
  const {subscription:s,env}=fixture();
  assert.deepEqual(validateSubscription({...s,extra:1}),{...s,expirationTime:null});
  const refuse=async()=>{throw Error('unexpected request');};
  const bad=['http://web.push.apple.com/token','https://web.push.apple.com.invalid/token',
    'https://web.push.apple.com@localhost/token','https://user@web.push.apple.com/token',
    'https://web.push.apple.com:444/token','https://web.push.apple.com/','https://web.push.apple.com/token#extra',
    'https://127.0.0.1/private','not a URL'];
  for(const endpoint of bad)assert.throws(()=>validateSubscription({...s,endpoint}),/^Error: Invalid Web Push subscription$/);
  for(const patch of [{expirationTime:0},{keys:null},{keys:{...s.keys,auth:'bad'}},
    {keys:{...s.keys,p256dh:b64(Buffer.concat([Buffer.of(4),Buffer.alloc(64)]))}}])
    assert.throws(()=>validateSubscription({...s,...patch}));
  let calls=0;
  const count=()=>{calls++;return refuse();};
  for(const patch of [{VAPID_SUBJECT:'bad'},{VAPID_PRIVATE:'bad'},{VAPID_PUBLIC:'bad'}])
    await assert.rejects(sendPush(s,payload,{...env,...patch},count));
  for(const patch of [{type:'order'},{id:'a string'},{id:'x'.repeat(129)}])
    await assert.rejects(sendPush(s,{...payload,...patch},env,count));
  assert.equal(calls,0);
});

test('uncertain transport errors are sanitized and never retried',async()=>{
  const {subscription,env}=fixture();
  let calls=0;
  await assert.rejects(sendPush(subscription,payload,env,async()=>{
    calls++;
    throw Error(subscription.endpoint+' private transport detail');
  }),/^Error: Web Push request unconfirmed$/);
  assert.equal(calls,1);
});
