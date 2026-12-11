// v282: Apple HIG minimums for the live app (owner 2026-12-02). Text never below 11px.
const test=require('node:test');const assert=require('node:assert');const fs=require('fs');const path=require('path');
const root=path.join(__dirname,'..');
const files=['index.html',...fs.readdirSync(path.join(root,'ui')).filter(f=>f.endsWith('.css')).map(f=>'ui/'+f)];
// v318 (Jack, Dec 11 2026): the compact Overview snapshot tiles name 10px labels, 10.5px sub lines and 9.5px phone labels. Only rules on those tiles are exempt; every other rule still needs 11px.
const OVERVIEW_TILES=(t,i)=>{const a=t.lastIndexOf('\n',i)+1,b=t.indexOf('\n',i),line=t.slice(a,b<0?t.length:b);return line.includes('[data-ws-tab="overview"] [data-sec="snapshot"] .snap-');};
test('no live text smaller than 11px (Apple HIG iOS minimum)',()=>{
  const bad=[];
  for(const f of files){const t=fs.readFileSync(path.join(root,f),'utf8');
    for(const m of t.matchAll(/font-size\s*:\s*([\d.]+)(px|rem)/g)){const v=+m[1]*(m[2]==='rem'?16:1);if(v<11&&!OVERVIEW_TILES(t,m.index))bad.push(f+': '+m[0]);}}
  assert.deepStrictEqual(bad,[]);
});
