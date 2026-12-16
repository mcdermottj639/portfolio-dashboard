// Private, serialized sender adapter. Only the task can conditionally persist the
// ledger, read the live handoff and broker, send a push, or verify receipt.
import {createHash, randomBytes} from 'node:crypto';
import {readFileSync, writeFileSync, rmSync, unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {verifyLive} from './apex-dispatch-publication.mjs';
import {prepare, unsent, expiryLine} from './apex-ready.mjs';
import {strictSession, etDate} from './market.mjs';

const TEST = 'Apex notification test • No trade or action. Please confirm receipt and whether the dashboard was closed.';
const testKey = 'apex-phone-test-1';
const hex = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function requireTrue(ok) {
  if (!ok) throw new Error('Dispatch withheld');
}
const iso = ms => new Date(ms).toISOString();
function time(s) {
  const n = Date.parse(s);
  requireTrue(Number.isFinite(n) && iso(n) === s);
  return n;
}

export function owner(text, now) {
  if (typeof text !== 'string') return null;
  for (const line of text.split(/\r?\n/)) {
    const m = /^APEX_ENTRY_OWNER (GPT|CLAUDE) (\d{4}-\d\d-\d\dT\d\d:00:00Z)$/.exec(line);
    if (!m) continue;
    const t = Date.parse(m[2]);
    if (t <= now && iso(t).replace('.000Z','Z') === m[2]) return m[1];
  }
  return null;
}

function validate(ledger) {
  const {schema, delivered, uncertain, attempts} = ledger;
  requireTrue(schema === 1 && Array.isArray(delivered) && Array.isArray(uncertain) &&
    attempts && typeof attempts === 'object' && !Array.isArray(attempts));
  // Never copy an unrecognized private field into durable storage.
  requireTrue(Object.keys(ledger).every(k => ['schema','delivered','uncertain','attempts'].includes(k)));
  const keys = [...delivered, ...uncertain];
  requireTrue(keys.every(hex) && new Set(keys).size === keys.length);
  for (const [key,a] of Object.entries(attempts)) {
    requireTrue(hex(a.nonce) && Number.isFinite(time(a.at)));
    const allowed = ['nonce','at','confirmedAt'];
    if (key !== testKey) {
      requireTrue(keys.includes(key) && delivered.includes(key) === !!a.confirmedAt);
      if (!a.confirmedAt) {
        requireTrue(hex(a.candidateHash) && hex(a.publicationHash));
        allowed.push('candidateHash','publicationHash');
      }
    }
    requireTrue(Object.keys(a).every(k => allowed.includes(k)));
    if (a.confirmedAt !== undefined) requireTrue(time(a.confirmedAt) >= time(a.at));
  }
}

// Ownership is re-read after the durable write. Bound any resulting payload
// to this hour, as ownership can transfer at the next whole UTC hour.
function checkOwner(input, test, now, since = 0) {
  const read = time(input.readAt);
  requireTrue(since <= read && read <= now && now-read < 60000 &&
    owner(input.ownerText,now) === (test ? 'GPT' : 'CLAUDE'));
  if (!test) requireTrue(time(input.ledger.attempts[testKey]?.confirmedAt) <= now);
}

function published(input, batch, now) {
  const {key, publication:p} = input;
  requireTrue(hex(key) && p.generatedAt === batch.generatedAt && p.dashboardParity === true &&
    hex(p.builtHash) && p.builtHash === p.mainHash && p.mainHash === p.servedHash &&
    hex(p.scanHash) && p.scanHash === p.mainScanHash && p.scanHash === p.servedScanHash);
  requireTrue(batch.candidates.filter(c => c.key === key).length === 1);
  const c = unsent(batch, [], now).find(c => c.key === key);
  requireTrue(c && Number.isSafeInteger(c.qty) && c.qty > 0);
  return c;
}

// Emit uses regenerated message text only. The original candidate bounds
// expiry and size even if later evidence would permit a larger, longer ticket.
function livePayload(input, batch, attempt, now) {
  const original = published(input,batch,now);
  const {fresh, publication:p} = input;
  requireTrue(digest(p) === attempt.publicationHash && digest(original) === attempt.candidateHash);
  requireTrue(digest([fresh.scan,fresh.legacy]) === p.scanHash);
  const current = prepare(fresh,now).find(c => c.key === input.key);
  requireTrue(current && current.qty === original.qty && current.symbol === original.symbol &&
    current.scan === original.scan);
  const proof = fresh.data.main.apexChecks[current.symbol];
  // prepare requires a regular trade inside its original five-minute lifetime.
  // A trade may predate the reservation, while the executable ask must be new.
  requireTrue([proof.accountAt,proof.ordersAt,proof.askAt,proof.checkedAt,fresh.data.main.apexLiveChecks[current.symbol].tradableAt].every(t => Date.parse(t) >= time(attempt.at)));
  const close = strictSession(etDate(new Date(now)))?.closeAt;
  const expires = Math.min(close,Date.parse(original.until),Date.parse(current.until));
  requireTrue(expires > now);
  const lines = current.message.split('\n');
  const deadlines = lines.filter(line => line.startsWith('Check expires by '));
  requireTrue(deadlines.length === 1 && deadlines[0] === expiryLine(Date.parse(current.until)));
  lines[lines.indexOf(deadlines[0])] = expiryLine(expires);
  return {message:lines.join('\n'), expires};
}

export function stage(dir, operation, now=Date.now(), verifiedInput=null) {
  const file = name => join(dir,'apex-'+name+'-private.json');
  const read = name => JSON.parse(readFileSync(file(name),'utf8'));
  const write = (name,value) => writeFileSync(file(name),JSON.stringify(value),{mode:0o600,flag:'wx'});
  for (const name of ['push','next']) rmSync(file(name),{force:true});
  const input = verifiedInput ?? read('dispatch'), {ledger} = input;
  validate(ledger);
  const key = operation === 'test' ? testKey : input.key;
  const test = key === testKey;
  requireTrue(test || hex(key));
  const a = ledger.attempts[key];

  if (operation === 'ack') {
    requireTrue(a && a.nonce === input.nonce && !a.confirmedAt && input.confirmed === true &&
      time(a.at) <= time(input.confirmedAt) && time(input.confirmedAt) <= now);
    if (test) requireTrue(input.ownerConfirmedClosedReceipt === true);
    else {
      requireTrue(ledger.uncertain.includes(key));
      ledger.uncertain = ledger.uncertain.filter(k => k !== key);
      ledger.delivered.push(key);
    }
    ledger.attempts[key] = {nonce:a.nonce,at:a.at,confirmedAt:input.confirmedAt};
    return write('next',ledger);
  }

  if (operation === 'reserve' || operation === 'test') {
    checkOwner(input,test,now);
    requireTrue(!a && test === (operation === 'test'));
    const attempt = {nonce:randomBytes(32).toString('hex'),at:iso(now)};
    if (!test) {
      requireTrue(!ledger.delivered.includes(key) && !ledger.uncertain.includes(key));
      attempt.candidateHash = digest(published(input,read('ready'),now));
      attempt.publicationHash = digest(input.publication);
      ledger.uncertain.push(key);
    }
    ledger.attempts[key] = attempt;
    // Keep this one-use local ticket in the originating checkout only. A
    // competing writer's reservation will have a different random nonce.
    write('ticket',{key,ledger});
    return write('next',ledger);
  }

  requireTrue(operation === 'emit');
  const ticket = read('ticket');
  unlinkSync(file('ticket')); // Only one caller can consume this file.
  requireTrue(input.conditionalWriteVerified === true && ticket.key === key &&
    isDeepStrictEqual(ticket.ledger,ledger) && a && !a.confirmedAt && now-time(a.at) < 300000);
  checkOwner(input,test,now,time(a.at));
  const payload = test ? {message:TEST,expires:Infinity} : livePayload(input,read('ready'),a,now);
  const until = Math.min(payload.expires,now+15000,(Math.floor(now/3600000)+1)*3600000);
  write('push',{key,nonce:a.nonce,until:iso(until),message:payload.message});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const dir=fileURLToPath(new URL('./raw/',import.meta.url)), op=process.argv[2];
    for(const name of ['push','next'])rmSync(join(dir,'apex-'+name+'-private.json'),{force:true});
    const read=name=>JSON.parse(readFileSync(join(dir,'apex-'+name+'-private.json'),'utf8'));
    const input=read('dispatch');
    if(op==='reserve'||(op==='emit'&&input.key!==testKey)){
      requireTrue(input.dashboardParity===true);
      input.publication={...await verifyLive(read('ready'),input.key),dashboardParity:true};
    }
    stage(dir,op,Date.now(),input);
    console.log('Private staging complete. Follow the dispatch protocol.');
  } catch {
    console.error('Dispatch withheld. Discard staged outputs and reconcile private state.');
    process.exitCode = 1;
  }
}
