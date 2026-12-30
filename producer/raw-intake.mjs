// Puts saved broker replies into producer/raw/ without retyping them.
//
// Every Robinhood read accepts `_save_result_to_file: true`. The whole reply then goes to
// /tmp/claude-tool-results/<session>/<id>.txt and the session receives only that path. Typing
// replies back out with Write is what made the first refresh of the day take 30 to 40 minutes.
//
//   node producer/raw-intake.mjs <<'EOF'
//   quotes.json /tmp/claude-tool-results/<session>/<id>.txt
//   main-all-orders-<TICKER>.json /tmp/claude-tool-results/<session>/<id>.txt {"account_number":"PF_ACCOUNT","symbol":"<TICKER>"}
//   EOF
//
// One line per reply: raw file, saved path, then the exact request sent for the files that record
// one (order streams, the earnings calendar, option orders and every page after the first).
//
// The reply's bytes stay verbatim, and the raw file keeps the time the reply was saved. The builder
// reads that time as the age of the evidence, so a copy must never look newer than its reply.
// Refused, with nothing written: cut-off or errored replies, a reply from another tool, one that names
// the other account, one used before, older than this run or saved by another session, and missing or
// foreign tickers in planned history. NOT detectable here: two replies of the SAME tool swapped when
// neither says whose it is (the two portfolios, the two position lists, realized stock and option
// figures, empty stock and option orders). The builder's own guard stops swapped positions.
// Output names files, public tickers and fixed reasons only, never an account, value, cursor or
// reply text. Only the folder above is accepted, by exact path. Never the session's own state folder.
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isatty } from 'node:tty';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as same } from 'node:util';
import { scanIsValid } from './picks.mjs';

export const SAVED_ROOT = '/tmp/claude-tool-results';
export const HIST_PLAN = 'hist-plan-private.json';
const MARKER = 'refresh-start-private.json', LEDGER = 'intake-private.json', NEXT = 'next-page-private.json';
const DATE = /^\d{4}-\d\d-\d\d$/;
const FINAL = new Set(['filled', 'cancelled', 'canceled', 'rejected', 'failed', 'expired', 'voided',
  'locate_failed', 'partially_filled_rest_cancelled']);

class Refusal extends Error {}
const need = (ok, reason) => { if (!ok) throw new Refusal(reason); };
const object = x => !!x && typeof x === 'object' && !Array.isArray(x);
const text = x => typeof x === 'string' && x.length > 0;
const only = (x, keys) => Object.keys(x).every(k => keys.includes(k));
const quote = r => r.quote ?? r;
const has = (x, ...keys) => keys.some(k => Object.hasOwn(x, k));
// Every file belongs to one book. Market files name no account at all.
const tailOf = name => /(?:^|-)agentic[-.]/.test(name) ? '3900' : '0741';
const stockOrder = r => text(r.id) && text(r.symbol);

