const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ref = require('../ui/apex-reference.js');

// Synthetic examples only.
const day = '2032-02-29', other = '2032-03-01';
const header = 'date,symbol,stop,take_profit';
const csv = (...rows) => [header,...rows].join('\n');
const row = day+',DEMO,12.50,19';
const doc = () => ({day,rows:[{sym:'DEMO',stop:12.5,target:19}]});

test('browser global and Node expose the same small API',()=>{
  const ctx = {TextEncoder};
  vm.runInNewContext(fs.readFileSync(require.resolve('../ui/apex-reference.js'),'utf8'),ctx);
  assert.deepEqual(Object.keys(ctx.ApexReference).sort(),['clear','parse','read','save']);
  assert.equal(JSON.stringify(ctx.ApexReference.parse(csv(row),day)),JSON.stringify(doc()));
});

test('only normalized levels survive BOM, CRLF, optional final newline and class symbols',()=>{
  const text = '\uFEFF'+csv(row,day+',TEST.A,0.0001,1.0000',day+',FAKE-B,1,2','').replaceAll('\n','\r\n');
  assert.deepEqual(ref.parse(text,day),{day,rows:[...doc().rows,
    {sym:'TEST.A',stop:0.0001,target:1},{sym:'FAKE-B',stop:1,target:2}]});
  assert.deepEqual(ref.parse(csv(row),day),doc());
});

test('date must be a real ISO day and match every row',()=>{
  for (const bad of [undefined,null,20260228,'0000-01-01','2031-02-29','2032-02-30','2032-13-01',
    '2032-2-29','02/29/2032',day+'T00:00:00Z',day+' ']) {
    assert.throws(()=>ref.parse(csv(String(bad)+',DEMO,1,2'),bad));
  }
  assert.throws(()=>ref.parse(csv(row),other));
  assert.throws(()=>ref.parse(csv(row,other+',TEST,1,2'),day));
});

test('reject malformed, oversized or partial files as a whole',()=>{
  for(const bad of [undefined,null,{},'',header,header+'\n',row,'DATE,symbol,stop,take_profit\n'+row,
    csv(row,row),csv(row,row+',extra'),csv(row,day+',TEST,1'),csv(row,'',''),csv('',row),
    csv(row,day+',TEST,1,2,'),csv(row+'\r'),csv(row+'\u0000'),csv(row,'x'.repeat(16384))]){
    assert.throws(()=>ref.parse(bad,day));
  }
  const rows=Array.from({length:101},(_,i)=>day+',T'+i+',1,2');
  assert.equal(ref.parse(csv(...rows.slice(0,100)),day).rows.length,100);
  assert.throws(()=>ref.parse(csv(...rows),day));
});

test('reject core, ambiguous symbols, hidden text and unsafe or impossible prices',()=>{
  for(const sym of ['IREN','','abcd',' Demo','DEMO ','1ABC','A..B','A-','A/B','ABCDEFGHIJK','ΑBC',
    '"DEMO"','<b>','+SUM(A1)','X\t','X\u200b','X\rY']){
    assert.throws(()=>ref.parse(csv(day+','+sym+',1,2'),day));
  }
  for(const n of ['','0','0.0000','-1','+2','1.','1.12345','.5','01','1e2','NaN','Infinity',
    '0x10',' 1','1 ','$1','"1"','1_000','=1+1','10000000']){
    assert.throws(()=>ref.parse(csv(day+',DEMO,'+n+',9999999'),day));
    assert.throws(()=>ref.parse(csv(day+',DEMO,0.0001,'+n),day));
  }
  for(const pair of ['1,1.00','3,2'])assert.throws(()=>ref.parse(csv(day+',DEMO,'+pair),day));
  assert.throws(()=>ref.parse(csv(day+',private-marker,1,2'),day),e=>!e.message.includes('private-marker'));
});

test('direct saves revalidate document shape, finite numbers, core and duplicates before storage',async()=>{
  const good=doc(), level=good.rows[0];
  const badRows=[[],[level,level],new Array(2),[null]];
  for(const change of [{extra:true},{sym:'IREN'},{stop:'12.50'},{stop:NaN},
    {target:Infinity},{target:null},{target:12},{stop:0.12345}]){
    badRows.push([{...level,...change}]);
  }
  for(const bad of [null,{}, {...good,extra:true}, {...good,day:undefined}, ...badRows.map(rows=>({day,rows}))]){
    await assert.rejects(ref.save(bad),e=>e.name==='Error'&&!e.message.includes('indexedDB'));
  }
});

