// Private evidence only. Dispatch still requires its own live recheck and reservation.
import {readFileSync,writeFileSync,rmSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {publicationReader} from './apex-dispatch-publication.mjs';

export async function poll(batch,{verify,reader=publicationReader,clock=Date.now,wait=sleep}={}){
  if(!Array.isArray(batch?.candidates))throw Error('Missing batch');
  if(!batch.candidates.length)return {state:'no-candidates',tickets:[]};
  const deadline=Math.min(clock()+300000,Date.parse(batch.generatedAt)+300000);
  let reason='expired';
  while(clock()<deadline){
    const live=()=>batch.candidates.filter(c=>Date.parse(c.until)>clock());
    if(!live().length)break;
    let check=verify;
    try{check??=await reader();}catch(e){
      reason=['setup','pages-access','pages-unavailable','main-mismatch','deployment-lag'].includes(e.message)?e.message:'publication-unavailable';
      if(['setup','pages-access','main-mismatch'].includes(reason))break;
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
      }catch{/* Pages may still serve the preceding build. Never use partial evidence. */}
    }
    const now=clock();
    const valid=tickets.filter(t=>Date.parse(t.until)>now);
    if(valid.length)return {state:valid.length===batch.candidates.length?'matched':'partial',
      checkedAt:new Date(now).toISOString(),tickets:valid.map(t=>({...t,secondsLeft:Math.floor((Date.parse(t.until)-now)/1000)}))};
    if(live().length)await wait(5000);
  }
  return {state:'unverified-or-expired',reason,tickets:[]};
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
