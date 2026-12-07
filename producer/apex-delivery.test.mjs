import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {deliver} from './apex-delivery.mjs';

const at=Date.parse('2026-12-07T10:00:00-05:00');
const scan=()=>({
  asOf:'2026-12-07T07:13:00-05:00',rulesVersion:'v2.8.5',core:'IREN',coreOwner:true,
  themeMapVersion:'themes-v1.1',themeMap:{TEST:'health'},themeCap:{theme:'tech',max:40,current:25,planned:20},
  targets:{TEST:12},emptySlots:3,heldLevels:[{sym:'OLD',stop:80,tp1:120,stopBasis:'support'}],
  blockedByCap:[],blockedByTheme:[],vetoed:[{sym:'SKIP',why:'R/R at entry below floor'}],
  top5:[{sym:'TEST',picked:true,limit:100,maxPx:101,tp1:115,stop:90,stopBasis:'support',orderType:'limit',tradable:true,rr:1.5}]
});
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'apex-intake-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const files=['private','main','out'].map(p=>path.join(dir,p));
  fs.writeFileSync(files[1],JSON.stringify({asOf:'2026-11-30T07:13:00-05:00'}));
  const run=(s,now=at,out=files[2])=>{
    fs.writeFileSync(files[0],typeof s==='string'?s:JSON.stringify(s));
    return deliver(files[0],files[1],out,now);
  };
  return {dir,files,run};
}
test('preserve original bytes, refuse clobber, distinguish identical from same-cycle conflict',t=>{
  const {files:[,main,out],run}=fixture(t);
  const raw=JSON.stringify(scan(),null,2)+'\r\n';
  assert.equal(run(raw,Date.parse('2026-12-07T08:01:00-05:00')),'READY_REVIEW');
  assert.equal(fs.readFileSync(out,'utf8'),raw);
  assert.equal(fs.statSync(out).mode&0o077,0);
  assert.equal(run(scan()),'REJECTED');
  assert.equal(fs.readFileSync(out,'utf8'),raw);
  fs.renameSync(out,main);
  assert.equal(run(raw),'IDENTICAL');
  assert.equal(run(scan()),'IDENTICAL');
  assert.equal(run({...scan(),notes:['changed']}),'CONFLICT');
  assert.equal(run({...scan(),asOf:'2026-12-07T08:10:00-05:00'}),'CONFLICT');
  fs.writeFileSync(main,JSON.stringify({asOf:'2026-12-14T07:13:00-05:00'}));
  assert.equal(run(scan()),'CONFLICT');
  assert.ok(!fs.existsSync(out));
});
test('explicit empty selection and separate rejected rows are valid',t=>{
  const {run}=fixture(t),s=scan();
  Object.assign(s,{targets:{},emptySlots:4,heldLevels:[]});
  s.top5[0].picked=false;s.top5[0].tradable=false;
  s.vetoed.push({sym:'TEST',why:'Not tradable'});
  assert.equal(run(s),'REJECTED');
  s.universeCount=100;s.gatedCount=0;
  assert.equal(run(s),'READY_REVIEW');
});
test('Eastern summer week, supported trigger, exact floor and weekend delivery',t=>{
  const {run,files}=fixture(t),s=scan();
  fs.writeFileSync(files[1],JSON.stringify({asOf:'2026-06-15T11:13:00Z'}));
  s.asOf='2026-06-22T11:13:00Z';
  Object.assign(s.top5[0],{orderType:'stop-limit',trigger:99});
  assert.equal(run(s,Date.parse('2026-06-29T03:59:00Z')),'READY_REVIEW');
});
test('stale, mismatched, ambiguous or future timestamps and invalid baseline never publish',t=>{
  const {run,files}=fixture(t);
  for(const asOf of ['2026-11-30T07:13:00-05:00','2026-12-07T00:01:00Z','2026-12-07T07:13:00',
    '2026-12-07T10:06:00-05:00','2026-12-08T07:13:00-05:00'])
    assert.equal(run({...scan(),asOf}),'REJECTED');
  assert.equal(run(scan(),Date.parse('2026-12-14T07:00:00-05:00')),'REJECTED');
  fs.writeFileSync(files[1],'{}');
  assert.equal(run(scan()),'REJECTED');
  assert.ok(!fs.existsSync(files[2]));
});
test('reject summaries, missing gates, invalid book, theme, price, alias keys and private content',t=>{
  const {run,files}=fixture(t);
  for(const patch of [{scan:scan()},{paper:true},{rulesVersion:'v2.8.4'},{coreOwner:false},{core:'TEST'},
    {targets:{TEST:21}},{targets:{IREN:10}},{targets:{MISSING:10}},{emptySlots:0},
    {themeMapVersion:'unknown'},{themeCap:false},{themeMap:{},themeCap:{theme:'tech',max:40,current:42,planned:42}},
    {blockedByTheme:undefined},{vetoed:undefined},{blockedByCap:undefined},{heldLevels:undefined},{top5:[]},
    {top5:[...scan().top5,...scan().top5]},{vetoed:[{sym:'TEST',why:'failed'}]},
    {heldLevels:[{sym:'OLD',stop:90,tp1:80,stopBasis:'bad'}]},
    {heldLevels:[{sym:'OLD',stop:null,tp1:null}]},{notes:['https://drive.google.com/private']},{record:{note:{secret:1}}},{record:{n5:['private']}},{record:{control:{note:['private']}}},{accountNumber:'private'},{notes:['held 9 shares']},{notes:['source Alpha Vantage']},
    {alternatives:{rows:[]}}])
    assert.equal(run({...scan(),...patch}),'REJECTED');
  for(const patch of [{tradable:false},{tradable:undefined},{picked:false},{limit:102},{limit:'100'},{maxPx:undefined},
    {tp1:114.99},{rr:9},{stopBasis:''},{orderType:'market'},{orderType:'stop_limit',trigger:103},
    {why:{secret:'private'}},{orderId:123},{why:'••0741'},{why:'a@example.com'}])
    assert.equal(run({...scan(),top5:[{...scan().top5[0],...patch}]}),'REJECTED');
  const raw=JSON.stringify(scan());
  assert.equal(run(raw.replace('"stop":90','"st\\u006fp":9,"stop":90')),'REJECTED');
  assert.equal(run(raw.replace('"rr":1.5','"rr":1e999')),'REJECTED');
  assert.ok(!fs.existsSync(files[2]));
});
test('never write through checkout aliases or replace an existing file',t=>{
  const {run,dir,files}=fixture(t);
  const alias=path.join(dir,'alias');
  fs.symlinkSync(fileURLToPath(new URL('../',import.meta.url)),alias,'dir');
  assert.equal(run(scan(),at,path.join(alias,'intake-forbidden.json')),'REJECTED');
  fs.symlinkSync(files[1],files[2]);
  assert.equal(run(scan()),'REJECTED');
});
test('CLI does not print private data or filenames on structural and IO errors',t=>{
  const {files}=fixture(t);
  const script=fileURLToPath(new URL('./apex-delivery.mjs',import.meta.url));
  for(const bad of [null,'PRIVATE_MARKER',{privateKey:'PRIVATE_MARKER'}]){
    if(bad)fs.writeFileSync(files[0],JSON.stringify(bad));
    const r=spawnSync(process.execPath,[script,...files],{encoding:'utf8'});
    assert.equal(r.status,1);assert.equal(r.stdout,'REJECTED\n');assert.equal(r.stderr,'');
  }
});

