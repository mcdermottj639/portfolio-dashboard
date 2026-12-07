const test=require('node:test');
const assert=require('node:assert/strict');
const A=require('../ui/apex.js');

// Fictional prices. The exact threshold is $100.016, so $100.02 still fails.
const edge={sym:'EDGE',entry:99.80,trigger:99.80,limit:100.02,stop:90,tp1:115.04,
  rr:1.50,composite:7.3,stopBasis:'support',orderType:'limit',tradable:true,
  dataGap:'growth missing, fwd P/E unavailable',
  why:'R/R at entry 1.499 < 1.5 — no new buy (target uses a volatility estimate)'};
const scan={core:'IREN',targets:{},top5:[edge],vetoed:[edge]};
const state=A.state({positions:[{symbol:'IREN',qty:500,px:20,avg:20}],cash:10000});
const cfg={...A.DEFAULT_CFG,themeCap:false,targets:{EDGE:10},levels:{EDGE:edge}};

test('published and legacy R/R reasons stay rejections without absorbing unrelated gates',()=>{
  const reasons=[
    edge.why, 'R/R at entry 1.21 < 1.5 — no new buy', 'R/R at entry 1.23 < 1.5',
    'R/R at entry 1.15 < 1.5 (limit and target)', 'R/R at entry 1.4 < 1.5 – no new buy',
    'R/R at entry 1.2 < 1.5; weak revenue', 'R/R at entry 1.2 < 1.5 — no new buy and earnings',
    'Other R/R at entry 1.2 < 1.5','R/R at entry 1..1 < 1.5','R/R at entry 1.2 < 1.5 (note) plus veto',
    'R/R at entry 1.2 < 1.5 (note) and earnings (Friday)'
  ];
  const o=A.opportunities({vetoed:reasons.map((why,i)=>({sym:'X'+i,why}))});
  assert.deepEqual(o.near.map(x=>x.sym),['X0','X1','X2','X3','X4']);
  assert.ok(o.near.every(x=>x.needPx==null),'no guessed prices from prose');
  assert.equal(o.qualified.length,0);
});

test('use the executable limit, keep the unrounded ratio and show the highest passing cent',()=>{
  const o=A.opportunities(scan);
  assert.equal(o.near.length,1);
  const r=o.near[0];
  assert.equal(r.rr,(edge.tp1-edge.limit)/(edge.limit-edge.stop));
  assert.equal(r.needPx,100.01);
  assert.ok((edge.tp1-r.needPx)/(r.needPx-edge.stop)>=1.5);
  assert.ok((edge.tp1-r.needPx-.01)/(r.needPx+.01-edge.stop)<1.5);
  assert.match(r.why,/1\.499/);
  assert.match(r.unlock,/\$100\.01/);
  assert.doesNotMatch(r.unlock,/-0\.0%/);
  assert.equal(o.qualified.length,0);
  const out=A.rules(state,{cfg,smaMap:{},earningsMap:{}});
  assert.equal(A.bookLines(state,out,cfg).filter(x=>x.side==='buy').length,0);
  const el={innerHTML:'',querySelector:()=>null,querySelectorAll:()=>[]};
  A.render(el,state,out,cfg,{rows:[{...edge,score:7.3}],vetoed:[edge],opps:o});
  assert.match(el.innerHTML,/EDGE <b>1\.499<\/b>/);
  assert.match(el.innerHTML,/growth missing/);
  assert.doesNotMatch(el.innerHTML,/only the R\/R floor is missing|1\.50<\/span> at entry · under|R\/R 1\.50 at the entry|Scan reported R\/R 1\.5\b/);
});

test('missing levels never borrow held exits, and equality or a conflicting veto cannot become a buy',()=>{
  const o=A.opportunities({heldLevels:[{...edge,sym:'NOLEVELS'}],vetoed:[
    {sym:'NOLEVELS',why:'R/R at entry 1.49 < 1.5'},
    {...edge,sym:'EXACT',limit:100,tp1:115},
    {...edge,sym:'TINY',limit:100,stop:90,tp1:114.999999},
    {...edge,sym:'CENT',limit:101,stop:90,tp1:115}
  ]});
  assert.equal(o.near.find(x=>x.sym==='NOLEVELS').needPx,null);
  assert.equal(o.near.find(x=>x.sym==='CENT').needPx,100);
  assert.doesNotMatch(o.near.find(x=>x.sym==='TINY').why,/1\.50(?:0*\b)/);
  assert.equal(o.qualified.length,0);
  assert.ok(!o.near.find(x=>x.sym==='EXACT')?.needPx);
});

test('rounded rejection text and score tiles use the same executable ratio',()=>{
  const row={...edge,why:'R/R at entry 1.50 < 1.5 — no new buy (estimate)'};
  assert.equal(A.formatRR(A.displayEntryRR(row)),'1.499');
  assert.equal(A.displayReason(row),'R/R at entry 1.499 · no new buy (estimate)');
  assert.equal(A.opportunities({vetoed:[row]}).near[0].needPx,100.01);
  assert.equal(A.formatRR(1.5),'1.50');
  assert.equal(A.formatRR(1.4999999999),'below 1.5');
  assert.equal(A.displayReason({why:'Other gate'}),'Other gate');
});

test('owner exits, missing legs and sub-cent risk cannot supply an executable ceiling',()=>{
  const rows=[{...edge,stopBasis:'owner stop'}, {...edge,limit:null},
    {...edge,stop:100,limit:100.01,tp1:100.02}].map((r,i)=>({...r,sym:'E'+i}));
  const o=A.opportunities({top5:rows.map(({sym})=>({...edge,sym})),vetoed:rows});
  assert.equal(o.near.length,3);
  assert.ok(o.near.every(r=>r.needPx===null));
  assert.equal(o.qualified.length,0);
});

test('carried protection cannot supply entry geometry or turn a rejection into a pass',()=>{
  for (const extra of [{carriedForward:true},{status:'held-not-target'}]) {
    const row={...edge,...extra};
    assert.equal(A.displayEntryRR(row),null);
    const near=A.opportunities({vetoed:[row]}).near[0];
    assert.equal(near.limit,null);
    assert.equal(near.needPx,null);
  }
  const uncertain={sym:'X',why:'R/R at entry 1.50 < 1.5 — no new buy'};
  assert.match(A.displayReason(uncertain),/rejection · verify/);
  assert.equal(A.opportunities({vetoed:[uncertain]}).near.length,0);
});

test('at decimal equality the estimate respects the existing unrounded app gate',()=>{
  const row={...edge,limit:101.02,stop:98.89,tp1:104.19};
  const rr=price=>(row.tp1-price)/(price-row.stop);
  assert.ok(rr(101.01)<1.5 && rr(101)>=1.5);
  assert.equal(A.opportunities({vetoed:[row]}).near[0].needPx,101);
});
