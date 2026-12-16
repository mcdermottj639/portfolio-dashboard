import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {strictSession} from './market.mjs';
import {inspect,run,timestamps} from './refresh-coverage.cjs';

const minute=60_000;
const day='2026-12-15';
const {openAt,closeAt}=strictSession(day);
const priorClose=strictSession('2026-12-14').closeAt+40*minute;
function normal(date){
  const {openAt,closeAt}=strictSession(date);
  const times=[];
  for(let t=openAt+10*minute;t<closeAt;t+=60*minute)times.push(t);
  return [...times,closeAt+40*minute];
}
const onlyDates = gaps => gaps.map(g=>g.slice(0,10));

test('late checks find Dec 8 and 15 even when a subsequent commit already exists',async()=>{
  const records=[];
  for(const d of ['04','07','09','10','11','14']) records.push(...normal('2026-12-'+d));
  const late=Date.parse('2026-12-16T06:27:40Z');
  const miss=await inspect(records,late);
  assert.deepEqual(onlyDates(miss.gaps),['2026-12-08',day]);
  assert.equal(miss.stalled,true);
  assert.equal(miss.emptyWindows,14);
  const recovery=Date.parse('2026-12-16T07:04:00Z');
  const later=await inspect([recovery,...records],recovery+minute);
  assert.deepEqual(later.gaps,miss.gaps);
  assert.equal(later.recent,true);
  assert.equal(later.stalled,false);
});

test('a pre-open or post-close publication cannot stand in for intraday coverage',async()=>{
  for(const times of [[openAt-minute],[closeAt+minute],[openAt-minute,closeAt+minute]]){
    const r=await inspect(times,closeAt+100*minute);
    assert.deepEqual(r.gaps,[day+' · no regular-session publication']);
  }
  const sparse=await inspect([openAt,closeAt-minute,closeAt+minute],closeAt+100*minute);
  assert.deepEqual(sparse.gaps,[day+' · regular-session gap over 90 minutes']);
  assert.equal(sparse.stalled,false);
});

test('missing first or last hourly windows survive duplicate pushes, including early closes',async()=>{
  for (const date of [day,'2026-12-24']) {
    const {closeAt}=strictSession(date);
    const times=normal(date);
    for (const index of [0,times.length-2]) {
      const rows=times.filter((_,i)=>i!==index);
      rows.push(rows[1]+minute);
      const r=await inspect(rows,closeAt+100*minute);
      assert.equal(r.windows,times.length-1);
      assert.equal(r.emptyWindows,1);
      assert.deepEqual(onlyDates(r.gaps),[date]);
    }
  }
});

test('preserve live threshold, closing grace and late-close history',async()=>{
  assert.equal((await inspect([openAt],openAt+90*minute)).stalled,false);
  assert.equal((await inspect([openAt],openAt+91*minute)).stalled,true);
  assert.equal((await inspect([openAt],closeAt+minute)).stalled,true);
  const times=normal(day).slice(0,-1);
  assert.deepEqual((await inspect(times,closeAt+89*minute)).gaps,[]);
  const overdue=await inspect(times,closeAt+90*minute);
  assert.equal(overdue.stalled,true);
  assert.deepEqual(overdue.gaps,[day+' · no publication within 90 minutes after close']);
  const late=await inspect([...times,closeAt+100*minute],closeAt+101*minute);
  assert.equal(late.stalled,false);
  assert.deepEqual(late.gaps,overdue.gaps);
});

test('early close, holiday, weekend and daylight saving boundaries use Eastern market calendar',async()=>{
  const christmasEve='2026-12-24';
  const half=normal(christmasEve),after=Date.parse('2026-12-28T13:00:00Z');
  assert.equal(half.at(-1),Date.parse('2026-12-24T18:40:00Z'));
  const r=await inspect(half,after);
  assert.deepEqual(r.gaps,[]);
  assert.equal(r.stalled,false);
  assert.equal(r.regular,false);
  assert.equal((await inspect(half.slice(0,-1),after)).stalled,true);
  const friday=normal('2026-03-06'), monday=normal('2026-03-09');
  assert.equal(monday[0],Date.parse('2026-03-09T13:40:00Z'));
  assert.deepEqual((await inspect([...friday,...monday],monday.at(-1)+100*minute)).gaps,[]);
});

function fake(){
  const issues=[], calls=[], logs=[], fail=[];
  const api={
    listForRepo(){},
    async create(o){
      calls.push('create');
      issues.push({...o,user:{login:'github-actions[bot]'},state:'open',number:issues.length+1});
    },
    async update(o){calls.push('update'); Object.assign(issues[o.issue_number-1],o);}
  };
  const ctx={github:{rest:{issues:api},paginate:async(fn,q)=>{
    assert.equal(fn,api.listForRepo);assert.equal(q.state,'open');assert.equal(q.labels,'producer-watchdog');return issues;
  }},context:{repo:{owner:'example',repo:'portfolio'}},core:{summary:{addRaw:s=>({write:async()=>logs.push('Summary '+s)})},setFailed:s=>fail.push(s),info:s=>logs.push(s),warning:s=>logs.push(s)}};
  return {ctx,issues,calls,logs,fail};
}

