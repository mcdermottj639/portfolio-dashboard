// Temporary: the date checks alone, against the served site and the preview. Never merged.
import fs from 'node:fs';
import {checkTrueDates} from './true-date-checks.mjs';
const runtime=await import('playwright');
if(process.env.PF_BROWSER!=='webkit')process.exit(0);
const sample=JSON.parse(fs.readFileSync('tmp/experience-preview/sample.json','utf8'));
sample.generatedAt=new Date(Date.now()-25*3600000).toISOString();sample.generatedAtLabel='Sample, 4:41';
const stub=fs.readFileSync('producer/privacy-audit.mjs','utf8').match(/const CHART_STUB = `([\s\S]*?)`;/)[1];
const browser=await runtime.webkit.launch({});
for(const base of ['https://mcdermottj639.github.io/portfolio-dashboard/','https://mcdermottj639.github.io/portfolio-dashboard/','http://127.0.0.1:8767/']){
  const t0=Date.now();
  try{await checkTrueDates(browser,{base,sample,stub});console.log('DIAG PASS',base.slice(0,30),Date.now()-t0,'ms');}
  catch(e){console.log('DIAG FAIL',base.slice(0,30),String(e.message).slice(0,200).replace(/\n/g,' '));}
}
await browser.close();process.exit(1);
