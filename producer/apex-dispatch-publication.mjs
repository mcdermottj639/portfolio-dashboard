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

export async function checkPublication({snapshots,scans,legacyCopies,batch,key,pass,onTerms,now=Date.now()}){
  const same=xs=>xs.length===3 && xs.every(x=>Buffer.isBuffer(x)&&x.equals(xs[0]));
  requireMatch(pass && same(snapshots) && same(scans) && same(legacyCopies));
  const envelope=JSON.parse(snapshots[0]),manifest=JSON.parse(scans[0]),legacy=JSON.parse(legacyCopies[0]);
  requireMatch(envelope.enc===1 && envelope.v===1 && envelope.iter===150000);
  const data=await decryptEnvelope(envelope,pass);
  const instruments=data.main?.apexLiveChecks;
  ApexLive.validateChecks(manifest,instruments,now);
  const scan=ApexLive.build(legacy,manifest,now,instruments);
  requireMatch(scan?.liveStatus==='current' && scan.rulesVersion==='v2.9' && heldAvailable(legacy,scan,now));
  const candidates=batch.candidates.filter(c=>c.key===key);
  requireMatch(candidates.length===1 && batch.generatedAt===data.generatedAt);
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

export async function publicationReader(){
  if(!process.env.PF_PASSPHRASE)throw Error('setup');

  const git=(...args)=>execFileSync('git',args,{cwd:root,stdio:['ignore','pipe','pipe'],timeout:15000,maxBuffer:64*1024*1024});
  const head=()=>git('ls-remote','origin','refs/heads/main').toString().split(/\s/)[0];
  const ref=head();
  requireMatch(/^[a-f0-9]{40}$/.test(ref));
  // A normal publication uses a detached worktree. Its remote commit is local.
  // Unknown newer main is a reason to re-run against the new book.
  const read=async path=>{
    const res=await fetch('https://mcdermottj639.github.io/portfolio-dashboard/'+path+'?verify='+Date.now(),
      {redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
    if(res.status===403||res.status===401)throw Error('pages-access');
    if(!res.ok)throw Error('pages-unavailable');
    return [readFileSync(join(root,path)),git('show',ref+':'+path),Buffer.from(await res.arrayBuffer())];
  };
  const [snapshots,scans,legacyCopies]=await Promise.all([read('data.json'),read(manifestPath),read('data/apex-targets.json')]);
  for(const [local,remote,served] of [snapshots,scans,legacyCopies]){
    if(!local.equals(remote))throw Error('main-mismatch');
    if(!remote.equals(served))throw Error('deployment-lag');
  }
  return async(batch,key,onTerms)=>{
    const evidence=await checkPublication({snapshots,scans,legacyCopies,batch,key,onTerms,pass:process.env.PF_PASSPHRASE});
    requireMatch(head()===ref);
    return evidence;
  };
}

export async function verifyLive(batch,key,onTerms){
  return (await publicationReader())(batch,key,onTerms);
}
