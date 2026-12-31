// Publish ONLY an encrypted snapshot. A detached worktree leaves the working branch,
// tracked edits and staging area untouched. No force checkout, reset or force push.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { decryptEnvelope, snapshotForm } from './emit.mjs';
import { validatePerfPublic } from './perf-public.mjs';

// The only other file a snapshot commit may carry: the percent-only widget file.
export const PERF_PUBLIC = 'data/perf-public.json';

// Daily Picks grading coverage marker (pickgrade.gradingMarker): "grades 31/34 2 pending was 28/34".
export const GRADES_MARKER_RE = /^grades \d{1,3}\/\d{1,3}( \d{1,3} pending)?( was \d{1,3}\/\d{1,3})?$/;

export async function assertEncryptedSnapshot(bytes, passphrase) {
  if (!passphrase) throw new Error('PF_PASSPHRASE is required; refusing to publish.');
  const envelope = JSON.parse(bytes.toString());
  const form = snapshotForm(envelope);
  const keys = ['enc', 'v', 'iter', 'salt', 'iv', 'ct', ...(form === 'gzip' ? ['zip'] : [])];
  if (!form || Object.keys(envelope).some(k => !keys.includes(k))) {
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
  await decryptEnvelope(envelope, passphrase);
}

export async function publishSnapshot({ root, bytes, passphrase, sourceBlob, label, note = '', review = '', grades = '', perfBytes = null, cause = '', files = '' }) {
  await assertEncryptedSnapshot(bytes, passphrase);
  // Optional widget file: validated before anything is written. Invalid → refuse the whole publish.
  if (perfBytes != null) validatePerfPublic(JSON.parse(Buffer.from(perfBytes).toString('utf8')));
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
    workGit(['add', 'data.json']);
    if (perfBytes != null) {
      mkdirSync(join(worktree, 'data'), { recursive: true });
      writeFileSync(join(worktree, PERF_PUBLIC), perfBytes);
      workGit(['add', PERF_PUBLIC]);
    }
    // Normal commit preserves configured Git hooks. Inspect the finished commit too:
    // a hook must not silently stage unrelated files or change the encrypted payload.
    workGit(['commit', '-m', `data: snapshot ${label}` + (/^[\w ./-]{1,40}$/.test(note) ? ` · ${note}` : '') +
      (GRADES_MARKER_RE.test(grades) ? ` · ${grades}` : '') +
      (/^apex review (ok|skipped \d{1,2})$/.test(review) ? ` · ${review}` : ''),
      // Second paragraph, never the subject: the watchdog and every subject check stay as they were.
      ...(CAUSE_RE.test(cause) ? ['-m', cause] : []),
      ...(CAUSE_RE.test(cause) && FILES_RE.test(files) ? ['-m', files] : [])]);
    const commit = workGit(['rev-parse', 'HEAD']);
    const paths = workGit(['diff', '--name-only', parent, commit]).split('\n').filter(Boolean);
    if (!paths.includes('data.json') || paths.some(p => p !== 'data.json' && !(perfBytes != null && p === PERF_PUBLIC)))
      throw new Error('Publish tree contains unexpected changes.');
    if (perfBytes != null && workGit(['rev-parse', `${commit}:${PERF_PUBLIC}`]) !== git(['hash-object', '--stdin'], { input: perfBytes }))
      throw new Error('Committed widget file differs from the validated bytes.');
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
    if (a.skipped) return 'apex review skipped '+Math.min(a.skipped,99);
    if (a.coverageIncomplete || a.researchUnavailable || a.outsideSession) return '';
    return 'apex review ok';
  }catch{return '';}
}

// Why a skipped check stopped, as a coarse public line for the commit body: up to four fixed words
// with counts (timing, files, coverage, account). No file name, symbol, order state or account detail.
// Empty unless the check was skipped and build-data wrote exactly that shape.
const CAUSES=['timing','files','coverage','account'];
export const CAUSE_RE=/^apex review cause: (?:timing|files|coverage|account) \d{1,2}(?:, (?:timing|files|coverage|account) \d{1,2}){0,3}$/;
export function reviewCause(raw){
  try{
    const a=JSON.parse(readFileSync(join(raw,'apex-review-private.json'),'utf8'));
    if(!Number.isSafeInteger(a.skipped)||a.skipped<1||!a.causes||typeof a.causes!=='object')return '';
    const parts=CAUSES.filter(c=>Number.isSafeInteger(a.causes[c])&&a.causes[c]>0).map(c=>c+' '+Math.min(a.causes[c],99));
    const line='apex review cause: '+parts.join(', ');
    return CAUSE_RE.test(line)?line:'';
  }catch{return '';}
}

// Which saved replies those were, for a third commit paragraph: the file's name and one fixed word
// (owner, Dec 30 2026: "Yes, name the files"). An order or account reason is only the word
// 'account'. Anything that is not exactly that shape is dropped, and at most twelve are listed.
const FILE_ITEM='[a-z]+(?:-[a-z]+){0,4} \\((?:too old|no recent ask|not saved|unreadable|incomplete history|not a valid withdrawal|misses a pick|account)\\)';
export const FILES_RE=new RegExp('^apex review files: '+FILE_ITEM+'(?:, '+FILE_ITEM+'){0,11}$');
export function reviewCauseFiles(raw){
  try{
    const a=JSON.parse(readFileSync(join(raw,'apex-review-private.json'),'utf8'));
    if(!reviewCause(raw)||!Array.isArray(a.causeFiles))return '';
    const item=new RegExp('^'+FILE_ITEM+'$');
    const names=[...new Set(a.causeFiles.filter(s=>typeof s==='string'&&item.test(s)))].slice(0,12);
    const line='apex review files: '+names.join(', ');
    return FILES_RE.test(line)?line:'';
  }catch{return '';}
}

// Why the check above could not finish: raw file names with one fixed reason each, for the run's
// private log only. Anything that is not exactly that shape is dropped, never printed.
export function reviewGaps(raw){
  try{
    const a=JSON.parse(readFileSync(join(raw,'apex-review-private.json'),'utf8'));
    return (Array.isArray(a.unusable)?a.unusable:[]).filter(s=>typeof s==='string'&&/^[a-z-]{1,40}\.json \([a-z ,-]{1,60}\)$/.test(s));
  }catch{return [];}
}

// Daily Picks grading coverage (Dec 9 2026): counts only, written by build-data. Missing → no marker.
export function gradesMarker(raw){
  try{ const m=JSON.parse(readFileSync(join(raw,'picks-grades-marker.json'),'utf8')).marker;
    return GRADES_MARKER_RE.test(m)?m:''; }catch{return '';}
}
