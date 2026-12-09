import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {capture} from './apex-clock.mjs';
test('actual clock, earliest source boundary, no inferred checks or rewritten evidence',t=>{
  const dir=mkdtempSync(join(tmpdir(),'clock-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-09T15:00:00Z')});
  const draft=join(dir,'apex-draft-private.json'),out=join(dir,'apex-checks.json');
  const write=row=>writeFileSync(draft,JSON.stringify({schema:1,rows:[row]}));
  capture(dir,'begin');assert.throws(()=>capture(dir,'begin'));
  t.mock.timers.tick(60000);
  for(const row of [{},{askAt:'2026-12-09T15:01:01Z'},{askAt:'2026-12-09T14:59:59Z'},
    {askAt:'2026-12-09T15:00:45Z',checkedAt:'2026-12-09T15:01:30Z'}]){
    write(row);assert.throws(()=>capture(dir,'finish-reviewed'));assert.ok(!existsSync(out));
  }
  write({askAt:'2026-12-09T15:00:45Z',accountAt:'2026-12-09T14:59:55Z',exposure:false});
  capture(dir,'finish-reviewed');
  assert.deepEqual(JSON.parse(readFileSync(out)).rows[0],{askAt:'2026-12-09T15:00:45Z',accountAt:'2026-12-09T14:59:55.000Z',
    ordersAt:'2026-12-09T15:00:00.000Z',checkedAt:'2026-12-09T15:01:00.000Z',exposure:false});
  assert.throws(()=>capture(dir,'finish-reviewed'));
});
