// Public feed monitoring only. Never put scan contents, HTTP responses or account data in issues.
const {readFile} = require('node:fs/promises');

const Apex = require('../ui/apex.js');
const ApexLive = require('../ui/apex-live.js');

function decode(bytes) {
  try { return JSON.parse(bytes.toString()); } catch { return null; }
}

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
  const cohort = Array.isArray(cohorts) && cohorts.find(c => c?.asOf?.slice(0,10) === status.dueDate);
  if (cohort?.liveIncluded !== true) problems.push('No verified legacy comparison on main for ' + status.dueDate + '. Check pending paper PRs. Ingest the genuine same-day export before the next session opens. Preserve any pre-open evidence. Never backdate a missed control.');
  else if (status.ready && live.asOf.slice(0,10) === status.dueDate) {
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
    core.info('The weekly v2.9 selection and legacy comparison match Pages. Source calculations and broker execution are separate checks.');
    return;
  }
  const body = problems.map(p => '- '+p).join('\n') + '\n\nSee producer/APEX-LIVE.md for recovery. The account refresh is independent. This check never publishes research or changes orders.';
  if (!issue) await api.create({owner,repo,title,body});
  else if (issue.body !== body) await api.update({owner,repo,issue_number:issue.number,body});
  core.setFailed(problems.join(' '));
}

function inspectLive({main, served, now = Date.now()}) {
  const problems = [];
  try {
    const m = decode(main);
    ApexLive.validate(m, now);
    if (Object.keys(m.checks).length) throw new Error();
  } catch {
    problems.push('The current v2.9 Monday file is missing, stale or invalid. Verify the original publication. Keep entries blocked and continue held protection.');
  }
  if (!served) problems.push('The public v2.9 file could not be verified.');
  else if (!main || !main.equals(served)) problems.push('Pages serves different v2.9 bytes from main. Verify deployment.');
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
  return [...inspectLive({main:weekly,served:published,now}),
    ...inspect({main,served,paper,now}).map(p => 'Legacy comparison and held plans only. ' + p)];
}

module.exports = {inspect, inspectLive, reconcile, check};
if (require.main === module) check().then(problems => {
  console.log(problems.join('\n') || 'Weekly publication checks passed.');
  process.exitCode = problems.length ? 1 : 0;
});
