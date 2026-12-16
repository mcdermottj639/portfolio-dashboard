// Synthetic equity positions only. No broker, deployment, or account data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readPositionEvidence } from './broker-pages.mjs';

const now = Date.parse('2026-12-16T17:00:00Z');
const MAIN = '900000741', AGENTIC = '900003900';
const a = { symbol:'AAA', quantity:'0.3' }, b = { ticker:'BBB', qty:3 };
const text = x => [{ type:'text', text:JSON.stringify(x) }];
function fixture(t, agentic = false) {
  const dir = mkdtempSync(join(tmpdir(), 'position-pages-'));
  const name = agentic ? 'agentic-positions.json' : 'positions.json';
  const old = process.env.PF_ACCOUNT;
  process.env.PF_ACCOUNT = MAIN;
  t.after(() => {
    if (old == null) delete process.env.PF_ACCOUNT;
    else process.env.PF_ACCOUNT = old;
    rmSync(dir, { recursive:true, force:true });
  });
  const file = n => join(dir, n === 1 ? name : name.replace('.json', '-page-00' + n + '.json'));
  function write(n, body, time = now - 1000) {
    writeFileSync(file(n), typeof body === 'string' ? body : JSON.stringify(body));
    utimesSync(file(n), time / 1000, time / 1000);
  }
  return { dir, file, write, get: () => readPositionEvidence(dir, name, now) };
}
const reject = fn => assert.throws(fn, e => e.message === 'Unverified position pages');
const page = (account_number, payload, cursor = 'second') => ({request:{account_number,cursor},payload});

test('preserves compatible single responses including empty and MCP text arrays', t => {
  const { get, write } = fixture(t);
  const data = { data:{ positions:[a,b] } };
  for (const body of [[], [a], data, { positions:[] }, text(data),
    { content:text(data) }, { structuredContent:data, content:text(data) }]) {
    write(1, body);
    assert.deepEqual(get(), {json:body, at:now-1000});
  }
});

for (const id of [MAIN,AGENTIC]) {
  test(id === MAIN ? 'main positions follow exact cursors' : 'Agentic positions follow exact cursors', t => {
    const { file, write, get } = fixture(t, id === AGENTIC);
    const first = {data:{account_number:id, positions:[a], pagination:{has_more:true, next_cursor:'second', total_count:2}}};
    const second = page(id, text({positions:[b], page_info:{next:'third'}}));
    write(1, first); write(2, second, now-60000); write(3, page(id, [], 'third'));
    assert.deepEqual(get(), {json:{data:{positions:[a,b],account_number:id}},at:now-60000});
    assert.equal(readFileSync(file(2),'utf8'),JSON.stringify(second));
    for (const bad of [page(id, [],'unknown'), page(id, {positions:[],next:'second'}),
      page(id,[{...a, account_number:'1111'}]), page(id, [{symbol:'CCC',quantity:'4'}]),
      page('1'+id, []), page(id, {positions:[], accountNumber:'1'+id}),
      {...page(id,[]),request:{account_number:id,cursor:'third',nonzero:true}},
      {...page(id,[]),extra:true}]) {
      write(3, bad); reject(get);
    }
    write(3, page(id, [], 'third'), now+1000); reject(get);
    rmSync(file(2)); reject(get);
    symlinkSync(file(1), file(2)); reject(get);
  });
}

test('no continuation without independent first-page identity or a documented cursor', t => {
  const { dir, write, get } = fixture(t);
  write(1, {positions:[a],next_cursor:'second'}); write(2,page(MAIN,[b]));
  assert.deepEqual(get().json.data.positions,[a,b]);
  delete process.env.PF_ACCOUNT;
  reject(get);
  write(1, {positions:[{...a,accountNumber:MAIN}],next_cursor:'second'});
  assert.equal(get().json.data.account_number,MAIN);
  write(1, {positions:[a], account_number:MAIN}); reject(get);
  reject(() => readPositionEvidence(dir, '../positions.json', now));
  reject(() => readPositionEvidence(dir, 'options-positions.json', now));
});

test('rejects errors, account conflicts, partial pages, aliases and inconsistent envelopes privately', t => {
  const { get, write } = fixture(t);
  reject(get);
  const data = {positions:[a]};
  for (const bad of ['{PRIVATE', page(MAIN,data), { ...data, isError:true },
    {structuredContent:data, content:text({positions:[]})}, { ...data, error:'PRIVATE' },
    { data:{...data,next:'more'} }, { ...data, nextCursor:'more' },
    { ...data, pagination:{has_next_page:true} }, { ...data, pageInfo:{hasNextPage:true} },
    { ...data, page_info:{next_cursor:'c',has_more:false} }, { ...data, page_info:{accountNumber:AGENTIC} },
    { ...data, account_number:'1'+MAIN }, { ...data, partial:true }, { ...data, total_count:2 },
    { ...data, account_number:MAIN, accountNumber:AGENTIC }, [a,a], [a,{...a, quantity:'0.1'}],
    [{...a,qty:8}], [{...a,quantity:null}], [{...a,quantity:'1x'}], [{...a,stale:true}],
    text({data:{...data, pagination:{next_page_token:'more'}}}), [...text(data),...text(data)]]) {
    write(1,bad); reject(get);
  }
});
