// Public commit times only. No access to accounts, delivery state or the encrypted payload.
const {execFileSync} = require('node:child_process');
const AGE = 90 * 60_000; // Existing intraday threshold. Also allows the :35 closing run time to land.
const LOOKBACK = 21; // Eastern calendar days, including today. Recheck even after a newer push.
const DAY = 86_400_000;
const TITLE = '⚠️ Dashboard data is stale — producer may have stalled';
const LABEL = 'producer-watchdog';

function timestamps(run = execFileSync) {
  const git = (...args) => run('git', args, {encoding:'utf8', timeout:30_000, stdio:['ignore','pipe','pipe']}).trim();
  // A shallow copy, missing file or unreadable history cannot prove any session was missed.
  if (git('rev-parse','--is-shallow-repository') !== 'false' || !git('ls-tree','--name-only','HEAD','--','data.json'))
    throw Error('Snapshot history unavailable');
  const times = git('log','--first-parent','--format=%ct','HEAD','--','data.json').split('\n');
  if (!times.every(s=>/^\d{1,11}$/.test(s))) throw Error('Invalid snapshot history');
  return times.map(s=>Number(s)*1000);
}

async function inspect(times, now = Date.now()) {
  const {strictSession, etDate} = await import('./market.mjs');
  if (!Number.isSafeInteger(now) || !Array.isArray(times) || !times.length ||
      !times.every(t=>Number.isSafeInteger(t) && t>0 && t<=now))
    throw Error('Unverified publication clock');
  const history = [...times].sort((a,b)=>a-b);
  const latest = history.at(-1);
  const firstDay = etDate(new Date(history[0]));
  const today = etDate(new Date(now));
  const midnight = Date.parse(today+'T00:00:00Z');
  const gaps = [];
  let stalled = false, regular = false, windows = 0, emptyWindows = 0;
  for (let i=LOOKBACK-1; i>=0; i--) {
    const date = new Date(midnight-i*DAY).toISOString().slice(0,10);
    if (date<firstDay) continue; // Do not manufacture gaps before the first snapshot.
    const session = strictSession(date);
    if (session===undefined) throw Error('Unverified market calendar');
    if (!session) continue;
    const {openAt,closeAt} = session;
    if (openAt<=now && now<closeAt) regular=true;
    if (now<closeAt) continue;
    // The closing grace period never clears a stall already underway before the close.
    if (latest<closeAt-AGE) stalled=true;
    const inSession = history.filter(t=>openAt<=t && t<closeAt);
    // Observe hourly windows starting at 09:30 ET. The last is short on
    // both full and half days. Two pushes in one window cannot cover another.
    let empty = 0;
    for (let from=openAt; from<closeAt; from+=3_600_000) {
      windows++;
      if (!inSession.some(t=>from<=t && t<from+3_600_000)) empty++;
    }
    emptyWindows+=empty;
    if (!inSession.length) {
      gaps.push(date+' · no regular-session publication');
    } else {
      const edges = [openAt,...inSession,closeAt];
      if (edges.some((t,n)=>n>0 && t-edges[n-1]>AGE))
        gaps.push(date+' · regular-session gap over 90 minutes');
      else if (empty) gaps.push(date+' · missing hourly publication');
    }
    if (now>=closeAt+AGE && !history.some(t=>closeAt<=t && t<=closeAt+AGE)) {
      if (inSession.length) gaps.push(date+' · no publication within 90 minutes after close');
      if (latest<closeAt) stalled=true;
    }
  }
  const recent = now-latest<=AGE;
  if (regular && !recent) stalled=true;
  return {gaps, windows, emptyWindows, stalled, recent, regular, ageMinutes:Math.floor((now-latest)/60_000)};
}

// Historical gaps go only in this job's coverage summary. Opening a GitHub
// issue still requires a live market AND a snapshot older than 90 minutes.
async function run({github, context, core}, read = timestamps, now) {
  let report;
  try { report = await inspect(read(), now); }
  catch {
    core.setFailed('Snapshot coverage unknown. Check the calendar, main checkout and commit history. Existing incidents unchanged.');
    return;
  }
  const {gaps,windows,emptyWindows,stalled,recent,regular,ageMinutes} = report;
  const missed = new Set(gaps.map(g=>g.slice(0,10))).size;
  const summary = [
    'Snapshot commit age '+ageMinutes+' minutes. Completed sessions with publication gaps in the last '+LOOKBACK+' days: '+missed+'.',
    'Empty regular-session windows: '+emptyWindows+' of '+windows+'. Hours start at 09:30 ET and stop at the session close.',
    'Commit times alone cannot verify scheduled runs, account freshness, deployment or delivery.'
  ].join(' ');
  core.info(summary);
  if (core.summary) await core.summary.addRaw(summary).write();
  if (!regular && !recent) return;
  const api = github.rest.issues;
  try {
    const issues = await github.paginate(api.listForRepo, {
      ...context.repo, labels:LABEL, state:'open', per_page:100
    });
    const open = issues.find(i=>i.state==='open' && !i.pull_request &&
      i.user?.login==='github-actions[bot]' && i.title===TITLE);
    if (regular && stalled) {
      if (!open) await api.create({...context.repo,title:TITLE,labels:[LABEL],
        body:'Over 90 minutes since the last data.json commit during market hours. Check the private refresh history. This issue closes after a fresh publication.'});
      core.setFailed('Dashboard publication overdue. See the producer-watchdog issue.');
    } else if (open && recent) {
      await api.update({...context.repo,issue_number:open.number,state:'closed',state_reason:'completed'});
    }
  } catch {
    core.setFailed('Cannot verify the producer-watchdog issue state. Check GitHub access.');
  }
}

module.exports = {inspect, run, timestamps};
