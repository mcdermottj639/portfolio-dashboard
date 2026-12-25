// Writes ../data.json. If PF_PASSPHRASE is set in the environment, the payload is
// AES-GCM encrypted (key derived from the passphrase via PBKDF2) into a small envelope;
// otherwise it's written as plaintext (handy for local dev with the fake sample).
// The PWA shim in index.html decrypts with the identical scheme — keep them in sync.
import { writeFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const subtle = globalThis.crypto.subtle;
const ITER = 150000;
const b64 = (u8) => Buffer.from(u8).toString('base64');
const b64d = (s) => new Uint8Array(Buffer.from(s, 'base64'));

async function deriveKey(pass, salt, usage) {
  const km = await subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' },
    km, { name: 'AES-GCM', length: 256 }, false, usage);
}

// data.json has two forms. v 1 is the encrypted text. v 2 says zip "gzip": the same text, gzipped before it was
// encrypted, which makes the file several times smaller. Returns 'text' or 'gzip', and null for anything else:
// a reader never guesses. The number goes up with the new field because an app or script from before it checks
// only the number. It then keeps what it has, where the field alone would look like a wrong passphrase.
export function snapshotForm(env) {
  if (env?.enc !== 1 || env.iter !== ITER) return null;
  return env.v === 1 && env.zip === undefined ? 'text' : env.v === 2 && env.zip === 'gzip' ? 'gzip' : null;
}

// Everything written is v 2. v 1 is still read: a phone can hold one, and so does the history. Only tests write it.
export async function encryptEnvelope(plaintext, pass, { zip = true } = {}) {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pass, salt, ['encrypt']);
  const text = new TextEncoder().encode(plaintext);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, zip ? gzipSync(text, { level: 9 }) : text);
  return { enc: 1, ...(zip ? { v: 2, zip: 'gzip' } : { v: 1 }), iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}

export async function decryptEnvelope(env, pass) {
  const form = snapshotForm(env);
  if (!form) throw new Error('Unsupported snapshot form');
  const key = await deriveKey(pass, b64d(env.salt), ['decrypt']);
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: b64d(env.iv) }, key, b64d(env.ct));
  return JSON.parse(new TextDecoder().decode(form === 'gzip' ? gunzipSync(new Uint8Array(pt)) : pt));
}

export async function emit(dataObj) {
  const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'data.json');
  const pass = process.env.PF_PASSPHRASE;
  const plaintext = JSON.stringify(dataObj);
  if (pass) {
    const file = JSON.stringify(await encryptEnvelope(plaintext, pass));
    writeFileSync(out, file);
    console.log('emitted ENCRYPTED data.json (' + plaintext.length + ' characters plaintext → ' + file.length + ' locked)');
  } else {
    writeFileSync(out, plaintext);
    console.log('emitted PLAINTEXT data.json (no PF_PASSPHRASE set — dev mode)');
  }
}
