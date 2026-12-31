// producer/run.mjs — the single deterministic entrypoint for the producer's tail.
//
// The scheduled agent's ONLY job becomes: make the Robinhood MCP calls and `Write` the raw
// files into producer/raw/ (per PRODUCER.md), then run:
//
//     node producer/run.mjs "<label>" --no-av --no-extfund --no-flow
//
// This script does EVERYTHING else deterministically — picks,
// options, the encrypted build, validation, and the git commit/push — with no improvised shell,
// subject to the host permission checks. A denial is terminal; do not bypass it.
// Mandatory validation and authenticated encryption precede every publish.
//
// Flags:
//   --require-open   exit without building/pushing when US equities are closed (old behavior).
//                    Default: allow a preflight-authorized off-hours build.
//   --no-push        build + validate but don't commit/push (dry run).
//   --apex-fast      defer optional enrichment. Still requires the normal full core inputs.
//   --no-av --no-extfund --no-flow are permanent, including when flags are omitted.
import { discardOutput, optionalOutput, saveObservations } from './refresh-plan.mjs';
import { accountInputs, RefreshError, verifyAccounts, verifyStart } from './refresh-accounts.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { isMarketOpen, etDate } from './market.mjs';
import { assertEncryptedSnapshot, publishSnapshot, reviewMarker, reviewGaps, reviewCause, reviewCauseFiles, gradesMarker } from './snapshot-publish.mjs';
import { resolveLabel } from './snapshot-label.mjs';
import { picksStatusNote } from './preflight-directives.mjs';
import { decryptEnvelope } from './emit.mjs';
import { buildPerfPublic } from './perf-public.mjs';
import { isDeepStrictEqual } from 'node:util';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const RAW = join(__dirname, 'raw');
const args = process.argv.slice(2);
const fast=args.includes("--apex-fast");
const flags = new Set(args.filter((a) => a.startsWith('--')));
const publish = !flags.has('--no-push');
// Labels always come from the server clock. Never echo untrusted arguments.
const labelInfo = resolveLabel(args.find((a) => !a.startsWith('--')));
const label = labelInfo.label;
const log = (...m) => console.log('[run]', ...m);
if (labelInfo.warning) log('supplied label invalid or outside tolerance; using clock label');
const started = Date.now();
function stop(reason) {
  console.error('[run] NOT_PUBLISHED —', reason);
  process.exit(1);
}
function failMessage(error, fallback) {
  if (error instanceof RefreshError) return error.message;
  const details = String(error.stderr || error.error?.code || error.message || '');
  if (/permission denied|access denied|approval denied|EACCES|EPERM|(?:HTTP|error|status)[: ]+403\b|authentication failed/i.test(details))
    return 'access or authentication denied';
  if (/^Remote snapshot changed during this run/.test(details)) return 'Remote snapshot changed during this run';
  if (/ACCOUNT MIX-UP/.test(details)) return 'account mix-up guard';
  return fallback;
}
// Build and validator output contains private values even on success. Emit only
// fixed outcomes, elapsed times and allowlisted warnings. Never forward stderr.
function stage(script, optional = false, extra = []) {
  const at = Date.now();
  const env = { ...process.env };
  for (const k of ['ALPHAVANTAGE_KEY', 'FINNHUB_KEY', 'FMP_KEY']) delete env[k];
  const result = spawnSync(process.execPath, [join(__dirname, script), ...extra], {
    cwd: ROOT, env, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', maxBuffer: 4 * 1024 * 1024
  });
  const ok = result.status === 0 && !result.error;
  log(script, ok ? 'exited zero' : 'failed', Date.now() - at, 'ms');
  if (!ok) {
    const reason = failMessage(result, 'stage error');
    const message = (script === 'validate.mjs' ? 'validation' : script) + ' failed — ' + reason;
    if (!optional || reason === 'access or authentication denied') stop(message);
    log('Optional step incomplete:', message);
  } else if (script === 'build-data.mjs') {
    for (const warning of ['decision log SHRANK', 'order history was not refreshed', 'order-history coverage is incomplete',
      'DRAWDOWN', '[alerts] skipped', '[agentic-trigger] skipped', 'APEX REVIEW INCOMPLETE']) {
      if (result.stderr.includes(warning)) log('WARNING:', warning);
    }
  }
  return ok;
}

