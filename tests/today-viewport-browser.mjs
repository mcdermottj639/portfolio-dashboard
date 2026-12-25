// Temporary: the date check alone, over and over, with the old frozen clock and with only the date held still. Never merged.
import fs from 'node:fs';
import {checkTrueDates as frozen} from './true-date-old.mjs';
import {checkTrueDates as dateOnly} from './true-date-new.mjs';
const engine = process.env.PF_BROWSER || 'chromium';
if (engine !== 'webkit' && !process.env.PF_ROUNDS) process.exit(0);
const runtime = await import(process.env.PF_PLAYWRIGHT || 'playwright');
const sample = JSON.parse(fs.readFileSync('tmp/experience-preview/sample.json', 'utf8'));
sample.generatedAt = new Date(Date.now() - 25 * 3600000).toISOString(); sample.generatedAtLabel = 'Sample, 4:41';
const stub = fs.readFileSync('producer/privacy-audit.mjs', 'utf8').match(/const CHART_STUB = `([\s\S]*?)`;/)[1];
const base = 'http://127.0.0.1:8767/', tally = {}, log = console.log;
for (let round = 1; round <= (+process.env.PF_ROUNDS || 30); round++) for (const [name, check] of [['frozen clock', frozen], ['date only', dateOnly]]) {
  const browser = await runtime[engine].launch(engine === 'chromium' ? {args: ['--no-sandbox', '--disable-dev-shm-usage']} : {});
  const t0 = Date.now(), t = tally[name] ||= {pass: 0, fail: 0, why: []};
  console.log = (...a) => { if (!/checks passed/.test(a.join(' '))) log(...a); };
  try { await check(browser, {base, sample, stub}); t.pass++; } catch (e) { t.fail++; t.why.push(round + ': ' + e.message.split('\n')[0]); }
  console.log = log; await browser.close();
  log('ROUND', round, name, t.pass + ' passed', t.fail + ' failed', Date.now() - t0, 'ms');
}
log('TALLY ' + JSON.stringify(tally));
