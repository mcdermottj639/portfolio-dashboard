// Private diagnostics only. A directive is a request, never proof of execution.
// This module does not issue approvals, write review rows or authorize a publish.
import { lstatSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { scanIsValid, scanReportedCount, selectFinalists } from './picks.mjs';
import { accountInputs, verifyAccounts } from './refresh-accounts.mjs';
import { readBrokerEvidence, pickOrdersFile, pickOf } from './broker-pages.mjs';
import { coveredTradeHistory } from './realizedpnl.mjs';

const PLAN = 'refresh-plan-private.json';
// One order history per pick. The checklist names them as a group, so no ticker is written there.
const PICK_ORDERS = 'main-all-orders-*.json';
const accounts = ['portfolio.json', 'positions.json', 'agentic-portfolio.json', 'agentic-positions.json'];
const orders = ['main-open-orders.json', 'main-orders-incremental.json', 'main-trades.json', 'agentic-trades.json'];
const files = {
  'trade-history': ['main-trades.json', 'agentic-trades.json'],
  core: [...accounts, ...orders, 'quotes.json', 'index-quotes.json', 'options-orders.json',
    'options-positions.json', 'option-pos-quotes.json', 'option-quotes.json', 'options.json'],
  'daily-picks': ['scan.json', 'picks-fund*.json', 'picks.json', 'quotes-picks.json'],
  'full-research': ['hist-day-*.json', 'hist-month-*.json', 'quotes-bench-*.json', 'holdings-fund*.json',
    'realized-main.json', 'realized-main-opt.json', 'realized-agentic.json'],
  'spy-history': ['hist-day-spy-1.json'],
  'analyze-earnings': ['analyze-earnings-1.json', 'analyze-earnings-2.json'],
  'apex-recovery': [] // Authorized capability check after publication, not observable at build time.
};
function expected(id, line, symbols, regularSession) {
  const active = symbols?.length;
  if (id === 'held-history') return [...line.matchAll(/producer\/raw\/(hist-day-held-\d+\.json)/g)].map(m => m[1]);
  if (id === 'apex') return active ? ['quotes.json', ...(regularSession ? [PICK_ORDERS] : []),
    'apex-tradability.json', 'apex-earnings.json', 'apex-review-private.json'] : [];
  if (!Object.hasOwn(files, id)) throw new Error('unknown task');
  return files[id];
}

export function savePlan(raw, mode, lines, symbols, regularSession) {
  if (!['FETCH_ALL', 'FETCH_LIGHT'].includes(mode)) return;
  const tasks = lines.map(({ id, line }) => ({ id, line, expected: expected(id, line, symbols, regularSession) }));
  if (mode === 'FETCH_ALL') tasks.push({ id: 'full-research', expected: files['full-research'] });
  writeFileSync(join(raw, PLAN), JSON.stringify({ schema: 1, mode, symbols, regularSession, tasks }), { flag: 'wx', mode: 0o600 });
}

function read(raw, name, since) {
  const path = join(raw, name), stat = lstatSync(path);
  if (!stat.isFile() || stat.mtimeMs < since || Math.floor(stat.mtimeMs) > Date.now()) throw new Error('outside collection');
  if (orders.includes(name) || pickOf(name)) {
    const { json, at } = readBrokerEvidence(raw, name);
    if (!Number.isFinite(at) || at < since || Math.floor(at) > Date.now()) throw new Error('page coverage incomplete');
    return { body: json, at };
  }
  return { body: JSON.parse(readFileSync(path, 'utf8')), at: stat.mtimeMs };
}

function unwrap(x) {
  for (let n = 0; n < 8; n++) {
    if (!x || typeof x !== 'object' || x.isError || x.error || x.success === false || x.stale ||
      [x, x.pagination, x.page_info].some(v => v?.next || v?.next_cursor || v?.next_page_token || v?.has_more || v?.truncated))
      throw new Error('incomplete response');
    const content = Array.isArray(x) && x[0]?.type === 'text' ? x : x.content;
    if (x.structuredContent) x = x.structuredContent;
    else if (content) x = JSON.parse(content[0].text);
    else if (x.payload) x = x.payload;
    else if (x.data && !Array.isArray(x.data)) x = x.data;
    else return x;
  }
  throw new Error('unexpected response');
}
const symbol = s => typeof s === 'string' && /^[A-Z0-9.-]+$/.test(s);
const positive = x => ['string','number'].includes(typeof x) && Number.isFinite(+x) && +x > 0;
const optionPositions = data => Array.isArray(data?.positions) && data.positions.every(p =>
  typeof p?.option_id === 'string' && p.option_id && ['string', 'number'].includes(typeof p.quantity) &&
  String(p.quantity).trim() && Number.isFinite(+p.quantity));
const orderList = x => Array.isArray(x?.orders) && x.orders.every(o => o && typeof o.id === 'string' && o.id);

// A zero exit with an old, malformed or unrelated output is not a rebuild.
// Only the generated output is disposable. Never edit or delete a broker reply.
export function discardOutput(raw, kind) {
  if (!['picks','options'].includes(kind)) throw new Error('unknown generated file');
  try { unlinkSync(join(raw, kind + '.json')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
export function optionalOutput(raw, kind, since) {
  try {
    const input = read(raw, kind === 'picks' ? 'scan.json' : 'options-orders.json', since);
    const { body: out, at } = read(raw, kind + '.json', input.at);
    if (out?.error || out?.isError || out?.success === false) return null;
    const source = unwrap(input.body);
    if (kind === 'options') {
      const time = Date.parse(out.asOf);
      const positions = read(raw, 'options-positions.json', since);
      const book = unwrap(positions.body);
      if (!orderList(source) || !optionPositions(book) ||
        !(time >= Math.floor(Math.max(input.at, positions.at)) && time <= Date.now()) ||
        ![out.pending, out.positions, out.ideas?.ideas, out.incomeHistory?.orders].every(a =>
          Array.isArray(a) && a.every(v => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length))) return null;
      const held = book.positions.filter(p => +p.quantity !== 0).map(p => p.option_id);
      return isDeepStrictEqual(held.sort(), out.positions.map(p => p.optionId).sort()) ? out : null;
    }
    if (!scanIsValid(input.body) || out.ts !== new Date(at).toISOString().slice(0, 10) ||
      !Array.isArray(out.candidates) || !Array.isArray(out.picks)) return null;
    const finalists = selectFinalists(input.body);
    if ((scanReportedCount(input.body) > 0) !== (out.candidates.length > 0) ||
      new Set(out.candidates.map(c => c.ticker)).size !== out.candidates.length ||
      !out.candidates.every(c => symbol(c.ticker) && finalists.includes(c.ticker) && positive(c.price)) ||
      !out.picks.every(p => symbol(p.ticker) && finalists.includes(p.ticker) && positive(p.basePrice))) return null;
    return out;
  } catch { return null; }
}

function inspect(name, body, built, symbols, generated) {
  if (accounts.includes(name)) return true; // already validated against both decrypted books in run.mjs
  if (name === 'picks.json') return !!generated.picks && isDeepStrictEqual(body, generated.picks) &&
    ['ts', 'candidates', 'picks'].every(k => isDeepStrictEqual(body[k], built.picks?.[k]));
  if (name === 'options.json') return !!generated.options && isDeepStrictEqual(body, generated.options) && isDeepStrictEqual(body, built.options);
  if (name === 'apex-review-private.json') return body?.mode === 'code' && body.generatedAt === built.generatedAt &&
    !body.coverageIncomplete && !body.researchUnavailable && !body.outsideSession &&
    body.skipped === 0 && body.missingFiles?.length === 0 && symbols.every(s =>
      body.rows?.some(r => r.symbol === s && typeof r.status === 'string' && r.status !== 'evidence'));
  const data = unwrap(body), rows = Array.isArray(data) ? data : data.results;
  if (name.endsWith('-trades.json')) return !!coveredTradeHistory(body, name.startsWith('main') ? '0741' : '3900', built.generatedAt);
  if (pickOf(name)) return !!body.payload && Object.keys(body.request || {}).length === 2 &&
    body.request.symbol === pickOf(name) && /^\d+0741$/.test(body.request.account_number) &&
    (!process.env.PF_ACCOUNT || body.request.account_number === process.env.PF_ACCOUNT) && orderList(data) &&
    data.orders.every(o => o.symbol === pickOf(name));
  if (name === 'main-orders-incremental.json') return body.mode === 'incremental' && /^\d{4}-\d\d-\d\d$/.test(body.createdAtGte) && orderList(data);
  if (name.endsWith('-orders.json')) return orderList(data);
  if (name === 'options-positions.json') return optionPositions(data);
  if (name === 'option-pos-quotes.json') {
    const quotes = rows || data.quotes;
    return Array.isArray(quotes) && quotes.length > 0 && quotes.every(row => {
      const q = row.quote || row;
      return (q.instrument_id || q.id || q.option_id || row.instrument_id) && positive(q.mark_price || q.adjusted_mark_price);
    });
  }
  if (name === 'index-quotes.json') return data.quotes?.some(q => q.symbol === 'VIX' && positive(q.value || q.last_trade_price));
  if (name === 'scan.json') return scanIsValid(body) && (!scanReportedCount(body) || selectFinalists(body).length > 0);
  if (name.startsWith('realized-')) return Array.isArray(data.data_points) && data.data_points.every(p => p && 'realized_gain' in p);
  if (!Array.isArray(rows)) return false;
  if (name === 'apex-earnings.json') return body.request?.days === 14 && Array.isArray(body.request.symbols) &&
    symbols.every(s => body.request.symbols.includes(s)) && rows.every(r => symbol(r.symbol));
  if (name.startsWith('analyze-earnings-')) return Array.isArray(body.request?.symbols) && body.request.symbols.length > 0 &&
    /^\d{4}-\d\d-\d\d$/.test(body.request.start_date ?? '') && rows.every(r => symbol(r.symbol));
  if (name === 'apex-tradability.json') return symbols.every(s =>
    rows.filter(r => r.symbol === s && typeof r.tradeable === 'boolean' && typeof r.state === 'string').length === 1);
  if (!rows.length) return false;
  if (name.startsWith('hist-')) return rows.every(r => symbol(r.symbol) && r.bars?.some(b => positive(b.close_price) && b.begins_at));
  if (name.includes('fund')) return rows.every(r => symbol(r.symbol) && (r.sector || r.market_cap || r.high_52_weeks || r.pe_ratio));
  if (name === 'option-quotes.json') return rows.every(q => q.optionId && positive(q.mark));
  if (name.startsWith('quotes')) {
    const quotes = rows.map(r => r.quote || r);
    const wanted = name === 'quotes.json' ? [...(symbols || []), ...built.main.positions.map(p => p.symbol),
      ...built.agentic.positions.map(p => p.symbol)] : name === 'quotes-picks.json' ?
      [...(generated.picks?.candidates || []), ...(generated.picks?.picks || [])].map(p => p.ticker) : [];
    return quotes.every(q => symbol(q.symbol) && positive(q.last_trade_price || q.previous_close)) &&
      wanted.every(s => quotes.some(q => q.symbol === s));
  }
  return false;
}

// Evidence means a recognized response, not proof that every page was fetched,
// a rule passed, the website rendered, or any notification was delivered.
export function saveObservations(raw, since, built, generated, elapsedMs) {
  const { body: plan } = read(raw, PLAN, since);
  const marker = read(raw, 'refresh-start-private.json', since).body;
  if (plan.schema !== 1 || plan.mode !== marker.mode || !Array.isArray(plan.tasks)) throw new Error('plan unavailable');
  verifyAccounts(built, accountInputs(raw, since), since);
  const names = readdirSync(raw);
  const tasks = plan.tasks.map(({ id, line }) => {
    // Reconstruct safe paths from the known directive types. No supplied result
    // fields, file paths or timestamps are accepted as evidence.
    const wanted = expected(id, line, plan.symbols, plan.regularSession);
    const evidence = wanted.map(pattern => {
      if (['picks-fund*.json','quotes-picks.json'].includes(pattern) && generated.picks?.candidates.length === 0)
        return { file: pattern, status: 'not-required' };
      if (pattern === 'option-pos-quotes.json' && generated.options?.positions.length === 0 && generated.options.pending.length === 0)
        return { file: pattern, status: 'not-required' };
      const [start, end] = pattern.split('*');
      const matches = pattern === PICK_ORDERS ? (plan.symbols ?? []).map(pickOrdersFile)
        : end ? names.filter(f => f.startsWith(start) && f.endsWith(end)) : [pattern];
      let status = 'missing';
      try {
        if (matches.length) status = matches.every(name => inspect(name, read(raw, name, since).body, built, plan.symbols, generated))
          ? 'observed' : 'unverified';
      } catch (e) { if (e.code !== 'ENOENT') status = 'unverified'; }
      return { file: pattern, status };
    });
    if (id === 'apex' && !wanted.length) return { id, evidence, status: plan.symbols ? 'not-required' : 'unverified' };
    return { id, evidence, ...(!wanted.length ? { status: 'not-observed' } : {}) };
  });
  writeFileSync(join(raw, 'refresh-observed-private.json'), JSON.stringify({
    schema: 1, mode: marker.mode, phase: 'post-build', elapsedMs, tasks
  }), { flag: 'wx', mode: 0o600 });
}
