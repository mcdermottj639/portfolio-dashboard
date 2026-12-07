// Private pre-send filter. No network, broker, scheduler, console payload or order access.
// Only the existing private sender can acknowledge a successful delivery.
import {readFileSync,writeFileSync,rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {unsent} from './apex-ready.mjs';
const path=name=>fileURLToPath(new URL('./raw/'+name,import.meta.url));
const output=path('apex-send-private.json');
rmSync(output,{force:true});
try{
  const read=name=>JSON.parse(readFileSync(path(name),'utf8'));
  const batch=read('apex-ready-private.json'), state=read('apex-delivery-private.json');
  if(!Array.isArray(state.delivered)||!Array.isArray(state.uncertain)||
     !state.publishedAt||state.publishedAt!==batch.generatedAt||state.schema!==1)
    throw new Error();
  const candidates=unsent(batch,[...state.delivered,...state.uncertain]);
  writeFileSync(output,JSON.stringify({generatedAt:batch.generatedAt,candidates}),{mode:0o600});
  console.log('Private Apex filter finished. Read the private output under the delivery protocol.');
}catch{
  console.error('No send. Verify the current publication and private delivery ledger.');
  process.exitCode=1;
}