test('later-week recovery keeps its real date and accepts historical aggregate controls',t=>{
  const {run,files}=fixture(t),s=scan();
  delete s.emptySlots;
  s.asOf='2026-12-09T09:02:00-05:00';
  s.heldLevels[0].levelsNote='carry the original plan';
  s.record={control:{n5:1},byVersion:{'v2.8':{v2:{5:{n:1,hit:1,avgAlpha:2}}}}};
  s.top5[0].rrAtStopLimit=0.6;
  assert.equal(run(s,Date.parse('2026-12-09T09:10:00-05:00')),'READY_REVIEW');
  assert.equal(JSON.parse(fs.readFileSync(files[2])).asOf,s.asOf);
});

test('private inbox to staged export preserves candidate bytes and drops wrapper metadata',t=>{
  const {dir,files}=fixture(t);
  const inbox=fileURLToPath(new URL('./apex-inbox.py',import.meta.url));
  const input=path.join(dir,'inbox');
  const envelope={source:'os/apex-targets',revision:'private-revision',complete:true,publicReviewed:true,
    checksPassed:true,heldSymbols:['OLD'],export:scan()};
  const content=JSON.stringify(envelope)+'\n';
  const doc={documentId:'test-doc',revisionId:'private-doc-revision',
    tabs:[{documentTab:{body:{content:[{paragraph:{elements:[{textRun:{content}}]}}]}}}]};
  fs.writeFileSync(input,JSON.stringify(doc));
  const extracted=spawnSync('python3',[inbox,input,'test-doc',files[0]],{encoding:'utf8'});
  assert.equal(extracted.status,0);
  assert.equal(deliver(...files,at),'READY_REVIEW');
  const bytes=fs.readFileSync(files[2]);
  assert.deepEqual(bytes,fs.readFileSync(files[0]));
  assert.deepEqual(JSON.parse(bytes),scan());
});

