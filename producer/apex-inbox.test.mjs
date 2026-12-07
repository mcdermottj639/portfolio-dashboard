// Exercise the private document boundary without storing any private data.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,statSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cli=fileURLToPath(new URL('./apex-inbox.py',import.meta.url));
const dir=mkdtempSync(join(tmpdir(),'apex-inbox-'));
const input=join(dir,'input'),output=join(dir,'out');
const candidate={heldLevels:[{sym:'TEST',stop:6,tp1:12}],top5:[],targets:{}};
const env={source:'os/apex-targets',revision:'private-revision',complete:true,publicReviewed:true,checksPassed:true,heldSymbols:['TEST'],export:candidate};
const doc=text=>({documentId:'fixed',revisionId:'test',tabs:[{body:{content:[{sectionBreak:{}},{paragraph:{elements:[{textRun:{content:text.slice(0,3)}},{textRun:{content:text.slice(3)+'\n'}}]}}]}}]});
function run(value,status){
  writeFileSync(input,JSON.stringify(value));
  const r=spawnSync('python3',[cli,input,'fixed',output],{encoding:'utf8'});
  assert.equal(r.status,status,r.stderr);
  assert.doesNotMatch(r.stdout+r.stderr,/private-revision|TEST|Traceback/);
  return r.stdout.trim();
}
try {
  assert.equal(run(doc(' '),3),'WAITING_SOURCE');
  const good=doc(JSON.stringify(env));
  for(const obj of [{...good,documentId:'wrong'},{...good,revisionId:null},{...good,tabs:good.tabs.concat(good.tabs)},
    doc('{"source":"private-revision","source":"other"}'),doc(JSON.stringify(env).replace('"stop":6','"stop":8,"stop":6')),
    ...[{publicReviewed:false},{complete:'true'},{checksPassed:false},{source:'summary'},{revision:''},
      {heldSymbols:[]},{export:{heldLevels:[],targets:{TEST:10},top5:[{sym:'TEST',stop:6,tp1:12}]}},{heldSymbols:['TEST','LOST']},{heldSymbols:['TEST','TEST']},{extra:true},
      {export:{...candidate,heldLevels:[{sym:'TEST',stop:12,tp1:6}]}}].map(p=>doc(JSON.stringify({...env,...p})))]) {
    run(obj,1);assert.equal(existsSync(output),false);
  }
  const suggested=structuredClone(good);
  suggested.tabs[0].body.content[1].paragraph.elements[0].textRun.suggestedDeletionIds=['x'];
  run(suggested,1);
  assert.equal(run(good,0),'EXTRACTED_NEEDS_VALIDATION');
  assert.deepEqual(JSON.parse(readFileSync(output)),candidate);
  assert.equal(statSync(output).mode&0o777,0o600);
  run(good,1);
  console.log('Private inbox boundary checks passed');
} finally {rmSync(dir,{recursive:true,force:true});}

// Exercise both stages on one document. A source revision and private held list
// can never enter the reviewed bytes, even when the source is complete.
const {deliver}=await import('./apex-delivery.mjs');
const tmp=mkdtempSync(join(tmpdir(),'apex-staged-'));
try {
  const x={asOf:'2026-12-07T07:13:00-05:00',rulesVersion:'v2.8.5',core:'IREN',coreOwner:true,
    themeMapVersion:'themes-v1.1',themeMap:{TEST:'health'},themeCap:{theme:'tech',max:40,current:10,planned:0},
    targets:{},emptySlots:4,universeCount:50,gatedCount:10,heldLevels:[{sym:'TEST',stop:6,tp1:12,stopBasis:'support'}],
    blockedByCap:[],blockedByTheme:[],vetoed:[],top5:[]};
  const [source,first,main,review]=['doc','candidate','main','review'].map(n=>join(tmp,n));
  writeFileSync(source,JSON.stringify(doc(JSON.stringify({...env,export:x}))));
  writeFileSync(main,JSON.stringify({asOf:'2026-11-30T07:13:00-05:00'}));
  assert.equal(spawnSync('python3',[cli,source,'fixed',first]).status,0);
  assert.equal(deliver(first,main,review,Date.parse('2026-12-07T08:10:00-05:00')),'READY_REVIEW');
  assert.deepEqual(JSON.parse(readFileSync(review)),x);
  assert.equal(deliver(first,main,join(tmp,'next'),Date.parse('2026-12-14T08:10:00-05:00')),'REJECTED');
} finally {rmSync(tmp,{recursive:true,force:true});}
