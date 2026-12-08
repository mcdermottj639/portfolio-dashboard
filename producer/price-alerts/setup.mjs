// Run on the owner's computer. Keep paper keys and pairing codes out of
// arguments, shell history, project files, diagnostic messages and chat.
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {createInterface} from 'node:readline';
import {Writable} from 'node:stream';
import {stripVTControlCharacters} from 'node:util';
import {fileURLToPath,pathToFileURL} from 'node:url';

const here=dirname(fileURLToPath(import.meta.url));
const name='apex-private-prices';
const version='4.171.1';
class Stop extends Error {}
const requireThat=(ok,msg)=>{if(!ok)throw new Stop(msg);};

async function ask(label,hidden=false){
  process.stdout.write(label+' ');
  const output=hidden ? new Writable({write(_chunk,_encoding,next){next();}}) : process.stdout;
  const rl=createInterface({input:process.stdin,output,terminal:true,historySize:0});
  try{
    return await new Promise((resolve,reject)=>{
      rl.once('SIGINT',()=>reject(new Stop('Cancelled.')));
      rl.once('close',()=>reject(new Stop('Input ended.')));
      rl.question('',answer=>resolve(answer.trim()));
    });
  }finally{
    rl.close();
    if(hidden)process.stdout.write('\n');
  }
}

export function npmCommand(args,platform=process.platform,exe=process.execPath){
  // The official Node Windows installer puts npm-cli.js next to node.exe.
  // Invoke it with Node to avoid cmd.exe quoting and command interpolation.
  const command=['exec','--yes','--package=wrangler@'+version,'--','wrangler',...args];
  return platform==='win32'
    ? [exe,[join(dirname(exe),'node_modules','npm','bin','npm-cli.js'),...command]]
    : ['npm',command];
}

export function wrangler(args,account,input,run=spawnSync){
  const env={...process.env};
  // Use browser OAuth only. Never inherit an alternate API target or token.
  for(const key of Object.keys(env))if(/^(CLOUDFLARE_|CF_|WRANGLER_)/i.test(key))delete env[key];
  if(account)env.CLOUDFLARE_ACCOUNT_ID=account;
  const logs=mkdtempSync(join(tmpdir(),'apex-wrangler-'));
  try{
    Object.assign(env,{WRANGLER_SEND_METRICS:'false',WRANGLER_LOG_SANITIZE:'true',
      WRANGLER_LOG_PATH:join(logs,'setup.log'),CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:'false'});
    if(input)env.WRANGLER_LOG='log';
    const [file,argv]=npmCommand(args);
    const result=run(file,argv,{cwd:here,env,shell:false,
      stdio:input?['pipe','pipe','ignore']:'inherit',input:input && JSON.stringify(input)+'\n'});
    // The pinned CLI can exit zero on empty stdin. Require acknowledgment
    // of every uploaded name and never forward the raw CLI response.
    const output=stripVTControlCharacters(result.stdout?.toString()??'');
    const confirmed=!input||Object.keys(input).every(k=>output.includes('Successfully created secret for key: '+k));
    requireThat(!result.error && result.status===0 && confirmed,input
      ? 'Secret upload was not confirmed. Check the Worker in Cloudflare and rotate the pairing code before using it.'
      : 'Wrangler did not complete '+args[0]+'. Check the account and Worker in Cloudflare before continuing.');
  }finally{rmSync(logs,{recursive:true,force:true});}
}

export async function setup(args,{prompt=ask,run=wrangler,show=console.log}={}){
  const rotate=args[0]==='--rotate-pair';
  requireThat(args.length===0||(rotate && args.length===1),'Run setup.mjs with no arguments or --rotate-pair. Never pass keys as arguments.');
  show('Sign in to Cloudflare in the browser. Use only a Workers Free account.');
  run(['login']);
  run(['whoami']);
  const account=await prompt('Copy the 32-character account ID above for your Workers Free account.');
  requireThat(/^[a-f0-9]{32}$/i.test(account),'Expected a Cloudflare account ID.');
  show(rotate
    ? 'This replaces the pairing code on your existing '+name+' Worker. Pairing again replaces the linked device.'
    : 'This deploys '+name+' and enables scheduled price checks. Confirm that this name is unused in this account.');
  requireThat(await prompt('Type FREE to confirm the Workers Free plan and proceed. Anything else stops setup.')==='FREE','Stopped before changing the Worker.');
  const secrets={};
  if(!rotate){
    const email=await prompt('Enter a contact email for the push service (hidden).',true);
    requireThat(/^[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email),'Enter a valid contact email.');
    secrets.VAPID_SUBJECT='mailto:'+email;
    secrets.ALPACA_KEY=await prompt('Paste your Alpaca Paper key ID beginning with PK (hidden).',true);
    requireThat(/^PK[A-Za-z0-9_-]{8,126}$/.test(secrets.ALPACA_KEY),'Use a Paper API key ID beginning with PK. Live keys are refused.');
    secrets.ALPACA_SECRET=await prompt('Paste its Paper secret (hidden).',true);
    requireThat(/^[!-~]{12,256}$/.test(secrets.ALPACA_SECRET),'The Paper secret is missing or malformed.');
    run(['deploy','--name',name,'--config','wrangler.jsonc'],account);
  }
  secrets.PAIR_CODE=randomBytes(32).toString('base64url');
  run(['secret','bulk','--name',name,'--config','wrangler.jsonc'],account,secrets);
  show('Cloudflare accepted the secret upload. Use the HTTPS workers.dev address shown in your Worker overview.');
  show('Move this one-use code privately to your iPhone using your password manager. Do not share it.');
  show(secrets.PAIR_CODE);
  show('Pair inside Portfolio Dashboard, then close this terminal window. Pairing alone does not enable live alerts.');
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [major,minor]=process.versions.node.split('.').map(Number);
    requireThat(major>22||(major===22&&minor>=12),'Install the current Node.js LTS release first.');
    requireThat(process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY,'Run in a private interactive terminal without redirection.');
    await setup(process.argv.slice(2));
  }catch(error){
    console.error(error instanceof Stop ? error.message : 'Setup stopped. Inspect the Worker in Cloudflare before retrying.');
    process.exitCode=1;
  }
}
