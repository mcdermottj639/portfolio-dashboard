import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {setup,wrangler,npmCommand} from './price-alerts/setup.mjs';
import {isWindow} from './price-alerts/feed.mjs';

const account='b'.repeat(32),key='PKsynthetic123',secret='fakeSecretValue123';
function fixture(answers=[account,'FREE','owner@example.org',key,secret]){
  const calls=[],output=[],questions=[];
  return {calls,output,questions,prompt:async(label,hidden)=>{questions.push(hidden);return answers.shift();},
    show:s=>output.push(s),run:(...args)=>calls.push(args)};
}

const config=JSON.parse(readFileSync(new URL('./price-alerts/wrangler.jsonc',import.meta.url),'utf8'));

test('the Worker configuration enables redirect rejection for price reads and Web Push',()=>{
  // Before 2026-12-22, Workers reject redirect: 'error' before sending the
  // initial request unless this flag is enabled. Keep credentials off redirects.
  // https://developers.cloudflare.com/workers/configuration/compatibility-flags/#reject-redirects-in-fetch
  assert.equal(config.compatibility_date,'2026-06-01');
  assert.deepEqual(config.compatibility_flags,['fetch_redirect_error']);
});

test('Cloudflare schedules Monday through Friday across both Eastern time offsets',()=>{
  // Cloudflare counts Sunday as 1, so a numeric 1-5 range skips Friday.
  assert.deepEqual(config.triggers.crons,['*/5 13-21 * * MON-FRI']);
  for(const stamp of ['2026-07-10T13:35Z','2026-07-10T20:05Z',
    '2026-12-11T14:35Z','2026-12-11T21:05Z']){
    assert.equal(isWindow(Date.parse(stamp)),true,stamp);
  }
  for(const stamp of ['2026-12-11T21:10Z','2026-12-12T16:00Z','2026-12-13T16:00Z']){
    assert.equal(isWindow(Date.parse(stamp)),false,stamp);
  }
});

test('first setup uses browser login, confirms account and deploys before secret upload',async()=>{
  const f=fixture();
  await setup([],f);
  assert.deepEqual(f.calls.map(c=>c[0][0]),['login','whoami','deploy','secret']);
  assert.deepEqual(f.questions.slice(-3),[true,true,true]);
  assert.equal(f.calls[2][1],account);
  const [args,id,payload]=f.calls[3];
  assert.equal(id,account);
  assert.equal(args[1],'bulk');
  assert.equal(payload.ALPACA_KEY,key);
  assert.equal(payload.ALPACA_SECRET,secret);
  assert.equal(payload.VAPID_SUBJECT,'mailto:owner@example.org');
  assert.match(payload.PAIR_CODE,/^[a-zA-Z0-9_-]{43}$/);
  assert.equal(f.output.filter(s=>s.includes(payload.PAIR_CODE)).length,1);
  assert.ok(!f.output.join('').includes(key) && !f.output.join('').includes(secret));
});
test('invalid scope, paid plan, live key or command input cannot deploy',async()=>{
  for(const answers of [['bad'],[account,'PAID'],[account,'FREE','bad email'],[account,'FREE','a@example.org','AKlive123456']]){
    const f=fixture(answers);
    await assert.rejects(setup([],f));
    assert.deepEqual(f.calls.map(c=>c[0][0]),['login','whoami']);
  }
  const f=fixture();
  await assert.rejects(setup([secret],f));
  assert.equal(f.calls.length,0);
});
test('rotation changes only pairing and unconfirmed uploads reveal no code',async()=>{
  const a=fixture(),b=fixture();
  for(const f of [a,b]){
    await setup(['--rotate-pair'],f);
    assert.deepEqual(f.calls.map(c=>c[0][0]),['login','whoami','secret']);
    assert.deepEqual(Object.keys(f.calls[2][2]),['PAIR_CODE']);
  }
  assert.notEqual(a.calls[2][2].PAIR_CODE,b.calls[2][2].PAIR_CODE);
  const failed=fixture();
  failed.run=args=>{if(args[0]==='secret')throw Error();};
  await assert.rejects(setup(['--rotate-pair'],failed));
  assert.ok(!failed.output.some(s=>/^[a-zA-Z0-9_-]{43}$/.test(s)));
});
test('secret upload uses stdin only and cleans temporary diagnostics even on failure',()=>{
  let logs;
  assert.throws(()=>wrangler(['secret','bulk'],account,{ALPACA_SECRET:secret},(file,args,opts)=>{
    logs=dirname(opts.env.WRANGLER_LOG_PATH);
    assert.equal(opts.shell,false);
    assert.deepEqual(opts.stdio,['pipe','pipe','ignore']);
    assert.ok(!JSON.stringify([file,args,opts.env]).includes(secret));
    assert.equal(JSON.parse(opts.input).ALPACA_SECRET,secret);
    assert.equal(opts.env.CLOUDFLARE_ACCOUNT_ID,account);
    assert.equal(opts.env.WRANGLER_LOG_SANITIZE,'true');
    return {status:1};
  }),/not confirmed/);
  assert.equal(existsSync(logs),false);
  const [node,args]=npmCommand(['login'],'win32','/example/node.exe');
  assert.equal(node,'/example/node.exe');
  assert.match(args[0],/npm-cli\.js$/);
});

test('an empty successful CLI response never counts as a secret receipt',()=>{
  const send=stdout=>wrangler(['secret','bulk'],account,{PAIR_CODE:'fake'},()=>({status:0,stdout}));
  assert.throws(()=>send(''),/not confirmed/);
  assert.throws(()=>send('Successfully created secret for key: OTHER'),/not confirmed/);
  assert.doesNotThrow(()=>send('✨ Successfully created secret for key: PAIR_CODE'));
});
