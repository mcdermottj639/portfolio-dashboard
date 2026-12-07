import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {init,poll} from './apex-watch.mjs';

const day='2026-12-07',at=t=>day+'T'+t+':00Z',ms=t=>Date.parse(at(t));
const bar=(a,z,low=104,high=105)=>({from:at(a),to:at(z),low,high});
function setup(t){
  const path=mkdtempSync(join(tmpdir(),'apex-watch-'));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  init(path);
  const file=join(path,'watch.json'),read=()=>JSON.parse(readFileSync(file,'utf8'));
  const row={sym:'Y',picked:true,tradable:true,trigger:100,limit:100,stop:90,tp1:120,orderType:'limit'};
  const scan={asOf:at('13:00'),rulesVersion:'test',targets:{Y:10,IREN:20},top5:[row]};
  const quote={symbol:'Y',last:{at:at('14:34'),price:99},bars:[bar('14:30','14:35',99)]};
  const reply={schema:1,scan:scan.asOf,source:'Robinhood',currency:'USD',session:'regular',
    withdrawn:[],suppress:[],checkedAt:at('14:35'),rows:[quote]};
  const calls=[];
  const args={path,clock:()=>ms('14:35'),publication:async()=>JSON.stringify(scan),
    feed:req=>{assert.deepEqual(req.symbols,['Y']);return reply;},
    wake:req=>{calls.push(req);return {id:req.id,accepted:true};}};
  return {args,file,read,row,scan,quote,reply,calls,last:()=>read().checks.at(-1).rows[0]};
}

test('shadow default, private state, one validation request across restart, then a bounded fresh recheck',async t=>{
  const x=setup(t);
  assert.throws(()=>init(x.args.path));
  assert.equal(statSync(x.file).mode&0o777,0o600);
  assert.equal(await poll({...x.args,wake:null}),'observed');
  assert.equal(x.last().status,'in-range');
  assert.equal(x.calls.length,0);
  await poll(x.args);
  await poll(x.args);
  assert.equal(x.calls.length,1);
  assert.deepEqual(Object.keys(x.calls[0]).sort(),['expiresAt','id','scan','schema','symbols']);
  assert.equal(Date.parse(x.calls[0].expiresAt),ms('14:39'));
  x.args.clock=()=>ms('15:05');
  x.reply.checkedAt=at('15:05');
  x.quote.last.at=at('15:04');
  for(let a=ms('14:35');a<ms('15:05');a+=300000)
    x.quote.bars.push({from:new Date(a).toISOString(),to:new Date(a+300000).toISOString(),low:99,high:100});
  await poll(x.args);
  assert.equal(x.calls.length,1);
  x.reply.recheck=['Y'];
  await poll(x.args);
  assert.equal(x.calls.length,2);
});

test('unknown wake response stays reserved, even after the throttle window',async t=>{
  const x=setup(t);
  await assert.rejects(poll({...x.args,wake:()=>({accepted:true})}));
  assert.equal(x.read().checks.at(-1).wake,'uncertain');
  x.args.clock=()=>ms('15:05');
  x.reply.checkedAt=at('15:05');
  x.quote.last.at=at('15:04');
  for(let a=ms('14:35');a<ms('15:05');a+=300000)
    x.quote.bars.push({from:new Date(a).toISOString(),to:new Date(a+300000).toISOString(),low:99,high:100});
  x.reply.recheck=['Y'];
  await poll(x.args);
  assert.equal(x.last().status,'in-range');
  assert.equal(x.calls.length,0);
});

test('earlier touch remains an interval, no inferred fill, replay repairs gaps and stop review persists',async t=>{
  const x=setup(t);
  x.quote.last.price=104;
  x.quote.bars=[bar('14:31','14:35',99)];
  assert.equal(await poll(x.args),'partial');
  x.quote.bars=[bar('14:30','14:35',99)];
  await poll(x.args);
  assert.equal(x.last().status,'earlier-touch');
  assert.deepEqual(Object.values(x.read().records)[0].firstTouch,{from:at('14:30'),to:at('14:35')});
  x.quote.bars[0].low=88;
  x.quote.last.price=99;
  await poll(x.args);
  x.quote.bars[0].low=99;
  await poll(x.args);
  assert.equal(x.last().status,'review');
  assert.equal(x.calls.length,0);
});

test('breakout needs a completed trigger interval before a distinct in-range observation',async t=>{
  const x=setup(t);
  Object.assign(x.row,{orderType:'stop_limit',trigger:98});
  x.quote.bars=[bar('14:30','14:35',97,101)];
  await poll(x.args);
  assert.equal(x.last().touch,null);
  assert.equal(x.calls.length,0);
  x.quote.last.at=at('14:35');
  await poll(x.args);
  assert.equal(x.calls.length,1);
});

test('withdrawal survives term corrections, stale or incomplete source evidence never wakes',async t=>{
  const x=setup(t);
  x.reply.withdrawn=['Y'];
  await poll(x.args);
  x.reply.withdrawn=[];
  x.row.tp1=121;
  await poll(x.args);
  assert.equal(x.last().status,'review');
  assert.equal(x.calls.length,0);
  for(const change of [
    x=>x.quote.last.at=at('14:30'),x=>x.quote.last.at=at('14:36'),
    x=>x.quote.last.price=90,x=>x.quote.last.price=100.01,x=>x.quote.symbol='X',
    x=>x.reply.suppress=['Y'],x=>x.reply.rows.push(x.quote),x=>x.row.firstRecommendedAt='2026-11-23T13:00:00Z',
    x=>x.row.tradable=false,x=>x.row.picked=false
  ]){
    const y=setup(t);
    change(y);
    await poll(y.args);
    assert.equal(y.calls.length,0,String(change));
  }
});

