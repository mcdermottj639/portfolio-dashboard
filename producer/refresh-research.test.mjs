import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { captureSelection, selectionMatches } from './refresh-research.mjs';
import { reviewMarker } from './snapshot-publish.mjs';
import { apexEvidenceDirective } from './preflight-directives.mjs';
function setup(t) {
  const root = mkdtempSync(join(tmpdir(),'selection-proof-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git = (...args)=>execFileSync('git',args,{cwd:root,stdio:'pipe',encoding:'utf8'}).trim();
  const raw = join(root,'producer/raw'), file = join(root,'data/apex-live-v29.json');
  mkdirSync(raw,{recursive:true}); mkdirSync(join(root,'data'));
  writeFileSync(file,'{"fixture":1}');
  git('init','-q');git('add','data');git('-c','user.name=Synthetic','-c','user.email=t@localhost','commit','-qm','fixture');
  writeFileSync(join(raw,'refresh-start-private.json'), JSON.stringify({head:git('rev-parse','HEAD')}));
  return {root,raw,file};
}
test('deployment proof requires exact main and served bytes and fails closed on a changed checkout',async t=>{
  const {root,file}=setup(t);
  assert.equal(selectionMatches(root),false);
  assert.equal(await captureSelection(root,async()=>new Response('',{status:403})),'access-denied');
  assert.equal(await captureSelection(root,async()=>new Response('{"fixture":1}\n')),'mismatch');
  assert.equal(selectionMatches(root),false);
  assert.equal(await captureSelection(root,async()=>new Response('{"fixture":1}')),'matched');
  assert.equal(selectionMatches(root),true);
  writeFileSync(file,'{"fixture":2}');
  assert.equal(selectionMatches(root),false);
});
test('no clean public review marker on partial coverage, absent selection or closed session',t=>{
  const {raw}=setup(t);
  for (const key of ['coverageIncomplete','researchUnavailable','outsideSession']) {
    writeFileSync(join(raw,'apex-review-private.json'),JSON.stringify({[key]:true,skipped:0,rows:[{}]}));
    assert.equal(reviewMarker(raw),'');
  }
});
test('only the active session requests complete order history for entry review',()=>{
  assert.match(apexEvidenceDirective(['TEST','B.B'],true), /symbol: "<TICKER>" \} with no other filter → main-all-orders-TEST\.json, main-all-orders-B\.B\.json,/);
  assert.doesNotMatch(apexEvidenceDirective(['TEST'],true), /unfiltered|main-all-orders\.json/);
  assert.doesNotMatch(apexEvidenceDirective(['TEST'],false), /main-all-orders/);
});
