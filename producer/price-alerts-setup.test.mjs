import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {dirname} from 'node:path';
import {setup,wrangler,npmCommand} from './price-alerts/setup.mjs';

const account='b'.repeat(32),key='PKsynthetic123',secret='fakeSecretValue123';
function fixture(answers=[account,'FREE','owner@example.org',key,secret]){
  const calls=[],output=[],questions=[];
  return {calls,output,questions,prompt:async(label,hidden)=>{questions.push(hidden);return answers.shift();},
    show:s=>output.push(s),run:(...args)=>calls.push(args)};
}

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