// The list name, or a field in `row`, tells one tool's reply from another's. A run sees about
// twenty look-alike paths and not their content, so a slip in matching them must be caught here.
// `request` says how the exact request is recorded: 'all', 'filled', 'earnings', 'calendar' or 'options'.
// Only `paged` streams may have another page, whose request repeats those filters. Everything else
// must arrive whole, except the optional popularity list, a display rank that is useful from its
// `first` page alone.
const KINDS = [
  { file: /^(?:agentic-)?portfolio\.json$/, body: b => Number.isFinite(Number(b.cash)) && b.cash !== '' && b.cash != null },
  { file: /^(?:agentic-)?positions\.json$/, rows: ['positions'], row: r => text(r.symbol) && r.quantity != null && !has(r, 'option_id'), paged: {} },
  { file: /^(?:main|agentic)-trades\.json$/, rows: ['trades'], paged: { span: '3month' }, body: b => b.span === '3month' && text(b.account_number) },
  { file: /^main-open-orders\.json$/, rows: ['orders'], row: r => stockOrder(r) && !FINAL.has(r.state), paged: { state_group: 'open' } },
  { file: /^main-orders-incremental\.json$/, rows: ['orders'], row: r => stockOrder(r) && r.state === 'filled', paged: { states: ['filled'] }, request: 'filled' },
  { file: /^main-all-orders\.json$/, rows: ['orders'], row: stockOrder, paged: {}, request: 'all' },
  // One pick's own order history. kindOf adds the ticker to the row test and to the page filters.
  { file: /^main-all-orders-[A-Z][A-Z0-9.-]{0,9}\.json$/, rows: ['orders'], row: stockOrder, paged: {}, request: 'pick' },
  { file: /^quotes(?:-(?:bench|picks|picks-screen)(?:-\d{1,3})?)?\.json$/, rows: ['results'], some: true, unique: true, row: r => text(quote(r).symbol) && has(quote(r), 'last_trade_price') },
  { file: /^index-quotes\.json$/, rows: ['quotes'], some: true, row: r => text(r.symbol) },
  { file: /^hist-(?:day|month)-[a-z-]{1,20}-\d{1,3}\.json$|^hist-month-\d{1,3}\.json$/, rows: ['results'], some: true, unique: true, bars: true, row: r => text(r.symbol) },
  { file: /^(?:holdings-fund|picks-fund|picks-screen-fund)-\d{1,3}\.json$/, rows: ['results'], some: true, unique: true, row: r => text(r.symbol) && has(r, 'market_cap', 'pe_ratio', 'high_52_weeks') },
  { file: /^picks-screen-rsi-\d{1,3}\.json$/, rows: ['results'], some: true, unique: true, row: r => text(r.symbol) && Array.isArray(r.indicators) },
  { file: /^apex-tradability\.json$/, rows: ['results'], some: true, unique: true, row: r => text(r.symbol) && typeof r.tradeable === 'boolean' },
  { file: /^apex-earnings\.json$/, rows: ['results'], row: r => text(r.symbol) && object(r.report), request: 'earnings' },
  { file: /^analyze-earnings-[12]\.json$/, rows: ['results'], row: r => text(r.symbol) && object(r.report), request: 'calendar' },
  { file: /^realized-(?:main|main-opt|agentic)\.json$/, rows: ['data_points'] },
  { file: /^popular\.json$/, rows: ['items', 'results'], some: true, first: true, row: r => !has(r, 'quote', 'last_trade_price', 'bars', 'report', 'market_cap', 'tradeable', 'indicators') },
  { file: /^options-orders\.json$/, rows: ['orders'], row: r => text(r.id) && Array.isArray(r.legs), request: 'options' },
  { file: /^options-positions\.json$/, rows: ['positions'], row: r => text(r.option_id) },
  { file: /^option-pos-quotes\.json$/, rows: ['results', 'quotes'], some: true, row: r => has(quote(r), 'mark_price', 'adjusted_mark_price') },
  { file: /^scan\.json$/, scan: true },
];
// The ticker of a per-pick order history file (same rule as broker-pages.mjs; this script stands alone).
const pickOf = name => /^main-all-orders-([A-Z][A-Z0-9.-]{0,9})\.json$/.exec(name)?.[1] ?? null;
const PAGE = /^(.+)-page-(\d{3})\.json$/;
const pageName = (base, n) => base + '-page-' + String(n).padStart(3, '0') + '.json';

export function kindOf(name) {
  const page = PAGE.exec(name), first = page ? page[1] + '.json' : name;
  const kind = KINDS.find(k => k.file.test(first));
  need(kind && (!page || (kind.paged && +page[2] >= 2)), 'unknown raw file name');
  const pick = kind.request === 'pick' ? pickOf(first) : null;
  return { ...kind, ...(pick ? { paged: { symbol: pick }, row: r => stockOrder(r) && r.symbol === pick } : {}),
    name: first, base: first.slice(0, -5), page: page ? +page[2] : 1 };
}

