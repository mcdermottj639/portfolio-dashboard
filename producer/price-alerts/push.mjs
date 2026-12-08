// Single-recipient Web Push using only Workers/Node Web Crypto. The transport
// cannot establish handset delivery. The caller owns reservations and receipts.
const origins = new Set([
  'https://web.push.apple.com',
  'https://fcm.googleapis.com',
  'https://updates.push.services.mozilla.com',
]);
const utf8 = s => new TextEncoder().encode(s);
const join = (...parts) => {
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return bytes;
};
const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
function check(ok) {
  if (!ok) throw Error('Invalid Web Push input');
}
function decode(s, length) {
  check(typeof s === 'string' && s.length === Math.ceil(length * 4 / 3) && /^[A-Za-z0-9_-]+$/.test(s));
  const bytes = Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')), c => c.charCodeAt(0));
  check(bytes.length === length && encode(bytes) === s);
  return bytes;
}

// Reject invalid uncompressed SEC1 points synchronously, before storing a
// subscription. Web Crypto also validates the point when importing it for ECDH.
function point(encoded) {
  const bytes = decode(encoded, 65);
  const coordinate = start => bytes.slice(start, start + 32).reduce((n,b) => (n << 8n) + BigInt(b), 0n);
  const x = coordinate(1), y = coordinate(33);
  const p = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
  const b = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
  check(bytes[0] === 4 && x < p && y < p && (y*y - x*x*x + 3n*x - b) % p === 0n);
  return bytes;
}

export function validateSubscription(subscription) {
  try {
    const {endpoint, expirationTime = null, keys: {auth, p256dh}} = subscription;
    check(typeof endpoint === 'string' && endpoint.length <= 4096);
    const url = new URL(endpoint);
    check(origins.has(url.origin) && url.href === endpoint && !url.username && !url.password &&
      !endpoint.includes('#') && !url.search && url.pathname.length > 1);
    check(expirationTime === null || (Number.isSafeInteger(expirationTime) && expirationTime > Date.now()));
    decode(auth,16);
    point(p256dh);
    return {endpoint, expirationTime, keys:{auth,p256dh}};
  } catch {
    // URL parse errors can include the private endpoint.
    throw Error('Invalid Web Push subscription');
  }
}

async function hkdf(material, salt, info, bits) {
  const key = await crypto.subtle.importKey('raw', material, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},key,bits));
}

// RFC 8291 sections 3–4 and RFC 8188. A fresh ECDH pair and salt protect
// each message. The only record is also the final record (delimiter 0x02).
async function encrypt(keys, message) {
  const ecdh = {name:'ECDH',namedCurve:'P-256'};
  const ua = decode(keys.p256dh,65);
  const receiver = await crypto.subtle.importKey('raw', ua, ecdh, false, []);
  const sender = await crypto.subtle.generateKey(ecdh, false, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw',sender.publicKey));
  const shared = await crypto.subtle.deriveBits({name:'ECDH',public:receiver},sender.privateKey,256);
  const ikm = await hkdf(shared,decode(keys.auth,16),join(utf8('WebPush: info\0'),ua,pub),256);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await hkdf(ikm,salt,utf8('Content-Encoding: aes128gcm\0'),128);
  const iv = await hkdf(ikm,salt,utf8('Content-Encoding: nonce\0'),96);
  const aes = await crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt']);
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv},aes,join(message,[2]));
  return join(salt,[0,0,16,0,pub.length],pub,new Uint8Array(encrypted)); // rs = 4096
}

// RFC 8292. The signing key stays separate from the ephemeral ECDH keys.
async function authorize(aud, env) {
  const {VAPID_PUBLIC:pub,VAPID_PRIVATE:d,VAPID_SUBJECT:sub} = env;
  const bytes = point(pub);
  decode(d,32);
  check(typeof sub === 'string' && sub.length <= 254 && /^mailto:[^\s@?#]+@[^\s@?#]+\.[^\s@?#]+$/.test(sub));
  const algorithm = {name:'ECDSA',namedCurve:'P-256'};
  const jwk = {kty:'EC',crv:'P-256',x:encode(bytes.slice(1,33)),y:encode(bytes.slice(33)),d};
  const key = await crypto.subtle.importKey('jwk',jwk,algorithm,false,['sign']);
  const part = x => encode(utf8(JSON.stringify(x)));
  const token = part({typ:'JWT',alg:'ES256'})+'.'+part({aud,exp:Math.floor(Date.now()/1000)+3600,sub});
  const signature = await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,utf8(token));
  return 'vapid t='+token+'.'+encode(new Uint8Array(signature))+', k='+pub;
}

export async function sendPush(subscription, payload, env, fetcher=fetch) {
  try {
    const {endpoint, keys} = validateSubscription(subscription);
    const {type,id} = payload;
    check((type === 'test' || type === 'touch') && typeof id === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(id));
    const body = await encrypt(keys,utf8(JSON.stringify({type,id})));
    const authorization = await authorize(new URL(endpoint).origin,env);
    const response = await fetcher(endpoint,{
      method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
      headers:{authorization,'Content-Type':'application/octet-stream','Content-Encoding':'aes128gcm',
        TTL:'300',Urgency:'high'},body,
    });
    return response.status;
  } catch {
    // The caller must quarantine ambiguous sends, including timeouts.
    throw Error('Web Push request unconfirmed');
  }
}
