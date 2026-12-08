import Entry from '../ui/apex-entry.js';
import ApexLive from '../ui/apex-live.js';

export const manifestPath='data/apex-live-v29.json';
export const setupIdentity=(scan,r)=>JSON.stringify([scan.asOf,scan.rulesVersion,r.sym,
  r.orderType,r.trigger,r.limit,r.stop,r.tp1]);

const positive=x=>Number.isFinite(x)&&x>0;
const requireValid=x=>{if(!x)throw Error('Watch input unavailable');};

// Price monitors can request a private check for a plain limit with unknown
// availability. Only the separate account review can approve an entry.
export function watchList(manifest,now,day){
  // The shared validator owns the reward/risk floor, independent stop,
  // source version, weekly freshness, withdrawal list and selection rules.
  ApexLive.validate(manifest,now);
  const scan=ApexLive.build(null,manifest,now);
  requireValid(scan?.liveStatus==='current' && scan.rulesVersion==='v2.9');
  const rows=[];
  for(const r of scan.top5){
    // The public selection contains no verified breakout trigger. A padded
    // limit, a simulated trigger or a private approval cannot replace one.
    if(r.orderType!=='limit'||r.tradable===false)continue;
    requireValid(r.picked===true && r.sym!=='IREN' && positive(scan.targets[r.sym]) &&
      r.trigger===r.limit);
    const review=Entry.classify({asOf:r.firstRecommendedAt,now});
    requireValid(typeof review.reviewDue==='boolean');
    if(review.reviewDate>=day)rows.push({...r,due:review.reviewDue});
  }
  return {scan,rows};
}