// Every envelope level down to the body. An error or partial marker at any level is a refusal.
function levels(reply) {
  const chain = [];
  for (let x = reply, n = 0; n < 8; n++) {
    if (Array.isArray(x) && x[0]?.type === 'text') x = { content: x };
    need(x && typeof x === 'object', 'unexpected reply shape');
    need(!x.isError && !x.error && !x.errors?.length && x.success !== false && !x.stale && !x.truncated && !x.partial,
      'the reply is an error or marked incomplete');
    chain.push(x);
    if (Array.isArray(x)) return chain;
    if (x.content != null) need(Array.isArray(x.content) && x.content.length === 1 && text(x.content[0]?.text), 'unexpected reply shape');
    const inner = x.structuredContent ?? (x.content ? JSON.parse(x.content[0].text) : x.data);
    if (inner == null || typeof inner !== 'object') return chain;
    x = inner;
  }
  throw new Refusal('unexpected reply shape');
}

function cursorOf(chain) {
  const next = new Set();
  let more = false;
  for (const x of chain) for (const p of [x, x.pagination, x.page_info]) if (object(p)) {
    for (const k of ['next', 'next_cursor', 'next_page_token']) if (p[k] != null && p[k] !== '') {
      need(text(p[k]), 'unclear page marker');
      next.add(p[k]);
    }
    more ||= p.has_more === true;
  }
  need(next.size <= 1 && (!more || next.size === 1), 'unclear page marker');
  return [...next][0] ?? null;
}

const symbolKey = s => String(s).trim().toUpperCase().replace(/[./]/g, '-');
// Broker text is printed only when it has the shape of a ticker.
const printable = s => /^[A-Z][A-Z0-9]{0,9}(?:-[A-Z0-9]{1,4})?$/.test(s) ? s : 'an unreadable name';

// True when the reply names, at any depth, an account other than the book this file belongs to.
// Endings are compared because some replies mask the number.
const foreign = (x, tail) => !!x && typeof x === 'object' && Object.entries(x).some(([k, v]) =>
  /^account_?number$/i.test(k) && v != null && v !== '' ? !String(v).endsWith(tail) : foreign(v, tail));

// Rows, tickers and coverage for one reply. Returns public tickers the broker could not answer.
function inspect(kind, name, reply, plan) {
  if (kind.scan) { need(scanIsValid(reply), 'not a readable scan result'); return { cursor: null, rows: null, gaps: [] }; }
  const chain = levels(reply), body = chain.at(-1), cursor = cursorOf(chain);
  need(!chain.some(x => foreign(x, tailOf(name))), 'the reply names another account');
  need(kind.paged || kind.first || !cursor, kind.request === 'options' ? 'more pages exist: keep the prior option records and report the gap' : 'the reply has another page');
  if (kind.body) need(kind.body(body), 'the reply does not match this file');
  if (!kind.rows) return { cursor, rows: null, gaps: [] };
  const rows = Array.isArray(body) ? body : kind.rows.map(k => body[k]).find(Array.isArray);
  need(rows && (!kind.some || rows.length) && rows.every(object) && (!kind.row || rows.every(kind.row)), 'the reply does not match this file');
  let gaps = [];
  if (kind.unique) {
    const names = rows.map(r => symbolKey(quote(r).symbol));
    need(new Set(names).size === names.length, 'a ticker appears twice');
    const unknown = (Array.isArray(body.not_found) ? body.not_found : []).filter(text).map(symbolKey);
    const asked = plan?.files?.[name]?.symbols;
    if (Array.isArray(asked)) {
      const wanted = new Set(asked.map(symbolKey));
      need([...names, ...unknown].every(s => wanted.has(s)), 'the reply belongs to another request');
      need([...wanted].every(s => names.includes(s) || unknown.includes(s)), 'requested tickers are missing');
    }
    gaps = unknown;
  }
  if (kind.bars) {
    const interval = name.startsWith('hist-month') ? 'month' : 'day';
    need(rows.every(r => r.interval === interval && Array.isArray(r.bars) &&
      r.bars.every(b => text(b?.begins_at) && b.close_price != null)), 'the reply does not match this file');
    gaps = [...gaps, ...rows.filter(r => !r.bars.length).map(r => symbolKey(r.symbol))];
  }
  return { cursor, rows, gaps: [...new Set(gaps.map(printable))] };
}

