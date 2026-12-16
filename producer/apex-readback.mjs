// Private evidence only. Dispatch still requires its own live recheck and reservation.
import {readFileSync,writeFileSync,rmSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {publicationReader,snapshotReader} from './apex-dispatch-publication.mjs';

const failure=e=>['setup','pages-access','pages-unavailable','main-mismatch','deployment-lag','snapshot-mismatch','research-mismatch'].includes(e?.message)
  ? e.message : 'publication-unavailable';
const terminal=reason=>['setup','pages-access','main-mismatch','snapshot-mismatch'].includes(reason);

async function pollTickets(batch,{verify,reader=publicationReader,clock=Date.now,wait=sleep}){
  if(!Array.isArray(batch?.candidates))throw Error('Missing batch');
  if(!batch.candidates.length)return {state:'no-candidates',tickets:[]};
  const deadline=Math.min(clock()+300000,Date.parse(batch.generatedAt)+300000);
  let reason='expired';
  while(clock()<deadline){
    const live=()=>batch.candidates.filter(c=>Date.parse(c.until)>clock());
    if(!live().length)break;
    let check=verify;
    try{check??=await reader();}catch(e){
      reason=failure(e);
      if(terminal(reason)||reason==='research-mismatch')break;
      await wait(5000);continue;
    }
    const tickets=[];
    reason='evidence-mismatch';
    for(const c of live()){
      try{
        let terms;
        const evidence=await check(batch,c.key,t=>{terms=t;});
        if(terms && terms.qty===c.qty && terms.symbol===c.symbol && terms.until===c.until &&
           evidence.servedHash===evidence.mainHash && evidence.servedHash && evidence.generatedAt===batch.generatedAt)
          tickets.push({...terms,servedHash:evidence.servedHash});
      }catch(e){
        // A changed head invalidates every ticket from this attempt.
        if(terminal(failure(e)))return {state:'unverified-or-expired',reason:failure(e),tickets:[]};
      }
    }
    const now=clock();
    const valid=tickets.filter(t=>Date.parse(t.until)>now);
    if(valid.length)return {state:valid.length===batch.candidates.length?'matched':'partial',
      checkedAt:new Date(now).toISOString(),tickets:valid.map(t=>({...t,secondsLeft:Math.floor((Date.parse(t.until)-now)/1000)}))};
    if(live().length)await wait(5000);
  }
  return {state:'unverified-or-expired',reason,tickets:[]};
}

// A successful ticket check already authenticated the same encrypted bytes.
// Without a ticket, verify the snapshot independently of the weekly research.
async function ordinaryReadback(batch,result,opts){
  const {generatedAt}=batch;
  const {clock=Date.now,wait=sleep}=opts;
  if(result.tickets.length)return {state:'matched',generatedAt,checkedAt:result.checkedAt,servedHash:result.tickets[0].servedHash};
  if(terminal(result.reason))return {state:'unverified',reason:result.reason};
  if(typeof generatedAt!=='string'||!Number.isFinite(Date.parse(generatedAt)))return {state:'unverified',reason:'missing-build-time'};
  // Keep injected test readers isolated from the private network reader.
  const read=opts.snapshotReader??(opts.reader||opts.verify?null:snapshotReader);
  if(!read)return {state:'unverified',reason:'setup'};
  let reason;
  for(let n=0;n<6;n++){
    try{
      const proof=await read(generatedAt);
      if(proof?.generatedAt!==generatedAt||!/^[a-f0-9]{64}$/.test(proof.servedHash))throw Error('snapshot-mismatch');
      return {state:'matched',generatedAt,checkedAt:new Date(clock()).toISOString(),servedHash:proof.servedHash};
    }catch(e){
      reason=failure(e);
      if(terminal(reason))break;
      if(n<5)await wait(30000);
    }
  }
  return {state:'unverified',reason};
}

export async function poll(batch,opts={}){
  const result=await pollTickets(batch,opts);
  return {...result,snapshot:await ordinaryReadback(batch,result,opts)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const file=name=>new URL('./raw/apex-'+name+'-private.json',import.meta.url);
  try{
    rmSync(file('readback'),{force:true});
    const result=await poll(JSON.parse(readFileSync(file('ready'),'utf8')));
    writeFileSync(file('readback'),JSON.stringify(result),{mode:0o600,flag:'wx'});
    if(result.state!=='matched')process.exitCode=2;
  }catch{console.error('No verified private readback.');process.exitCode=1;}
}