test('reject impossible counts, new cap excess, future or invalid held dates and private links',t=>{
  const {run}=fixture(t);
  for(const patch of [{universeCount:0},{universeCount:2,gatedCount:3},{gatedCount:0},{gatedCount:1.1},
    {themeCap:{...scan().themeCap,planned:41}},{themeCap:{...scan().themeCap,current:-1}},
    {clusterCap:{ai:{cap:45,current:42,planned:46}}},{clusterCap:{ai:{cap:45,current:'0'}}},
    {notes:['https://docs.google.com/document/d/private']},
    ...['2026-12-08','2026-02-30','2026-12-07T15:00:00Z'].flatMap(d=>
      ['asOf','levelsSetAt'].map(k=>({heldLevels:[{...scan().heldLevels[0],[k]:d}]})))])
    assert.equal(run({...scan(),...patch}),'REJECTED');
  const s=scan();
  Object.assign(s,{themeCap:{...s.themeCap,current:65,planned:60},clusterCap:{ai:{cap:45,current:65,room:-20}}});
  s.heldLevels[0].asOf='2026-12-07';
  s.heldLevels[0].levelsSetAt='2026-11-16T07:13:00-05:00';
  assert.equal(run(s),'READY_REVIEW');
});
test('tech and AI checks use projected totals and retain separate limits',t=>{
  const {run}=fixture(t),s=scan();
  s.top5[0].cluster='ai-compute';
  s.themeMap.TEST='tech';
  s.themeCap.planned=39;
  s.clusterCap={ai:{cap:45,current:40,planned:46}};
  assert.equal(run(s),'REJECTED');
  s.clusterCap.ai.planned=45;
  assert.equal(run(s),'READY_REVIEW');
});

function resting(){
  const s=scan();
  Object.assign(s.top5[0],{entryState:'overextended',extended:true,multiplier:0.5,
    entry:112,trigger:100,maxPx:null,atr:5,tradableAt:'2026-12-07 07:20 ET',stopBasis:'2xATR',why:'Wait for documented support below the scan price.'});
  return s;
}
test('a half-size overextended plain limit stages unchanged at the sole executable price',t=>{
  const {run,files}=fixture(t),s=resting();
  for(const patch of [{maxPx:undefined},{entryState:'normal'},{entryState:'breakout'},{orderType:'stop_limit'},
    {extended:false},{multiplier:1},{trigger:99},{atr:0},{atr:3},{entry:99},{tradableAt:undefined},
    {tradableAt:'2026-12-07 99:20 ET'},{tradableAt:'2026-12-06T15:00Z'},{why:''},{stopBasis:''},{rr:null},
    {tp1:114.99,rr:1.5}]){
    assert.equal(run({...s,top5:[{...s.top5[0],...patch}]}),'REJECTED');
  }
  assert.equal(run({...s,targets:{TEST:25}}),'REJECTED');
  const raw=JSON.stringify(s,null,2)+'\n';
  assert.equal(run(raw),'READY_REVIEW');
  assert.equal(fs.readFileSync(files[2],'utf8'),raw);
});
test('independent support stop and projected whole-account share retain their own meaning',t=>{
  const {run}=fixture(t),s=resting();
  Object.assign(s.top5[0],{stopBasis:'support',atr:7});
  s.themeMap.TEST='tech';
  s.themeCap.planned=39;
  for(const wholeAccountPlanned of [105,-1,null,'50',{}])
    assert.equal(run({...s,themeCap:{...s.themeCap,wholeAccountPlanned}}),'REJECTED');
  s.themeCap.wholeAccountPlanned=65;
  assert.equal(run({...s,themeCap:{...s.themeCap,planned:45}}),'REJECTED');
  assert.equal(run(s),'READY_REVIEW');
});
test('allow aggregate study measures and reviewed notes only in historical horizon records',t=>{
  const {run}=fixture(t),s=scan();
  const stats={n:3,avgLeverage:1.1,marginCostPp:0.3,maxDrawdown:-5,turnoverPct:20,note:'Estimated aggregate'};
  const withStats=x=>({...s,record:{byVersion:{'v2.8':{v2:{30:x}}}}});
  for(const patch of [{note:{private:true}},{note:'password'},{avgLeverage:'hidden'},{balance:1}])
    assert.equal(run(withStats({...stats,...patch})),'REJECTED');
  assert.equal(run(withStats(stats)),'READY_REVIEW');
});
