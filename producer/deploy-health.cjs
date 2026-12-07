// Public deployment metadata only; never read or publish decrypted snapshot contents.
const GRACE_MINUTES = 15;
const TITLE = '⚠️ Dashboard deploy is stale — Pages is serving an old data.json';
const isBlob = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value);
const minutes = value => (typeof value === 'number' || (typeof value === 'string' && value.trim())) ? Number(value) : NaN;
const validAge = value => Number.isFinite(value) && value >= 0;
function timestamp(value) {
  if (typeof value !== 'string') return NaN;
  const parsed = Date.parse(value);
  if (!validAge(parsed)) return NaN;
  const canonical = new Date(parsed).toISOString();
  return value === canonical || value === canonical.replace('.000Z', 'Z') ? parsed : NaN;
}

function inspect({committed, live, commitAge, build, now = Date.now()}) {
  const age = minutes(commitAge);
  const hasAge = validAge(age);
  const verifiedBytes = isBlob(committed) && isBlob(live);
  const matches = verifiedBytes && live === committed;
  const buildAge = validAge(now) ? (now - timestamp(build?.updated_at)) / 60000 : NaN;
  const staleBuild = build?.status === 'building' && Number.isFinite(buildAge) && buildAge > GRACE_MINUTES;
  const reasons = [];
  if (build?.status === 'errored') reasons.push('The latest Pages build errored.');
  if (staleBuild) reasons.push('The latest Pages build has been building beyond the grace period.');
  if (verifiedBytes && !matches && hasAge && age > GRACE_MINUTES)
    reasons.push('Live data.json differs from the checked-out main snapshot beyond the grace period.');
  // Either independent failure signal can still alert when the other read is unavailable.
  if (reasons.length) return {state: 'unhealthy', reason: reasons.join(' ')};
  if (matches && hasAge && validAge(buildAge) && build?.status === 'built')
    return {state: 'healthy', reason: 'Live data.json matches the checked-out main snapshot and the latest Pages build completed.'};
  // Absence of a failure is not recovery. Keep existing alerts open during uncertainty.
  if (!verifiedBytes) reasons.push('Live snapshot bytes could not be verified.');
  else if (!matches) reasons.push(hasAge ? 'Snapshot mismatch is within the deployment grace period.' : 'Snapshot mismatch age could not be verified.');
  if (!hasAge || !validAge(buildAge)) reasons.push('Deployment timing could not be verified.');
  if (build?.status !== 'built') reasons.push('A completed Pages build could not be verified.');
  return {state: 'unknown', reason: reasons.join(' ')};
}

async function run({github, context, core}, input) {
  const {owner, repo} = context.repo;
  let build = null;
  try { build = (await github.rest.repos.getLatestPagesBuild({owner, repo})).data; }
  catch { /* unavailable build metadata cannot prove recovery */ }
  const result = inspect({...input, build});
  if (result.state === 'unknown') {
    core.warning('Deploy verification unknown — ' + result.reason + ' Existing alerts are unchanged.');
    return result;
  }
  const issues = github.rest.issues;
  const open = await issues.listForRepo({owner, repo, state: 'open', labels: 'pages-watchdog', per_page: 50});
  const existing = open.data.find(issue => issue.title === TITLE);
  if (result.state === 'healthy') {
    if (existing) {
      await issues.createComment({owner, repo, issue_number: existing.number,
        body: 'Recovered ✅ — live data.json matches the checked-out main snapshot (Pages build status `built`). Closing.'});
      await issues.update({owner, repo, issue_number: existing.number, state: 'closed'});
    }
    core.info('Deploy healthy — ' + result.reason);
    return result;
  }

  // Preserve the existing self-heal path for a proven build failure or overdue mismatch.
  let retried = 'skipped';
  try { await github.rest.repos.requestPagesBuild({owner, repo}); retried = 'requested ✅'; }
  catch { retried = 'FAILED (Pages build request unavailable or rejected)'; }
  const status = ['built', 'building', 'errored', 'queued'].includes(build?.status) ? build.status : 'unknown';
  const committed = isBlob(input.committed) ? input.committed : 'unavailable';
  const live = isBlob(input.live) ? input.live : 'unavailable';
  const age = validAge(minutes(input.commitAge)) ? minutes(input.commitAge) + 'm' : 'unavailable';
  const body = 'Dashboard deployment needs attention.\n\n' + result.reason + '\n\n' +
    `- latest Pages build status: **${status}**\n` +
    `- committed blob: \`${committed}\` · live blob: \`${live}\`\n` +
    `- newest data.json commit age: **${age}** (grace ${GRACE_MINUTES}m)\n\n` +
    `Auto-retrigger of \`POST /pages/builds\`: **${retried}**.\n\n` +
    'If this keeps recurring, check the repo\'s "pages build and deployment" runs.\n\n' +
    '_This issue auto-closes only after live snapshot bytes match and a completed Pages build is verified._';
  if (existing) {
    await issues.createComment({owner, repo, issue_number: existing.number, body});
    core.warning(`Deploy still unhealthy — commented on #${existing.number}; rebuild ${retried}.`);
  } else {
    const created = await issues.create({owner, repo, title: TITLE, body, labels: ['pages-watchdog']});
    core.warning(`Deploy unhealthy — opened #${created.data.number}; rebuild ${retried}.`);
  }
  return result;
}

module.exports = {inspect, run};
