// Preflight already established HEAD == origin/main and a clean checkout.
// Save exactly the public Pages bytes before slow collection. A local file alone
// cannot attest to deployment. Publication and dispatch re-check independently.
import { readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
const path = 'data/apex-live-v29.json';
const proof = 'apex-served-private.json';
export async function captureSelection(root, request = fetch) {
  try {
    const raw = join(root,'producer/raw');
    const result = await request('https://mcdermottj639.github.io/portfolio-dashboard/'+path+'?verify='+Date.now(),
      {redirect:'error', cache:'no-store', signal:AbortSignal.timeout(9000)});
    if (!result.ok) return result.status === 401 || result.status === 403 ? 'access-denied' : 'unavailable';
    const body = Buffer.from(await result.arrayBuffer());
    if (!body.length || !body.equals(readFileSync(join(root,path)))) return 'mismatch';
    writeFileSync(join(raw,proof), body, {flag:'wx',mode:0o600});
    return 'matched';
  } catch { return 'unavailable'; }
}
export function selectionMatches(root) {
  try {
    const raw = join(root,'producer/raw'), start = join(raw,'refresh-start-private.json');
    const copy = join(raw,proof), stat = lstatSync(copy);
    if (!stat.isFile() || stat.mtimeMs < lstatSync(start).mtimeMs || Math.floor(stat.mtimeMs)>Date.now()) return false;
    const {head} = JSON.parse(readFileSync(start));
    if (!/^[a-f0-9]{40}$/.test(head)) return false;
    const canonical = execFileSync('git',['show',head+':'+path],{cwd:root,stdio:'pipe',timeout:5000});
    return canonical.length > 0 && canonical.equals(readFileSync(join(root,path))) && canonical.equals(readFileSync(copy));
  } catch { return false; }
}
