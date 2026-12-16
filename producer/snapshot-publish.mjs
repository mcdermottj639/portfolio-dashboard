// Publish an encrypted snapshot and its percentage-only widget. A detached worktree leaves the working branch,
// tracked edits and staging area untouched. No force checkout, reset or force push.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { publicPerformance } from './perf-public.mjs';
import { decryptEnvelope } from './emit.mjs';

// Daily Picks grading coverage marker (pickgrade.gradingMarker): "grades 31/34 2 pending was 28/34".
export const GRADES_MARKER_RE = /^grades \d{1,3}\/\d{1,3}( \d{1,3} pending)?( was \d{1,3}\/\d{1,3})?$/;

export async function assertEncryptedSnapshot(bytes, passphrase) {
  if (!passphrase) throw new Error('PF_PASSPHRASE is required; refusing to publish.');
  const envelope = JSON.parse(bytes.toString());
  const keys = ['enc', 'v', 'iter', 'salt', 'iv', 'ct'];
  if (envelope?.enc !== 1 || envelope.v !== 1 || envelope.iter !== 150000
      || Object.keys(envelope).some(k => !keys.includes(k))) {
    throw new Error('Snapshot must contain only the supported encrypted envelope.');
  }
  for (const [key, size] of [['salt', 16], ['iv', 12], ['ct', null]]) {
    const value = envelope[key];
    if (typeof value !== 'string' || Buffer.from(value, 'base64').toString('base64') !== value
        || (size ? Buffer.from(value, 'base64').length !== size : Buffer.from(value, 'base64').length < 16)) {
      throw new Error(`Invalid encrypted snapshot field: ${key}`);
    }
  }
  // Successful authentication is required, not merely an enc:1 marker.
  return decryptEnvelope(envelope, passphrase);
}

export async function publishSnapshot({ root, bytes, passphrase, sourceBlob, label, note = '', review = '', grades = '' }) {
  // Derive both files from the same authenticated bytes. Never stage a
  // sidecar from an earlier run, the caller, or the user's checkout.
  const data = await assertEncryptedSnapshot(bytes, passphrase);
  const feed = 'data/perf-public.json';
  const widget = JSON.stringify(publicPerformance(data)) + '\n';
  if (!/^[a-f0-9]{40,64}$/.test(sourceBlob || '')) throw new Error('Missing source snapshot identity.');
  const git = (args, options = {}) => execFileSync('git', args, {
    cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...options,
  }).trim();
  git(['fetch', 'origin', 'main']);
  const parent = git(['rev-parse', 'refs/remotes/origin/main']);
  if (git(['rev-parse', `${parent}:data.json`]) !== sourceBlob) {
    throw new Error('Remote snapshot changed during this run. Refusing to overwrite newer history; start a fresh run.');
  }
  const blob = git(['hash-object', '-w', '--stdin'], { input: bytes });
  if (blob === sourceBlob) return { published: false, commit: parent };
  const raw = join(root, 'producer', 'raw');
  mkdirSync(raw, { recursive: true });
  const scratch = mkdtempSync(join(raw, 'snapshot-publish-'));
  const worktree = join(scratch, 'checkout');
  let attached = false;
  try {
    git(['worktree', 'add', '--detach', worktree, parent]);
    attached = true;
    writeFileSync(join(worktree, 'data.json'), bytes);
    const workGit = args => git(args, { cwd: worktree });
    const widgetBlob = git(['hash-object', '--stdin'], { input: widget });
    mkdirSync(join(worktree, 'data'), { recursive: true });
    writeFileSync(join(worktree, feed), widget);
    execFileSync('python3', ['scripts/validate-data.py', feed], { cwd: worktree, stdio: 'pipe' });
    workGit(['add', 'data.json', feed]);
    // Normal commit preserves configured Git hooks. Inspect the finished commit too:
    // a hook must not silently stage unrelated files or change the encrypted payload.
    workGit(['commit', '-m', `data: snapshot ${label}` + (/^[\w ./-]{1,40}$/.test(note) ? ` · ${note}` : '') +
      (GRADES_MARKER_RE.test(grades) ? ` · ${grades}` : '') +
      (/^apex review (ok|skipped \d{1,2})$/.test(review) ? ` · ${review}` : '')]);
    const commit = workGit(['rev-parse', 'HEAD']);
    const paths = workGit(['diff', '--name-only', parent, commit]);
    if (paths !== 'data.json' && paths !== 'data.json\n' + feed) throw new Error('Publish tree contains unexpected changes.');
    if (workGit(['rev-parse', commit + ':' + feed]) !== widgetBlob)
      throw new Error('Committed widget differs from the percentage-only projection.');
    if (workGit(['rev-parse', `${commit}:data.json`]) !== blob)
      throw new Error('Committed snapshot differs from the authenticated encrypted payload.');
    // A rejection is terminal. No alternate transport, force push, or blind retry.
    git(['push', 'origin', `${commit}:refs/heads/main`]);
    const remote = git(['ls-remote', 'origin', 'refs/heads/main']).split(/\s+/)[0];
    if (remote !== commit) {
      const error = new Error(`Push returned, but remote verification differs. Inspect commit ${commit}; do not blindly retry.`);
      error.code = 'PUBLISH_UNVERIFIED';
      throw error;
    }
    return { published: true, commit };
  } finally {
    // No force removal: preserve a failed hook's dirty checkout for diagnosis.
    if (attached) {
      try { git(['worktree', 'remove', worktree]); attached = false; }
      catch { console.warn('[publish] Retained temporary worktree after failure:', worktree); }
    }
    if (!attached) rmSync(scratch, { recursive: true });
  }
}

// Public commit marker. A count only: no symbol, size or account detail.
// Missing or unreadable audit says nothing, so the watchdog treats it as unknown.
export function reviewMarker(raw){
  try{
    const a=JSON.parse(readFileSync(join(raw,'apex-review-private.json'),'utf8'));
    if(!Array.isArray(a.rows)||!a.rows.length||!Number.isSafeInteger(a.skipped)||a.skipped<0)return '';
    return a.skipped?'apex review skipped '+Math.min(a.skipped,99):'apex review ok';
  }catch{return '';}
}

// Daily Picks grading coverage (Dec 9 2026): counts only, written by build-data. Missing → no marker.
export function gradesMarker(raw){
  try{ const m=JSON.parse(readFileSync(join(raw,'picks-grades-marker.json'),'utf8')).marker;
    return GRADES_MARKER_RE.test(m)?m:''; }catch{return '';}
}
