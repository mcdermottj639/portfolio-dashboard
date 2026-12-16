// Verify the exact private build before reservation and again before release.
// Never print decrypted data or accept a caller-selected remote or output path.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import R from '../ui/apex-review.js';
import ApexLive from '../ui/apex-live.js';
import {manifestPath,setupIdentity} from './apex-alert-source.mjs';
import {heldAvailable} from './apex-ready.mjs';
import {decryptEnvelope} from './emit.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const hash=x=>createHash('sha256').update(x).digest('hex');
const requireMatch=ok=>{if(!ok)throw Error('Unverified Apex publication');};

const same=xs=>Array.isArray(xs) && xs.length===3 && [0,1,2].every(i=>Buffer.isBuffer(xs[i])&&xs[i].equals(xs[0]));
async function authenticate(snapshots,pass,generatedAt){
  requireMatch(pass && same(snapshots) && typeof generatedAt==='string' && Number.isFinite(Date.parse(generatedAt)));
  const envelope=JSON.parse(snapshots[0]);
  requireMatch(envelope.enc===1 && envelope.v===1 && envelope.iter===150000);
  const data=await decryptEnvelope(envelope,pass);
  requireMatch(data.generatedAt===generatedAt);
  return data;
}

// Snapshot evidence alone can never satisfy a ticket's publication contract.
export async function checkSnapshot({snapshots,pass,generatedAt}){
  await authenticate(snapshots,pass,generatedAt);
  return {generatedAt,servedHash:hash(snapshots[2])};
}

export async function checkPublication({snapshots,scans,legacyCopies,batch,key,pass,onTerms,now=Date.now()}){
  requireMatch(same(scans) && same(legacyCopies));
  const manifest=JSON.parse(scans[0]),legacy=JSON.parse(legacyCopies[0]);
  const data=await authenticate(snapshots,pass,batch.generatedAt);
  const instruments=data.main?.apexLiveChecks;
  ApexLive.validateChecks(manifest,instruments,now);
  const scan=ApexLive.build(legacy,manifest,now,instruments);
  requireMatch(scan?.liveStatus==='current' && scan.rulesVersion==='v2.9' && heldAvailable(legacy,scan,now));
  const candidates=batch.candidates.filter(c=>c.key===key);
  requireMatch(candidates.length===1);
  const c=candidates[0], a=data.main?.apexChecks?.[c.symbol];
  const rows=scan.top5.filter(r=>r.sym===c.symbol);
  requireMatch(c.strategy==='v2.9' && instruments[c.symbol]?.tradable===true && a && a.book==='Apex' && a.symbol===c.symbol && a.qty===c.qty &&
    a.scan===c.scan && a.scan===scan.asOf && a.version===scan.rulesVersion &&
    scan.targets[c.symbol]>0 && rows.length===1 && rows[0].picked===true && rows[0].tradable===true &&
    ['orderType','trigger','limit','stop','tp1'].every(k=>rows[0][k]===a[k]) &&
    hash(setupIdentity(scan,rows[0]))===key);
  const review=R.review(rows[0],scan.asOf,data,now);
  const approval=R.approval(scan,rows[0],data,review,now);
  requireMatch(approval && now<Date.parse(c.until) && Date.parse(c.until)<=approval.until);
  const [builtHash,mainHash,servedHash]=snapshots.map(hash);
  const [scanHash,mainScanHash,servedScanHash]=scans.map((b,i)=>
    hash(JSON.stringify([JSON.parse(b),JSON.parse(legacyCopies[i])])));
  onTerms?.({symbol:a.symbol,qty:a.qty,orderType:a.orderType,trigger:a.trigger,limit:a.limit,stop:a.stop,target:a.tp1,ask:a.ask,until:c.until});
  return {generatedAt:data.generatedAt,builtHash,mainHash,servedHash,scanHash,mainScanHash,servedScanHash};
}

function publicationSource(){
  if(!process.env.PF_PASSPHRASE)throw Error('setup');

  const git=(...args)=>execFileSync('git',args,{cwd:root,stdio:['ignore','pipe','pipe'],timeout:15000,maxBuffer:64*1024*1024});
  const head=()=>git('ls-remote','origin','refs/heads/main').toString().split(/\s/)[0];
  const ref=head();
  if(!/^[a-f0-9]{40}$/.test(ref))throw Error('main-mismatch');
  // A normal publication uses a detached worktree. Its remote commit is local.
  // Unknown newer main is a reason to re-run against the new book.
  const read=async path=>{
    const res=await fetch('https://mcdermottj639.github.io/portfolio-dashboard/'+path+'?verify='+Date.now(),
      {redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
    if(res.status===403||res.status===401)throw Error('pages-access');
    if(!res.ok)throw Error('pages-unavailable');
    let remote,local;
    const mismatch=path==='data.json'?'main-mismatch':'research-mismatch';
    try{remote=git('show',ref+':'+path);local=readFileSync(join(root,path));}catch{throw Error(mismatch);}
    if(!local.equals(remote))throw Error(mismatch);
    const served=Buffer.from(await res.arrayBuffer());
    if(!remote.equals(served))throw Error('deployment-lag');
    return [local,remote,served];
  };
  const confirm=()=>{
    let current;
    try{current=head();}catch{throw Error('main-mismatch');}
    if(current!==ref)throw Error('main-mismatch');
  };
  return {read,confirm};
}

// No scan or held plan is required to verify the encrypted account publication.
export async function snapshotReader(generatedAt){
  const {read,confirm}=publicationSource();
  const snapshots=await read('data.json');
  let evidence;
  try{evidence=await checkSnapshot({snapshots,pass:process.env.PF_PASSPHRASE,generatedAt});}
  catch{throw Error('snapshot-mismatch');}
  confirm();
  return evidence;
}

export async function publicationReader(){
  const {read,confirm}=publicationSource();
  const [snapshots,scans,legacyCopies]=await Promise.all([read('data.json'),read(manifestPath),read('data/apex-targets.json')]);
  return async(batch,key,onTerms)=>{
    const evidence=await checkPublication({snapshots,scans,legacyCopies,batch,key,onTerms,pass:process.env.PF_PASSPHRASE});
    confirm();
    return evidence;
  };
}

export async function verifyLive(batch,key,onTerms){
  return (await publicationReader())(batch,key,onTerms);
}
