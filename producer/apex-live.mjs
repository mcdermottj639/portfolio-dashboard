// Only the weekly research publisher writes this public file. No account or broker inputs.
// Without --source it finds the week's original scan in the paper file or main's history.
import { writeFileSync, lstatSync, renameSync, unlinkSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import ApexLive from '../ui/apex-live.js';
import { etDate } from './market.mjs';

const output = fileURLToPath(new URL('../data/apex-live-v29.json', import.meta.url));
const paperFile = fileURLToPath(new URL('../data/apex-paper-v29.json', import.meta.url));
const validator = fileURLToPath(new URL('../scripts/validate-data.py', import.meta.url));
import { coverageProblem } from './apex-scan-proof.mjs';

const weekOf = asOf => Number.isFinite(Date.parse(asOf)) ? ApexLive.week(etDate(new Date(asOf))) : null;
const isOriginal = p => p?.status === 'ok' && p.batch?.indicative === false &&
  Number.isFinite(Date.parse(p.asOf)) && ApexLive.listDay(etDate(new Date(p.asOf)));

function readStrict(path) {
  // Reuse the publication gate's duplicate-key, finite-number and UTF-8 checks even
  // for a pinned source held outside the checkout. Suppress parser payload fragments.
  const script = 'import json,pathlib,runpy,sys; print(json.dumps(runpy.run_path(sys.argv[1])["validate_file"](pathlib.Path(sys.argv[2]))))';
  try {
    return JSON.parse(execFileSync('python3', ['-I', '-c', script, validator, resolve(path)],
      { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32*1024*1024 }));
  } catch { throw new Error('Cannot validate JSON. Check Python 3, input paths and the original bytes.'); }
}

export function project(source, nowMs) {
  const problem = coverageProblem(source?.universe?.batches, source?.universe?.scanned, source?.cohorts, source?.asOf);
  if (problem) throw new Error(problem);
  const next = ApexLive.freeze(source);
  if (next.top5.length && (source.batch.sizedBy !== '60-day realized volatility' ||
      source.cohorts.find(c => c.asOf === source.asOf)?.sizedBy !== source.batch.sizedBy))
    throw new Error('Weekly sizing evidence missing.');
  ApexLive.validate(next, nowMs);
  return next;
}

export function transition(prior, next) {
  // Validate older publications against their own week. Public overrides can only
  // withdraw names. Private checks belong exclusively in the encrypted snapshot.
  for (const doc of [prior, next]) {
    ApexLive.validate(doc, Date.parse(doc.asOf));
    if (Object.keys(doc.checks).length) throw new Error('Public instrument evidence is disabled.');
  }
  if (weekOf(next.asOf) === weekOf(prior.asOf)) {
    if (!isDeepStrictEqual({ ...prior, withdrawn:[] }, { ...next, withdrawn:[] }))
      throw new Error('A different decision is already frozen for this week.');
    return 'unchanged';
  }
  if (Date.parse(next.asOf) <= Date.parse(prior.asOf)) throw new Error('Refusing an older decision.');
  return 'advance';
}

// The integrity workflow supplies historical paper revisions in publication
// order, then the proposed paper file. A daily overwrite cannot become a source.
export function verifyChange({ prior, next, papers, nowMs = Date.now() }) {
  ApexLive.validate(next, nowMs);
  if (prior && transition(prior, next) === 'unchanged') {
    if (!prior.withdrawn.every(sym => next.withdrawn.includes(sym)))
      throw new Error('A withdrawal cannot be reversed this week.');
    return;
  }
  const week = weekOf(next.asOf);
  for (const paper of papers) {
    if (paper?.cohorts?.some(c => weekOf(c?.asOf) === week && c.asOf !== next.asOf))
      throw new Error('A different cohort already exists for this week.');
    if (!isOriginal(paper) || weekOf(paper.asOf) !== week) continue;
    if (isDeepStrictEqual(project(paper, nowMs), { ...next, withdrawn:[] })) return;
    throw new Error('Decision differs from the original weekly publication.');
  }
  throw new Error('Original weekly publication unavailable.');
}

// The paper file rolls every weekday. Look for this week's original scan in the
// current file first, then in main's own history, oldest first. Never rebuild one.
export function originalScan(papers, nowMs = Date.now()) {
  const week = ApexLive.week(etDate(new Date(nowMs)));
  const found = papers.find(p => isOriginal(p) && weekOf(p.asOf) === week && p.cohorts?.some(c => c?.asOf === p.asOf));
  if (!found) throw new Error('Original weekly publication unavailable.');
  return found;
}
function history() {
  const git = (...args) => execFileSync('git', args, { cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding:'utf8', stdio:['ignore', 'pipe', 'ignore'], maxBuffer: 32*1024*1024 });
  const path = 'data/apex-paper-v29.json', papers = [readStrict(paperFile)];
  const temp = mkdtempSync(join(tmpdir(), 'apex-original-'));
  try {
    for (const sha of git('log', '--reverse', '--since=10 days ago', '--format=%H', 'origin/main', '--', path).split('\n').filter(Boolean)) {
      const file = join(temp, sha + '.json');
      writeFileSync(file, git('show', sha + ':' + path));
      papers.push(readStrict(file));
    }
  } catch { /* A shallow or offline checkout still has the current file. */ }
  finally { rmSync(temp, { recursive:true, force:true }); }
  return papers;
}

export function publish({ source, out = output, nowMs = Date.now() }) {
  if (basename(out) !== basename(output)) throw new Error('Pass an apex-live-v29.json output.');
  const next = project(source ? readStrict(source) : originalScan(history(), nowMs), nowMs);
  const temp = out + '.publishing';
  // Exclusive sibling lock also makes the check + rename safe against a parallel retry.
  writeFileSync(temp, JSON.stringify(next, null, 1) + '\n', { flag:'wx' });
  let moved = false;
  try {
    if (lstatSync(out, { throwIfNoEntry:false }) && transition(readStrict(out), next) === 'unchanged')
      return 'unchanged'; // preserve withdrawals and original bytes
    renameSync(temp, out);
    moved = true;
    return 'written';
  } finally {
    if (!moved) unlinkSync(temp);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals:true, options: {
      source:{type:'string'}, out:{type:'string'}, verify:{type:'boolean'}, prior:{type:'string'}
    } });
    if (values.verify) {
      if (values.source || values.out) throw new Error();
      verifyChange({ prior:values.prior && readStrict(values.prior), next:readStrict(output),
        papers:positionals.map(readStrict) });
      console.log('Weekly transition verified.');
    } else {
      if (values.prior || positionals.length) throw new Error();
      console.log('Apex v2.9 weekly file ' + publish(values) + '. Review and verify delivery separately.');
    }
  } catch {
    console.error('Apex v2.9 publication refused. Check the original complete weekly scan, current week, existing decision, Python 3 and output path. See producer/APEX-LIVE.md.');
    process.exitCode = 1;
  }
}