// Small transaction stub for Node. The actual browser tests exercise IndexedDB.
// Crypto operations, authenticated decryption and key cloning are real here.
function device(t) {
  const old=Object.getOwnPropertyDescriptor(globalThis,'indexedDB');
  t.after(()=>{if(old)Object.defineProperty(globalThis,'indexedDB',old);else delete globalThis.indexedDB;});
  const state={record:undefined,fail:false};
  globalThis.indexedDB={open(name,version){
    assert.equal(name,'pf_apex_reference');assert.equal(version,1);
    const request={result:{
      createObjectStore(store){assert.equal(store,'cache');},
      close(){},
      transaction(store,mode){
        assert.equal(store,'cache');
        if(mode==='readwrite')state.beforeWrite?.();
        const tx={objectStore:()=>({
          get(k){assert.equal(k,'current');return tx.get={result:structuredClone(state.record)};},
          put(value,k){assert.equal(mode,'readwrite');assert.equal(k,'current');tx.commit=()=>{state.record=structuredClone(value);};return {};},
          delete(k){assert.equal(mode,'readwrite');assert.equal(k,'current');tx.commit=()=>{state.record=undefined;};return {};},
          clear(){assert.equal(mode,'readwrite');tx.commit=()=>{state.record=undefined;};return {};}
        })};
        queueMicrotask(()=>{if(state.fail)tx.onabort();else{tx.get?.onsuccess?.();tx.commit?.();tx.oncomplete();}});
        return tx;
      }
    }};
    queueMicrotask(()=>{request.onupgradeneeded();request.onsuccess();});
    return request;
  }};
  return state;
}

test('only ciphertext, fresh IV and nonextractable key persist, with same-day reads only',async t=>{
  const state=device(t);
  assert.equal(await ref.read(day),null);
  const input=doc(), saved=ref.save(input);
  input.rows[0].target=99;
  await saved;
  const first=state.record;
  assert.deepEqual(Object.keys(first).sort(),['ciphertext','iv','key']);
  assert.equal(first.key.extractable,false);
  assert.equal(first.key.algorithm.name,'AES-GCM');
  assert.equal(first.key.algorithm.length,256);
  await assert.rejects(crypto.subtle.exportKey('raw',first.key));
  assert.equal(first.iv.length,12);
  assert.ok(first.ciphertext instanceof ArrayBuffer);
  assert.deepEqual(await ref.read(day),doc());
  assert.equal(await ref.read(other),null);
  assert.equal(state.record,undefined,'an ordinary read purges a prior date');
  await ref.save(doc());
  assert.notDeepEqual(state.record.iv,first.iv);
  assert.notDeepEqual(state.record.ciphertext,first.ciphertext);
  await ref.clear();
  assert.equal(state.record,undefined);
  assert.equal(await ref.read(day),null);
});

test('official refresh retires matching and older days but preserves a later day',async t=>{
  const state=device(t);
  for(const due of [day,other]){
    await ref.save(doc());
    assert.equal(await ref.read(due,{retire:true}),null);
    assert.equal(state.record,undefined);
  }
  const future={...doc(),day:other};
  await ref.save(future);
  assert.equal(await ref.read(day,{retire:true}),null);
  assert.equal(await ref.read(day),null);
  assert.deepEqual(await ref.read(other),future);
});

test('a concurrent import between decryption and retirement survives, even for the same date',async t=>{
  const state=device(t);
  const replacement={day,rows:[{sym:'TEST',stop:1,target:2}]};
  await ref.save(replacement);
  const newer=state.record;
  await ref.save(doc());
  state.beforeWrite=()=>{state.record=newer;};
  assert.equal(await ref.read(day,{retire:true}),null);
  assert.deepEqual(await ref.read(day),replacement);
});

test('corruption and valid ciphertext containing invalid rows both fail closed',async t=>{
  const state=device(t);
  await ref.save(doc());
  const record=state.record;
  new Uint8Array(record.ciphertext)[0]^=1;
  await assert.rejects(ref.read(day),/could not be verified/);
  const bad={day,rows:[{sym:'IREN',stop:1,target:2}]};
  record.iv=crypto.getRandomValues(new Uint8Array(12));
  record.ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv:record.iv},record.key,
    new TextEncoder().encode(JSON.stringify(bad)));
  await assert.rejects(ref.read(day),/could not be verified/);
});

test('failed commits reject, later operations recover, and an immediate clear wins',async t=>{
  const state=device(t);
  state.fail=true;
  await assert.rejects(ref.save(doc()),/unavailable/);
  await assert.rejects(ref.read(day),/unavailable/);
  await assert.rejects(ref.clear(),/unavailable/);
  state.fail=false;
  await Promise.all([ref.save(doc()),ref.clear()]);
  assert.equal(await ref.read(day),null);
  await assert.rejects(ref.read('2032-02-30'));
});
