'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {derive,ordered,points}=require('../ui/momentum.js');
const names=['AAA','BBB','CCC','DDD','ZZZ'];
const data=names.map((symbol,i)=>({symbol,val:[430,350,300,290,1][i],pct:[31,26,21,20,.1][i],px:[115,95,43,91,40][i],cost:i===3?0:50,pnlP:2}));
const feed={rsi:{AAA:76,BBB:31,CCC:54,ZZZ:0},sma:{AAA:100,BBB:100,ZZZ:50},ov:{AAA:{PERatio:17,EPS:0,DividendYield:0,QuarterlyRevenueGrowthYOY:.041},DDD:{EPS:-.35}}};
test('selection combines holdings with partial coverage without inventing zeroes',()=>{
  const rows=derive(data,250,feed);
  assert.deepEqual(rows.map(r=>r.sym),names.slice(0,4));
  assert.ok(Math.abs(rows[0].growth-4.1)<1e-10);assert.equal(rows[0].yield,0);assert.equal(rows[0].eps,0);
  assert.equal(rows[2].delta,null);assert.equal(rows[3].pnl,null);assert.equal(rows[3].eps,-.35);
  assert.equal(rows[0].delta,15);assert.equal(rows[1].signal,'Bearish');
  assert.deepEqual(ordered(rows,'eps',1).map(r=>r.sym),['DDD','AAA','BBB','CCC']);
  assert.deepEqual(ordered(rows,'eps',-1).map(r=>r.sym),['AAA','DDD','BBB','CCC']);
  assert.equal(points(rows).marks.length,2);
  assert.equal(derive(data,1,feed)[4].rsi,0);
  assert.deepEqual(derive([],1,{}),[]);
});
test('chart area tracks weight, extremes stay in view, and missing prices never plot',()=>{
  const a=derive(data,1,feed);
  a[0].delta=400;a[1].delta=-80;
  const {marks}=points(a);
  assert.ok(marks.length===3 && marks.every(m=>m.x-m.radius>=0 && m.x+m.radius<=550 && m.y>=24 && m.y<=238));
  assert.ok(Math.abs((marks[0].radius/marks[1].radius)**2-31/26)<1e-8);
  const valued=derive([{...data[0],px:0,pnlP:12}],1,feed);
  assert.equal(points(valued).marks.length,0);
  assert.equal(valued[0].pnl,12,'a valued holding retains its return without a share price');
});
