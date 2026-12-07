const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('../ui/apex-review.js'),A=require('../ui/apex.js'),Alt=require('../ui/apex-alternatives.js');
const asOf='2026-12-07T07:13:00-05:00',generatedAt='2026-12-07T16:30:00Z',now=Date.parse(generatedAt);
const row={sym:'TEST',orderType:'limit',limit:90,stop:80,tp1:110,priorClose:101};
const q={last_trade_price:'100',last_trade_at:generatedAt,_fetchedAt:generatedAt};
const data={generatedAt,quotes:{TEST:q}};
test('fresh quote, frozen gap and review clock have independent sources',()=>{
 const r=R.review(row,asOf,data,now);
 assert.equal(r.kind,'deep');assert.ok(Math.abs(r.gapPct-10)<1e-10);assert.ok(r.priorGapPct>10);
 assert.equal(r.reviewDate,'2026-12-11');
 assert.equal(R.review({...row,firstRecommendedAt:'2026-11-30T12:12Z'},asOf,data,now).reviewDue,true);
 assert.equal(R.review(row,asOf,data,now+76*60000).kind,'unknown');
 for(const patch of [{last_trade_at:null,updated_at:generatedAt},{_fetchedAt:undefined},{last_trade_at:asOf},{_fetchedAt:asOf},{last_trade_price:'N/A'},{last_trade_at:'2026-12-07T19:00Z'}]){
   const u=R.review(row,asOf,{generatedAt,quotes:{TEST:{...q,...patch}}},now);
   assert.equal(u.quote,null);assert.equal(u.gapPct,null);
 }
});
test('latest timestamp wins, an undated extended quote cannot displace the regular quote',()=>{
 const check=p=>R.review(row,asOf,{generatedAt,quotes:{TEST:{...q,last_trade_at:'2026-12-07T16:20Z',last_extended_hours_trade_price:'115',...p}}},now);
 assert.equal(check({}).quote,100);
 assert.equal(check({last_extended_hours_trade_at:generatedAt}).targetReached,true);
});
test('review candidates do not alter targets and local conflicts suppress them',()=>{
 const cfg={...A.DEFAULT_CFG,researchReady:true,targets:{TEST:10},levels:{TEST:row},themeMap:{ALT:'health'}};
 const scan={asOf,rulesVersion:'test',targets:cfg.targets,top5:[row]};
 const st=A.state({positions:[],cash:10000,equity:10000,maint:.3});
 const get=(c=cfg,e={})=>R.context(scan,data,c,st,[],e,now);
 assert.equal(get().alternatives,null);
 scan.alternatives={schema:1,complete:true,asOf,rulesVersion:'test',rows:[{sym:'ALT',rank:2,limit:100,stop:90,target:120,maxPx:101,orderType:'limit',passed:[...Alt.gates]}]};
 assert.deepEqual(get().alternatives.map(x=>x.sym),['ALT']);
 assert.equal(cfg.levels.ALT,undefined);assert.equal(cfg.targets.ALT,undefined);
 assert.deepEqual(get({...cfg,wash:{ALT:{clear:'2026-12-21'}}}).alternatives,[]);
 assert.deepEqual(get(cfg,{ALT:{daysAway:1}}).alternatives,[]);
 assert.equal(get({...cfg,researchReady:false}).alternatives,null);
 // The browser supplies overrides only. The default owner-managed core must
 // stay outside the local theme denominator exactly as in the primary model.
 const partial={researchReady:true,levels:cfg.levels,targets:cfg.targets,themeMap:{ALT:'tech',X:'health'}};
 const check=other=>R.context(scan,data,partial,A.state({equity:10000,positions:[
   {symbol:'IREN',qty:75,px:100},{symbol:other,qty:25,px:100}
 ]}),[],{},now).alternatives.map(r=>r.sym);
 assert.deepEqual(check('X'),['ALT']);
 assert.deepEqual(check('NVDA'),[]);
});

test('entry observations require a post-scan trade during the same open regular session',()=>{
 const check=(trade,clock=trade,scan=asOf)=>R.review(row,scan,{generatedAt:trade,quotes:{TEST:{last_trade_price:'90',last_trade_at:trade,_fetchedAt:trade}}},Date.parse(clock)).sessionOpen;
 assert.equal(check('2026-12-07T14:30Z'),true);
 assert.equal(check('2026-12-07T14:29Z','2026-12-07T14:31Z'),false);
 assert.equal(check('2026-12-07T20:59Z','2026-12-07T21:00Z'),false);
 assert.equal(check('2026-12-07T15:00Z','2026-12-07T15:02Z','2026-12-07T15:01Z'),false);
 assert.equal(check('2026-12-24T17:59Z','2026-12-24T18:00Z'),false);
 assert.equal(check('2026-12-25T16:00Z'),false);
});
