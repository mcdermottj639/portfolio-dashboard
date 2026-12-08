// Only the weekly research publisher writes this public file. No account or broker inputs.
// The caller verifies the original Monday revision before invoking this offline projection.
import { readFileSync, writeFileSync, lstatSync, renameSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import ApexLive from '../ui/apex-live.js';
import { etDate } from './market.mjs';

const output = fileURLToPath(new URL('../data/apex-live-v29.json', import.meta.url));
const validator = fileURLToPath(new URL('../scripts/validate-data.py', import.meta.url));
const slices = JSON.parse(readFileSync(new URL('./apex-paper-scan.json', import.meta.url))).batches;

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
  // A truncated set of otherwise complete slices can still look complete to the
  // scanner. Require the configured plan. A split replaces its parent by -a/-b.
  const labels = new Set(source?.universe?.batches?.map(b => b.label));
  function consume(label) {
    if (labels.delete(label)) return true;
    if (![...labels].some(x => x.startsWith(label + '-'))) return false;
    return consume(label + '-a') && consume(label + '-b');
  }
  if (labels.size !== source?.universe?.batches?.length || !slices.every(b => consume(b.label)) || labels.size)
    throw new Error('Incomplete or ambiguous scan plan.');
  const next = ApexLive.freeze(source);
  if (next.top5.length && (source.batch.sizedBy !== '60-day realized volatility' ||
      source.cohorts.find(c => c.asOf === source.asOf)?.sizedBy !== source.batch.sizedBy))
    throw new Error('Monday sizing evidence missing.');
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
  const day = doc => etDate(new Date(doc.asOf));
  if (day(next) === day(prior)) {
    if (!isDeepStrictEqual({ ...prior, withdrawn:[] }, { ...next, withdrawn:[] }))
      throw new Error('A different decision is already frozen for this Monday.');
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
  const monday = etDate(new Date(next.asOf));
  for (const paper of papers) {
    const sameDay = stamp => Number.isFinite(Date.parse(stamp)) && etDate(new Date(stamp)) === monday;
    if (paper?.cohorts?.some(c => sameDay(c?.asOf) && c.asOf !== next.asOf))
      throw new Error('A different Monday cohort already exists.');
    if (paper?.status !== 'ok' || paper?.batch?.indicative !== false || !sameDay(paper.asOf)) continue;
    if (isDeepStrictEqual(project(paper, nowMs), { ...next, withdrawn:[] })) return;
    throw new Error('Decision differs from original Monday publication.');
  }
  throw new Error('Original Monday publication unavailable.');
}

export function publish({ source, out = output, nowMs = Date.now() }) {
  if (!source || basename(out) !== basename(output)) throw new Error('Pass a Monday source and an apex-live-v29.json output.');
  const next = project(readStrict(source), nowMs);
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
    console.error('Apex v2.9 publication refused. Check the original complete Monday revision, current week, existing decision, Python 3 and output path. See producer/APEX-LIVE.md.');
    process.exitCode = 1;
  }
}
