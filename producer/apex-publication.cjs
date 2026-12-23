// Public feed monitoring only. Never put scan contents, HTTP responses or account data in issues.
const {readFile} = require('node:fs/promises');

const Apex = require('../ui/apex.js');
const ApexLive = require('../ui/apex-live.js');

function decode(bytes) {
  try { return JSON.parse(bytes.toString()); } catch { return null; }
}

const clock = new Intl.DateTimeFormat('en-CA', {timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
function eastern(now) {
  const p = Object.fromEntries(clock.formatToParts(now).map(x => [x.type, x.value]));
  return {day: p.year + '-' + p.month + '-' + p.day, minutes: +p.hour * 60 + +p.minute};
}
const weekOf = asOf => { try { return ApexLive.week(String(asOf).slice(0, 10)); } catch { return null; } };

// The v2.8 scan was retired with the December 7, 2026 move to v2.9. These gaps are
// history for the comparison study. They are printed, and never raise the alarm.
function inspect({main, served, paper, now = Date.now()}) {
  const live = decode(main);
  const status = Apex.researchStatus(live, now);
  const problems = [];
  if (!status.ready) problems.push('Weekly targets on main are ' + status.state + ' for the cycle due ' + status.dueDate + '. Check the original scan, export and merge.');
  if (!live || !live.rulesVersion || !live.targets || typeof live.targets !== 'object' || Array.isArray(live.targets) || !Array.isArray(live.top5))
    problems.push('The target file is incomplete or unreadable. Verify the original export, including an explicit empty result when appropriate.');
  if (!served) problems.push('The public targets file could not be verified. Check Pages and network access.');
  else if (!main || !main.equals(served)) problems.push('Pages serves different target bytes from main. Check deployment and retry after propagation.');
  const cohorts = decode(paper)?.shadow?.cohorts;
  const cohort = Array.isArray(cohorts) && cohorts.find(c => weekOf(c?.asOf) === status.dueDate);
  if (cohort?.liveIncluded !== true) problems.push('No verified legacy comparison on main for ' + status.dueDate + '. Check pending paper PRs. Ingest the genuine same-day export before the next session opens. Preserve any pre-open evidence. Never backdate a missed control.');
  else if (status.ready && weekOf(live.asOf) === status.dueDate) {
    const expected = Object.keys(live.targets).filter(s=>s!=='IREN').sort();
    const captured = Array.isArray(cohort.picks) ? cohort.picks.filter(p=>p?.gate==='live-pick').map(p=>p.sym).sort() : null;
    if (cohort.liveRulesVersion !== live.rulesVersion || JSON.stringify(expected)!==JSON.stringify(captured))
      problems.push('The frozen selections or rules differ from the published targets. Reconcile timestamps and preserve the original evidence.');
  }
  return problems;
}

async function reconcile({github, context, core}, problems) {
  const {owner,repo} = context.repo;
  const title = 'Apex weekly publication needs attention';
  const api = github.rest.issues;
  const rows = await github.paginate(api.listForRepo,{owner,repo,state:'open',per_page:100});
  const issue = rows.find(i => !i.pull_request && i.title === title && i.user?.login === 'github-actions[bot]');
  if (!problems.length) {
    if (issue) await api.update({owner,repo,issue_number:issue.number,state:'closed',state_reason:'completed'});
    core.info('The weekly v2.9 list and the held levels match Pages. Source calculations and broker execution are separate checks.');
    return;
  }
  const body = problems.map(p => '- '+p).join('\n') + '\n\nSee producer/APEX-LIVE.md for recovery. The account refresh is independent. This check never publishes research or changes orders.';
  if (!issue) await api.create({owner,repo,title,body});
  else if (issue.body !== body) await api.update({owner,repo,issue_number:issue.number,body});
  core.setFailed(problems.join(' '));
}

function inspectLive({main, served, now = Date.now()}) {
  const problems = [], m = decode(main), {day, minutes} = eastern(now);
  const valid = at => { try { return ApexLive.validate(m, at) && !Object.keys(m.checks).length; } catch { return false; } };
  // The new week's scan runs before the open on its first morning. Until 09:30
  // Eastern last week's list is still expected on main. The app blocks it already.
  const firstMorning = ApexLive.week(day) === day && minutes < 570;
  if (!valid(now) && !(firstMorning && valid(now - 86400000))) {
    problems.push('The current v2.9 weekly file is missing, stale or invalid. Verify the original publication. Keep entries blocked and continue held protection.');
  }
  if (!served) problems.push('The public v2.9 file could not be verified.');
  else if (!main || !main.equals(served)) problems.push('Pages serves different v2.9 bytes from main. Verify deployment.');
  return problems;
}

// The legacy file still carries the held stops, targets and theme map, so its shape and delivery stay checked.
function inspectHeld({main, served}) {
  const kept = decode(main), problems = [];
  if (!Array.isArray(kept?.heldLevels) || !kept.themeMap || typeof kept.themeMap !== 'object')
    problems.push('The held levels file on main is incomplete or unreadable. Restore it from its last good commit.');
  if (!main || !served || !main.equals(served)) problems.push('Pages does not serve the held levels published on main. Verify deployment.');
  return problems;
}

async function check() {
  const read = file => readFile('data/'+file).catch(()=>null);
  const deployed = async file => {
    try {
      const res = await fetch('https://mcdermottj639.github.io/portfolio-dashboard/data/'+file+'?check='+Date.now(),{signal:AbortSignal.timeout(20000)});
      if (res.ok) return Buffer.from(await res.arrayBuffer());
    } catch { /* unavailable must remain visible */ }
    return null;
  };
  const live = 'apex-live-v29.json', legacy = 'apex-targets.json';
  const [main,served,paper,weekly,published] = await Promise.all([
    read(legacy),deployed(legacy),read('apex-paper-v29.json'),read(live),deployed(live)
  ]);
  const now = Date.now();
  for (const p of inspect({main,served,paper,now})) console.log('Legacy comparison only, no alarm. ' + p);
  return [...inspectLive({main:weekly,served:published,now}), ...inspectHeld({main,served})];
}

module.exports = {inspect, inspectLive, inspectHeld, reconcile, check};
if (require.main === module) check().then(problems => {
  console.log(problems.join('\n') || 'Weekly publication checks passed.');
  process.exitCode = problems.length ? 1 : 0;
});
