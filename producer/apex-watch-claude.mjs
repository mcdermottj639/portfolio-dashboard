#!/usr/bin/env node
// Wake the existing refresh only. Never forward symbols, account data, instructions
// or a callback URL. The task must read the live book independently on every run.
import {openSync,closeSync,constants,fstatSync,readFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {etDate,strictSession} from './market.mjs';

function secret(path){
  if(!isAbsolute(path))throw Error();
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const st=fstatSync(fd);
    if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o077)||st.size>4096)throw Error();
    return readFileSync(fd,'utf8').trim();
  }finally{closeSync(fd);}
}

export async function wake(request,task,token,post=fetch,now=Date.now()){
  const session=strictSession(etDate(new Date(now)));
  const expiry=Date.parse(request?.expiresAt);
  if(!session||now<session.openAt||!(expiry>now && expiry<=Math.min(session.closeAt,now+300000))||
     request?.schema!==1||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(request.id)||
     !Array.isArray(request.symbols)||!request.symbols.length||
     !/^trig_[A-Za-z0-9]+$/.test(task)||typeof token!=='string'||!/^\S+$/.test(token))throw Error();
  const res=await post('https://api.anthropic.com/v1/claude_code/routines/'+task+'/fire',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+token,'anthropic-beta':'experimental-cc-routine-2026-04-01',
      'anthropic-version':'2023-06-01','Content-Type':'application/json'},
    body:'{}'
  });
  if(!res.ok)throw Error();
  const result=await res.json();
  if(result?.type!=='routine_fire'||!/^session_[A-Za-z0-9_-]+$/.test(result.claude_code_session_id))throw Error();
  return {id:request.id,accepted:true};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const request=JSON.parse(readFileSync(0,'utf8'));
    const result=await wake(request,process.env.APEX_WATCH_REFRESH_TASK,
      secret(process.env.APEX_WATCH_REFRESH_TOKEN_FILE));
    process.stdout.write(JSON.stringify(result)+'\n');
  }catch{
    // A timeout may follow a successful POST. The watcher quarantines this attempt.
    process.stderr.write('Private wake unconfirmed. Reconcile before retry.\n');
    process.exitCode=1;
  }
}
