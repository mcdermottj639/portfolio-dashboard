// For a NEW private review only. Never replace, refresh or repair evidence.
// Start immediately before the first fresh account and order requests.
// Finish only after independently reviewing every check at the proposed size.
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const requireTrue=x=>{if(!x)throw Error('Invalid or incomplete fresh review');};
const instant=s=>typeof s==='string'&&/T.*(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
export function capture(dir,step){
  const start=join(dir,'apex-clock-private.json'),draft=join(dir,'apex-draft-private.json');
  const output=join(dir,'apex-checks.json');
  const write=(file,value)=>writeFileSync(file,JSON.stringify(value),{mode:0o600,flag:'wx'});
  const read=file=>JSON.parse(readFileSync(file,'utf8'));
  requireTrue(!existsSync(output));
  if(step==='begin'){
    requireTrue(!existsSync(draft));
    write(start,{startedAt:new Date().toISOString()});
    return;
  }
  requireTrue(step==='finish-reviewed');
  const {startedAt}=read(start),proof=read(draft);
  const now=Date.now(),begin=instant(startedAt);
  requireTrue(begin<=now&&now-begin<300000&&proof.schema===1&&Array.isArray(proof.rows)&&proof.rows.length);
  for(const row of proof.rows){
    // Preserve earlier source times. No caller-provided completion time or
    // guessed ask time. The producer still validates all evidence separately.
    requireTrue(!Object.hasOwn(row,'checkedAt')&&instant(row.askAt)>=begin&&instant(row.askAt)<=now);
    for(const k of ['accountAt','ordersAt']){
      const t=Object.hasOwn(row,k)?instant(row[k]):begin;
      requireTrue(t<=now&&now-t<300000);
      row[k]=new Date(Math.min(begin,t)).toISOString();
    }
    row.checkedAt=new Date(now).toISOString();
  }
  write(output,proof);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{capture(fileURLToPath(new URL('./raw/',import.meta.url)),process.argv[2]);}
  catch{console.error('Clock capture refused. Keep prior evidence untouched. Use only an independent fresh review.');process.exitCode=1;}
}