test('reject wrong provider, stale scan, corrupt data and publication drift before wake',async t=>{
  for(const change of [
    x=>delete x.reply.suppress,x=>x.reply.source='unknown',x=>x.reply.currency='EUR',x=>delete x.reply.withdrawn,
    x=>x.reply.checkedAt=at('14:31'),x=>x.reply.session='extended',
    x=>x.scan.asOf='2026-11-30T12:00:00Z',x=>x.scan.top5.push(x.row),
    x=>x.row.stop=80,x=>x.args.publication=()=>'{',
    x=>{let n=0;x.args.publication=()=>JSON.stringify(x.scan)+' '.repeat(n++);}
  ]){
    const x=setup(t);
    change(x);
    await assert.rejects(poll(x.args));
    assert.equal(x.calls.length,0,String(change));
  }
});

test('closed, holiday, unsupported calendar and short closing sweep never dispatch',async t=>{
  const x=setup(t);
  for(const date of ['2026-12-07T14:29Z','2026-12-25T15:00Z','2026-12-24T18:11Z']){
    assert.equal(await poll({...x.args,clock:()=>Date.parse(date),feed:()=>assert.fail()}),'closed');
  }
  await assert.rejects(poll({...x.args,clock:()=>Date.parse('2031-01-02T15:00Z')}));
  x.scan.asOf=x.reply.scan='2026-12-24T17:55:00Z';
  x.reply.checkedAt='2026-12-24T18:00:00Z';
  x.args.clock=()=>Date.parse(x.reply.checkedAt);
  x.quote.last.at='2026-12-24T17:59:00Z';
  x.quote.bars=[{from:x.scan.asOf,to:x.reply.checkedAt,low:99,high:101}];
  await poll(x.args);
  assert.equal(x.last().status,'closed');
  assert.equal(x.calls.length,0);
});

test('overlapping poll fails closed and missing state cannot initialize itself',async t=>{
  const x=setup(t);
  const feed=async req=>{await assert.rejects(poll(x.args));return x.args.feed(req);};
  await poll({...x.args,feed});
  assert.equal(x.calls.length,1);
  rmSync(x.file);
  await assert.rejects(poll(x.args));
});

test('offline CLI compares both sources, separates adapter environments and emits no payload',t=>{
  const x=setup(t),dir=x.args.path;
  const put=(name,code)=>{
    const path=join(dir,name);
    writeFileSync(path,code,{mode:0o700});
    return path;
  };
  const preload=put('mock.mjs',`
    Date.now=()=>${ms('14:35')};
    globalThis.fetch=async url=>{
      const u=new URL(url);
      if(!['raw.githubusercontent.com','mcdermottj639.github.io'].includes(u.hostname))throw Error();
      const drift=process.env.DRIFT && u.hostname==='raw.githubusercontent.com';
      return new Response(JSON.stringify(${JSON.stringify(x.scan)})+(drift?' ':''));
    };
  `);
  const prefix=`#!/usr/bin/env node
    const req=JSON.parse(require('node:fs').readFileSync(0,'utf8')),e=process.env;
    console.error('PRIVATE_TEST_SENTINEL');
  `;
  const feed=put('feed.cjs',prefix+`
    if(e.APEX_WATCH_REFRESH_SECRET || !e.APEX_WATCH_FEED_SECRET || req.symbols.join()!=='Y')process.exit(1);
    console.log(JSON.stringify(${JSON.stringify(x.reply)}));
  `);
  const refresh=put('refresh.cjs',prefix+`
    if(e.APEX_WATCH_FEED_SECRET || !e.APEX_WATCH_REFRESH_SECRET || !req.expiresAt)process.exit(1);
    console.log(JSON.stringify({id:req.id,accepted:true}));
  `);
  const script=fileURLToPath(new URL('./apex-watch.mjs',import.meta.url));
  const run=extra=>spawnSync(process.execPath,['--import',preload,script,'--once'],{encoding:'utf8',env:{
    PATH:process.env.PATH,APEX_WATCH_DIR:dir,APEX_WATCH_FEED:feed,APEX_WATCH_REFRESH:refresh,
    APEX_WATCH_FEED_SECRET:'synthetic',APEX_WATCH_REFRESH_SECRET:'synthetic',...extra}});
  assert.equal(run({DRIFT:'yes'}).status,1);
  assert.equal(x.read().checks.at(-1).status,'gap');
  const shadow=run({});
  assert.equal(shadow.status,0);
  assert.equal(shadow.stdout.trim(),'Apex watch shadow observed');
  assert.equal(x.read().checks.at(-1).wake,undefined);
  const live=run({APEX_WATCH_MODE:'wake'});
  assert.equal(live.status,0);
  assert.equal(live.stdout.trim(),'Apex watch wake observed');
  assert.equal(live.stderr,'');
  assert.equal(x.read().checks.at(-1).wake,'accepted');
});

test('next regular session rearms once, preserving suppression and unresolved requests across corrections',async t=>{
  for(const mode of ['accepted','suppressed','uncertain']){
    const x=setup(t);
    if(mode==='uncertain'){
      await assert.rejects(poll({...x.args,wake:()=>null}));
      x.row.tp1=121;
    }else await poll(x.args);
    const next=s=>s.replace(day,'2026-12-08');
    x.reply.checkedAt=next(x.reply.checkedAt);
    x.args.clock=()=>Date.parse(x.reply.checkedAt);
    x.quote.last.at=next(x.quote.last.at);
    const b=x.quote.bars[0];
    b.from=next(b.from);
    b.to=next(b.to);
    if(mode==='suppressed')x.reply.suppress=['Y'];
    await poll(x.args);
    await poll(x.args);
    assert.equal(x.calls.length,{accepted:2,suppressed:1,uncertain:0}[mode]);
  }
});