// Deterministic market-hours gate (shared with preflight.mjs via market.mjs).
const open = isMarketOpen();
log(`market is ${open ? 'OPEN' : 'CLOSED'} · label "${label}"`);
if (!open && flags.has('--require-open')) { log('closed + --require-open → nothing to do, exiting clean.'); process.exit(0); }

// Fail before building if we cannot preserve/decrypt the prior history. Publishing always
// requires a passphrase; plaintext remains available only for explicit local --no-push runs.
let sourceBlob, inputs, since = 0;
try {
  if (publish && !process.env.PF_PASSPHRASE) stop('PF_PASSPHRASE is required for publishing');
  const prior = readFileSync(join(ROOT, 'data.json'));
  if (publish || JSON.parse(prior).enc === 1)
    await assertEncryptedSnapshot(prior, process.env.PF_PASSPHRASE);
  if (publish) {
    const git = args => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }).trim();
    sourceBlob = git(['rev-parse', 'HEAD:data.json']);
    since = verifyStart(RAW, { head: git(['rev-parse', 'HEAD']), sourceBlob,
      actualBlob: git(['hash-object', '--no-filters', 'data.json']) });
  }
  inputs = accountInputs(RAW, since);
  log('Both accounts validated', Date.now() - started, 'ms');
} catch (e) {
  stop(failMessage(e, 'prior snapshot or encryption preflight failed'));
}

// 2–3. Never let an optional builder's failed attempt reuse its earlier output.
// Fast mode can consume a validated result prepared before short-lived evidence.
const generated = {};
let picksOutcome = 'picks not attempted';
for (const [kind, input] of [['picks', 'scan.json'], ['options', 'options-orders.json']]) {
  const attempt = !fast && existsSync(join(RAW, input));
  const output = join(RAW, kind + '.json');
  try {
    if (attempt) discardOutput(RAW, kind);
    if (!attempt && !existsSync(output)) {
      log(kind, fast ? 'deferred' : 'input unavailable');
      continue;
    }
    const ran = !attempt || stage(kind + '-build.mjs', true);
    generated[kind] = ran ? optionalOutput(RAW, kind, since) : null;
    if (!generated[kind]) {
      discardOutput(RAW, kind);
      log(kind, 'failed or unverified — retaining prior data if available');
    }
    if (kind === 'picks') picksOutcome = 'picks FAILED';
  } catch (e) {
    stop(failMessage(e, 'cannot safely isolate failed optional output'));
  }
}

// 4. Build the (encrypted) data.json — FATAL on failure: abort before any commit.
const buildStarted = Date.now();
stage('build-data.mjs', false, [label]);
stage('validate.mjs');

