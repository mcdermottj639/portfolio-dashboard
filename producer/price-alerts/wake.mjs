// Optional wake-up only. No account access, instructions or symbols on the wire.
import {etDate,strictSession} from '../market.mjs';

export async function requestReview(store,env,observedAt,now,post=fetch){
  if(env.REVIEW_MODE!=='live'||env.PRICE_DISABLED==='1')return;
  const task=env.REVIEW_TASK,token=env.REVIEW_TOKEN;
  if(!/^trig_[A-Za-z0-9]+$/.test(task)||typeof token!=='string'||!/^\S+$/.test(token))return;
  const session=strictSession(etDate(new Date(now)));
  if(!session||now>=session.closeAt||!Number.isFinite(observedAt)||observedAt<session.openAt||
     now<observedAt||now-observedAt>=300000)return;
  // The regular publisher starts at :35. Leave 20 minutes either side.
  // This limits overlap risk. Publication still needs the existing revision guard.
  const minute=new Date(now).getUTCMinutes();
  if(minute>15&&minute<55)return;
  const prior=await store.get('reviewWake');
  if(prior&&(prior.result!=='accepted'||!Number.isFinite(prior.at)||now-prior.at<45*60000))return;
  await store.put('reviewWake',{at:now,result:'uncertain'});
  try{
    const res=await post('https://api.anthropic.com/v1/claude_code/routines/'+task+'/fire',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),body:'{}',
      headers:{Authorization:'Bearer '+token,'anthropic-beta':'experimental-cc-routine-2026-04-01',
        'anthropic-version':'2023-06-01','Content-Type':'application/json'}
    });
    if(!res.ok)return;
    const result=await res.json();
    if(result?.type!=='routine_fire'||!/^session_[A-Za-z0-9_-]+$/.test(result.claude_code_session_id))return;
    await store.put('reviewWake',{at:now,result:'accepted'});
  }catch{/* Keep the reservation on uncertain acceptance. No blind retry. */}
}