// The request with its account resolved and checked against the book this file belongs to.
function forAccount(kind, request, account) {
  const tail = tailOf(kind.name), copy = { ...request };
  if (copy.account_number === 'PF_ACCOUNT') {
    need(tail === '0741', 'PF_ACCOUNT is the main account. The request for this file names the Agentic one');
    need(/^\d+0741$/.test(account ?? ''), 'PF_ACCOUNT is not set here. Write the account number in the request');
    copy.account_number = account;
  }
  need(/^\d+$/.test(copy.account_number ?? '') && copy.account_number.endsWith(tail), 'the request names another account');
  return copy;
}

// The stored form for files that keep their request. The reply's own bytes are embedded unchanged.
function stored(kind, reply, request, account, issued) {
  if (!kind.request && kind.page === 1) {
    // Not recorded for this file. A stated account must still be the right one.
    if (request?.account_number != null) forAccount(kind, request, account);
    return reply;
  }
  need(object(request), 'add the exact request sent for this file');
  if (kind.request !== 'earnings' && kind.request !== 'calendar') request = forAccount(kind, request, account);
  if (kind.page > 1) {
    // The builder checks this chain too, but there a wrong line costs the whole run.
    const { account_number, cursor, created_at_gte, ...filters } = request;
    need(text(cursor) && (issued == null || cursor === issued), 'the request needs the exact cursor of the page before');
    need(same(filters, kind.paged) && (created_at_gte != null) === (kind.request === 'filled'), 'the request must repeat the arguments of the first page');
    return '{"request":' + JSON.stringify(request) + ',"payload":' + reply + '}';
  }
  need(request.cursor == null, 'the first page has no cursor');
  if (kind.request === 'all') {
    need(only(request, ['account_number']), 'this read allows no filter');
    return '{"request":' + JSON.stringify(request) + ',"payload":' + reply + '}';
  }
  if (kind.request === 'pick') {
    need(only(request, ['account_number', 'symbol']) && request.symbol === kind.paged.symbol, 'this read takes the account and this file\'s ticker, nothing else');
    return '{"request":' + JSON.stringify(request) + ',"payload":' + reply + '}';
  }
  if (kind.request === 'earnings') {
    need(only(request, ['symbols', 'days']) && request.days === 14 && Array.isArray(request.symbols) &&
      request.symbols.length && request.symbols.every(text), 'the earnings request must be the printed tickers and 14 days');
    return '{"request":' + JSON.stringify(request) + ',"payload":' + reply + '}';
  }
  if (kind.request === 'calendar') {
    // Analyze earnings dates: 31 days from the printed start, then 14 more. Same tickers in both.
    need(only(request, ['symbols', 'start_date', 'days']) && DATE.test(request.start_date ?? '') &&
      request.days === (kind.name === 'analyze-earnings-1.json' ? 31 : 14) && Array.isArray(request.symbols) &&
      request.symbols.length && request.symbols.every(text), 'the calendar request must be the printed tickers, start date and days');
    return '{"request":' + JSON.stringify(request) + ',"payload":' + reply + '}';
  }
  const since = request.created_at_gte;
  if (kind.request === 'filled') {
    need(only(request, ['account_number', 'states', 'created_at_gte']) && same(request.states, ['filled']) && DATE.test(since ?? ''),
      'the request must be filled orders from the planned date');
    return '{"mode":"incremental","createdAtGte":' + JSON.stringify(since) + ',"payload":' + reply + '}';
  }
  // Option orders. An unfiltered reply with no further page is the complete history.
  need(only(request, ['account_number', 'created_at_gte']) && (since == null || DATE.test(since)), 'unexpected option order filter');
  if (since != null) return reply;
  need(/^\s*\{\s*"/.test(reply) && object(JSON.parse(reply).data), 'unexpected reply shape');
  return reply.replace('{', '{"fullHistory":true,');
}

const readJSON = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
// File systems round a time set from code by a fraction of a microsecond. Set it one microsecond
// early, so the copy is never newer than its reply, and round to the millisecond when reading it back.
const placedAt = file => Math.round(lstatSync(file).mtimeMs);
function writeAtomic(file, body, at) {
  const scratch = file.replace(/[^/]+$/, '.intake-' + process.pid + '.tmp');
  try {
    writeFileSync(scratch, body, { flag: 'wx', mode: 0o600 });
    if (at != null) utimesSync(scratch, (at - 0.001) / 1000, (at - 0.001) / 1000);
    renameSync(scratch, file);
  } finally { rmSync(scratch, { force: true }); }
}

const book = rows => rows.map(r => r.symbol + ' ' + r.quantity).sort();
function otherBook(raw, name) {
  // An unreadable counterpart is refused by the builder itself. It proves nothing here.
  try {
    const body = levels(readJSON(join(raw, name.startsWith('agentic-') ? name.slice(8) : 'agentic-' + name))).at(-1);
    return (Array.isArray(body) ? body : body.positions).filter(object);
  } catch { return []; }
}

/** Planned history and bench files that are not in place. The plan is always the one last printed. */
export function plannedAbsent(raw) {
  return Object.keys(readJSON(join(raw, HIST_PLAN))?.files ?? {}).filter(f => !existsSync(join(raw, f)));
}

export function intake({ raw, lines, now = Date.now(), account = process.env.PF_ACCOUNT, root = SAVED_ROOT }) {
  let since;
  try { since = lstatSync(join(raw, MARKER)).mtimeMs; }
  catch { throw new Refusal('no authorized refresh in this checkout. Run producer/preflight.mjs first'); }
  const ledger = readJSON(join(raw, LEDGER)) ?? { used: {} }, next = readJSON(join(raw, NEXT)) ?? {};
  const plan = readJSON(join(raw, HIST_PLAN)), placed = [], refused = [];

  function place(name, path, request) {
    const kind = kindOf(name), target = join(raw, name);
    need(path.startsWith(root + '/'), 'saved in another folder: use the fallback in PRODUCER.md step 1');
    need(/^[\w.-]+\/[\w.-]+$/.test(path.slice(root.length + 1)), 'not an exact saved path from a tool message');
    let stat;
    try { stat = lstatSync(path); } catch { throw new Refusal('the saved reply cannot be read'); }
    need(stat.isFile() && realpathSync(path) === realpathSync(root) + path.slice(root.length), 'the saved reply is not a regular file');
    const at = Math.floor(stat.mtimeMs), old = existsSync(target) ? placedAt(target) : null;
    if (Object.hasOwn(ledger.used, path)) {
      need(ledger.used[path] === name && old === at, 'this saved reply was already used');
      return { file: name, repeated: true, gaps: [] };
    }
    need(stat.mtimeMs >= since && at <= now, 'the reply is from outside this run');
    need(!ledger.folder || ledger.folder === dirname(path), 'the reply was saved by another session');
    need(old == null || at > old, 'a newer reply is already in place');
    need(kind.page === 1 || existsSync(join(raw, kind.page === 2 ? kind.name : pageName(kind.base, kind.page - 1))), 'the page before this one is missing');

    const reply = readFileSync(path, 'utf8');
    let parsed;
    try { parsed = JSON.parse(reply); } catch { throw new Refusal('not complete JSON'); }
    const { cursor, rows, gaps } = inspect(kind, name, parsed, plan);
    const body = stored(kind, reply, request, account, next[name]?.cursor);
    if (body !== reply) JSON.parse(body);
    // Two reads of one account can never stand in for both books.
    if (/^(?:agentic-)?positions\.json$/.test(name) && rows.length)
      need(!same(book(rows), book(otherBook(raw, name))), 'both accounts would hold the same positions');
    writeAtomic(target, body, at);
    ledger.used[path] = name;
    ledger.folder = dirname(path);
    for (const f of Object.keys(next)) if (f === name || (kind.page === 1 && f.startsWith(kind.base + '-page-'))) delete next[f];
    if (cursor && kind.paged) next[pageName(kind.base, kind.page + 1)] = { cursor };
    return { file: name, gaps, count: kind.unique ? rows.length : undefined };
  }

  const seen = new Set();
  for (const line of lines.map(s => s.trim()).filter(s => s && !s.startsWith('#'))) {
    const [, name, path, tail] = /^(\S+)\s+(\S+)(?:\s+(.+))?$/.exec(line) ?? [];
    // A mistyped name could carry private text. Echo only a file name this script knows.
    let label = 'line ' + (placed.length + refused.length + 1);
    try { if (kindOf(name ?? '')) label = name; } catch { /* keep the line number */ }
    try {
      need(name && path, 'write: raw file, saved path, optional request');
      need(!seen.has(name), 'listed twice');
      seen.add(name);
      let request;
      if (tail) try { request = JSON.parse(tail); } catch { throw new Refusal('the request is not valid JSON'); }
      // The save option travels with the call but is not part of what was asked.
      if (object(request)) delete request._save_result_to_file;
      placed.push(place(name, path, request));
    } catch (e) {
      refused.push({ file: label, reason: e instanceof Refusal ? e.message : 'the reply could not be checked' });
    }
  }
  if (placed.some(p => !p.repeated)) {
    writeAtomic(join(raw, LEDGER), JSON.stringify(ledger));
    if (Object.keys(next).length) writeAtomic(join(raw, NEXT), JSON.stringify(next));
    else rmSync(join(raw, NEXT), { force: true });
  }
  return { placed, refused, pages: Object.keys(next).sort(), absent: plannedAbsent(raw) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const say = m => console.log('[intake] ' + m);
  try {
    const { placed, refused, pages, absent } = intake({ raw: join(dirname(fileURLToPath(import.meta.url)), 'raw'),
      lines: isatty(0) ? [] : readFileSync(0, 'utf8').split('\n') });
    for (const p of placed) say('placed ' + p.file + (p.count ? ' · ' + p.count + ' tickers' : '') + (p.repeated ? ' · already in place' : '') +
      (p.gaps.length ? ' · no data from the broker for ' + p.gaps.join(', ') : ''));
    for (const r of refused) say('REFUSED ' + r.file + ' — ' + r.reason);
    if (pages.length) say('NEXT PAGE needed: ' + pages.join(', ') + ' (cursors are in producer/raw/' + NEXT + ')');
    if (absent.length) say('PLANNED, NOT PLACED: ' + absent.slice(0, 12).join(', ') + (absent.length > 12 ? ' and ' + (absent.length - 12) + ' more' : ''));
    if (!placed.length && !refused.length) say('nothing to place. Give one line per reply: raw file, saved path, optional request');
    say(placed.length + ' placed, ' + refused.length + ' refused' + (refused.length ? '. Nothing was written for a refused reply. If the reason names the request ' +
      'or the file name, correct that line. Otherwise fetch it once more, then name it in the report and go on.' : ''));
    if (refused.length || !placed.length) process.exitCode = 1;
  } catch (e) {
    say('REFUSED all — ' + (e instanceof Refusal ? e.message : 'the intake could not run'));
    process.exitCode = 1;
  }
}