// 5. Verify the exact bytes being sent. A successful child process does not
// establish that either account was refreshed or that optional feeds succeeded.
let bytes, perfBytes = null;
try {
  bytes = readFileSync(join(ROOT, 'data.json'));
  const env = JSON.parse(bytes);
  if (publish && env.enc !== 1) stop('unsealed build');
  const built = env.enc === 1 ? await decryptEnvelope(env, process.env.PF_PASSPHRASE) : env;
  verifyAccounts(built, inputs, buildStarted);
  // #431 publishes percentages only. Derive and validate the exact widget from
  // the authenticated snapshot. An absent or mismatched sidecar cannot replace it
  // or prevent the encrypted account refresh. Never publish arbitrary raw bytes.
  if (publish && existsSync(join(RAW, 'perf-public.json'))) {
    try {
      const expected = buildPerfPublic(built);
      const candidate = JSON.parse(readFileSync(join(RAW, 'perf-public.json'), 'utf8'));
      if (isDeepStrictEqual(candidate, expected)) perfBytes = Buffer.from(JSON.stringify(expected, null, 1) + '\n');
      else log('perf-public withheld — snapshot mismatch');
    } catch { log('perf-public withheld — validation failed'); }
  }
  if (generated.picks && ['ts', 'candidates', 'picks'].every(k => isDeepStrictEqual(generated.picks[k], built.picks?.[k])))
    picksOutcome = `picks rebuilt ${generated.picks.candidates.length}/${generated.picks.picks.length}`;
  log(`Daily Picks outcome: ${picksOutcome}`);
  // Report fixed file names only. Never replay a child warning containing
  // symbols or loss counts. Missing coverage is distinct from an empty ledger.
  for (const book of ['main', 'agentic']) {
    if (built.agentic?.lossCoverage?.[book] !== true)
      log('WARNING: incomplete trade history:', book + '-trades.json');
  }
  if (publish) {
    try { saveObservations(RAW, since, built, generated, Date.now() - started); }
    catch { log('Private checklist unavailable. Check each preflight directive separately.'); }
  }
  if (picksOutcome === 'picks not attempted') {
    picksOutcome = picksStatusNote(built.picks, etDate(new Date()));
    log(`Daily Picks status: ${picksOutcome}`);
  }
  if (built.refreshInputs?.status === 'partial') {
    const scopes = ['daily-picks', 'holdings-fundamentals', 'holdings-quotes', 'holdings-history',
      'option-idea-premiums', 'order-history', 'options'];
    const missing = scopes.filter(s => built.refreshInputs.missing.some(v => String(v).startsWith(s + ':')));
    log('REFRESH_PARTIAL:', missing.join(', ') || 'coverage incomplete');
  }
} catch (e) {
  stop(failMessage(e, 'built snapshot verification failed'));
}

// 5b. Skipped Apex review marker. Counted by build-data, carried in the commit subject so the
// GitHub watchdog (apex-review-watchdog.yml) raises it without relying on this run's own report.
const review = reviewMarker(RAW);
const grades = gradesMarker(RAW);   // Daily Picks grading coverage, counts only (pickgrade.gradingMarker)
if (grades) log(`Daily Picks grading: ${grades}`);
log('Apex marker:', review || 'unknown', '· inspect private review for actual coverage');
if (review.includes('skipped')) console.error('[run] APEX REVIEW SKIPPED — verification incomplete.');
// File names and fixed reasons only, so the run's own report can say what stopped the check.
for (const gap of reviewGaps(RAW)) log('Apex check could not use:', gap);
// The same reasons as classes with counts, for the public commit body (no file or account detail).
const cause = reviewCause(RAW);
if (cause) log('Apex marker detail:', cause);
const causeFiles = reviewCauseFiles(RAW);   // file names with one fixed word each
if (causeFiles) log('Apex marker detail:', causeFiles);

// 6. Publish from a detached worktree. Keep the caller's branch and edits intact.
if (!publish) { log('built and validated · --no-push set (not published).'); process.exit(0); }
const publishStarted = Date.now();
try {
  const result = await publishSnapshot({ root: ROOT, bytes,
    passphrase: process.env.PF_PASSPHRASE, sourceBlob, label, note: picksOutcome, review, grades, perfBytes, cause, files: causeFiles });
  log('Remote publication checked', new Date().toISOString(), Date.now() - publishStarted, 'ms');
  log('Verify served bytes separately. Read private alerts.json and agentic-triggers.json per the existing protocol.');
  log(result.published ? `PUBLISHED ${result.commit} — encrypted data.json verified on origin/main`
    : `UNCHANGED ${result.commit} — data.json already matches origin/main`);
} catch (e) {
  console.error(`[run] ${e.code === 'PUBLISH_UNVERIFIED' ? 'PUBLISH_UNVERIFIED' : 'NOT_PUBLISHED'} —`, failMessage(e, 'snapshot publication or verification failed'));
  console.error('[run] STOP. Preserve the exact error. Permission/auth/validation failures need diagnosis; do not try alternate push methods.');
  process.exit(1);
}