test('one existing issue channel, no repeat comments or reopen after recovery, no unrelated edits',async()=>{
  const f=fake();
  const read=()=>normal('2026-12-14');
  await run(f.ctx,read,openAt+30*minute);
  const [alert]=f.issues;
  assert.equal(f.fail.length,1);
  await run(f.ctx,read,openAt+120*minute);
  assert.deepEqual(f.calls,['create']);
  await run(f.ctx,read,closeAt+160*minute);
  assert.doesNotMatch(alert.body,/2026-12-15/);
  assert.ok(f.logs.some(s=>s.startsWith('Summary ') && s.includes('Empty regular-session windows: 7 of 14')));
  assert.deepEqual(f.calls,['create']);
  const next=Date.parse('2026-12-16T14:40:00Z');
  await run(f.ctx,()=>[...read(),next],next+minute);
  assert.equal(alert.state,'closed');
  await run(f.ctx,()=>[...read(),next],next+minute);
  assert.deepEqual(f.calls,['create','update']);
  const x=fake();
  x.issues.push({...alert,state:'open',user:{login:'other'}},{...alert,state:'open',pull_request:{}});
  await run(x.ctx,()=>[...read(),next],next+minute);
  assert.deepEqual(x.calls,[]);
  assert.equal(x.fail.length,0);
});

test('historical gaps alone never open issues, including overnight and a missed close',async()=>{
  const f=fake();
  const read=()=>normal('2026-12-14');
  await run(f.ctx,read,closeAt+120*minute);
  await run(f.ctx,read,Date.parse('2026-12-16T06:27:40Z'));
  await run(f.ctx,()=>normal(day).slice(0,-1),closeAt+120*minute);
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(f.fail,[]);
  assert.equal(f.logs.filter(s=>s.startsWith('Summary ') && s.includes('days: 1.')).length,3);
});

test('pagination or issue write failure never guesses recovery or logs private error text',async()=>{
  for(const step of ['paginate','create','update']){
    const f=fake();
    const denied=async()=>{throw Error('PRIVATE');};
    if(step==='paginate')f.ctx.github.paginate=denied;
    else f.ctx.github.rest.issues[step]=denied;
    await run(f.ctx,()=>[priorClose],openAt+minute);
    if(step==='update'){
      await run(f.ctx,()=>[priorClose,openAt],openAt+minute);
      assert.equal(f.issues[0].state,'open');
    } else assert.deepEqual(f.calls,[]);
    assert.match(f.fail.at(-1),/GitHub access/);
    assert.doesNotMatch(JSON.stringify([f.logs,f.fail]),/PRIVATE/);
  }
});

test('unknown history or calendar fails without exposing errors, creating or clearing an incident',async()=>{
  const f=fake();
  await run(f.ctx,()=>[priorClose],openAt+15*minute);
  for(const read of [()=>[],()=>[NaN],()=>[closeAt+minute],()=>{throw Error('PRIVATE');}])
    await run(f.ctx,read,closeAt);
  await run(f.ctx,()=>[priorClose],Date.parse('2028-01-03T16:00:00Z'));
  assert.deepEqual(f.calls,['create']);
  assert.equal(f.fail.length,6);
  assert.doesNotMatch(JSON.stringify([f.fail,f.logs,f.issues]),/PRIVATE/);
  assert.throws(()=>timestamps(()=> 'true'));
  assert.throws(()=>timestamps((_,args)=>args[0]==='rev-parse'?'false':''));
  const git=(_,args)=>({'rev-parse':'false','ls-tree':'data.json',log:'1760000000\n1759999900\n'})[args[0]];
  assert.deepEqual(timestamps(git),[1760000000000,1759999900000]);
});

test('workflow checks current main with full history, serialized issues and unchanged cadence',()=>{
  const yml=readFileSync(new URL('../.github/workflows/freshness.yml',import.meta.url),'utf8');
  assert.deepEqual(yml.match(/- cron:.*$/gm),["- cron: '0 13-21 * * 1-5'"]);
  const job=yml.split('  check:\n')[1].split('  deploy-health:')[0];
  for(const line of ['ref: main','fetch-depth: 0','persist-credentials: false','concurrency: dashboard-publication-coverage',
    '/producer/refresh-coverage.cjs','await monitor.run({github, context, core})'])assert.ok(job.includes(line));
  assert.doesNotMatch(job,/pages: write|contents: write/);
});
