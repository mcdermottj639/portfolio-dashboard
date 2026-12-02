// v282: Apple HIG minimums for the live app (owner 2026-12-02). Text never below 11px.
const test=require('node:test');const assert=require('node:assert');const fs=require('fs');const path=require('path');
const root=path.join(__dirname,'..');
const files=['index.html',...fs.readdirSync(path.join(root,'ui')).filter(f=>f.endsWith('.css')).map(f=>'ui/'+f)];
test('no live text smaller than 11px (Apple HIG iOS minimum)',()=>{
  const bad=[];
  for(const f of files){const t=fs.readFileSync(path.join(root,f),'utf8');
    for(const m of t.matchAll(/font-size\s*:\s*([\d.]+)(px|rem)/g)){const v=+m[1]*(m[2]==='rem'?16:1);if(v<11)bad.push(f+': '+m[0]);}}
  assert.deepStrictEqual(bad,[]);
});
