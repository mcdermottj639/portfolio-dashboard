// Read only. Originals stay verbatim on disk. A continuation can contribute to
// complete coverage only with its exact request and a fully linked cursor chain.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';

const OPEN = 'main-open-orders.json', FILLED = 'main-orders-incremental.json', ALL = 'main-all-orders.json';
const TRADE = ['main-trades.json', 'agentic-trades.json'];
// The order history of one Apex pick: a short read of that ticker alone (owner, Dec 30 2026).
// The unfiltered history grew past what a scheduled session can save, so it blocked every check.
const PICK = /^main-all-orders-([A-Z][A-Z0-9.-]{0,9})\.json$/;
export const pickOrdersFile = symbol => 'main-all-orders-' + symbol + '.json';
export const pickOf = name => PICK.exec(name)?.[1] ?? null;
const object = x => !!x && typeof x === 'object' && !Array.isArray(x);
const token = x => typeof x === 'string' && x.length > 0 && !/\s/.test(x);
function check(ok) {
  if (!ok) throw Error('Unverified broker pages');
}
function valid(x) {
  check(object(x) && !x.isError && !x.error && x.success !== false && !x.stale);
  check(!x.errors || (Array.isArray(x.errors) && !x.errors.length));
}

// Match every account echo, including row-level identifiers. No approximations
// or shortened windows in the request for a continuation.
function context(name, first) {
  const trade = TRADE.includes(name);
  const main = name !== 'agentic-trades.json' && name !== 'agentic-positions.json';
  let account = main ? process.env.PF_ACCOUNT : undefined;
  let echo;
  const pick = pickOf(name);
  const filters = trade ? { span: '3month' } : name === OPEN ? { state_group: 'open' }
    : name === FILLED ? { state: 'filled', created_at_gte: first.createdAtGte } : pick ? { symbol: pick } : {};
  function identity(x, response = true) {
    for (const id of [x.account_number, x.accountNumber]) if (id != null) {
      check(typeof id === 'string' && /^\d+$/.test(id) && id.endsWith(main ? '0741' : '3900'));
      account ??= id;
      check(account === id);
      if (response) echo = id;
    }
  }
  function request(x, cursor) {
    check(object(x) && typeof x.account_number === 'string');
    identity(x, false);
    // The tool now takes states: ["filled"]. Saved requests used state: "filled".
    if (name === FILLED && x.state == null && same(x.states, ['filled'])) {
      const { states, ...rest } = x;
      x = { ...rest, state: states[0] };
    }
    check(same(x, { account_number: account, ...filters, ...(cursor == null ? {} : { cursor }) }));
  }
  if (name === ALL || pick) request(first.request, null);
  if (name === FILLED) {
    const d = first.createdAtGte;
    check(first.mode === 'incremental' && typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d)
      && new Date(d).toISOString().slice(0, 10) === d);
  }
  return { identity, request, filters, trade, totals: new Set(), bound: () => !!account, echo: () => echo };
}

function pageOf(raw, ctx) {
  const next = new Set(), more = new Set();
  function unwrap(x, depth = 0) {
    check(depth < 8);
    if (Array.isArray(x)) x = { content: x };
    valid(x);
    ctx.identity(x);
    check((ctx.trade || x.payload == null) && x.request == null && x.filters == null);
    for (const key of ['state', 'state_group', 'span', 'created_at_gte', 'created_at_lte', 'symbol', 'symbols']) {
      if (x[key] != null) check(x[key] === ctx.filters[key]);
    }
    for (const p of [x, x.pagination, x.page_info]) if (p != null) {
      valid(p);
      check(!p.truncated && !p.hasNextPage && !p.has_next_page && !p.nextCursor && !p.nextPageToken &&
        !p.next_page && !p.nextPage && !p.continuation_token && !p.has_next && !p.hasMore);
      if (p.total_count != null) {
        check(Number.isSafeInteger(p.total_count) && p.total_count >= 0);
        ctx.totals.add(p.total_count);
      }
      ctx.identity(p);
      if (p.has_more != null) { check(typeof p.has_more === 'boolean'); more.add(p.has_more); }
      for (const k of ['next', 'next_cursor', 'next_page_token']) if (Object.hasOwn(p, k)) {
        const v = p[k];
        check(v === null || v === '' || token(v));
        next.add(v || null);
      }
    }
    const parts = [];
    for (const k of ['data', 'structuredContent', 'result', 'payload']) if (x[k] != null)
      parts.push(unwrap(typeof x[k] === 'string' ? JSON.parse(x[k]) : x[k], depth + 1));
    if (x.content != null) {
      check(Array.isArray(x.content) && x.content.length === 1 && x.content[0]?.type === 'text');
      parts.push(unwrap(JSON.parse(x.content[0].text), depth + 1));
    }
    const keys = ['orders', 'results', 'trades'].filter(k => Object.hasOwn(x, k));
    if (keys.length) {
      check(!parts.length && keys.length === 1 && Array.isArray(x[keys[0]]));
      check(ctx.trade ? keys[0] === 'trades' && x.span === '3month' && x.account_number : keys[0] !== 'trades');
      return { key: keys[0], rows: x[keys[0]], account_number: x.account_number ?? x.accountNumber, span: x.span };
    }
    check(parts.length && parts.every(p => same(p, parts[0])));
    const page = parts[0];
    page.account_number ??= x.account_number ?? x.accountNumber;
    return page;
  }
  const page = unwrap(raw);
  const cursor = [...next][0] ?? null;
  check(next.size <= 1 && more.size <= 1 && (!more.size || more.has(!!cursor)));
  return { ...page, cursor };
}

// Keep distinct fills, including same-second fills. An id-less trade duplicated
// across page boundaries is ambiguous and must not change a wash-loss total.
function append(page, ctx, rows, ids, anonymous) {
  const batch = new Set();
  for (const row of page.rows) {
    valid(row);
    ctx.identity(row);
    const id = ctx.trade ? row.trade_id ?? row.id : row.id;
    if (ctx.trade && id == null) {
      const key = JSON.stringify(Object.keys(row).sort().map(k => [k, row[k]]));
      check(!anonymous.has(key));
      batch.add(key);
    } else {
      check(token(id));
      if (ids.has(id)) { check(same(ids.get(id), row)); continue; }
      ids.set(id, row);
    }
    rows.push(row);
  }
  for (const key of batch) anonymous.add(key);
}

// Order review and option settlements validate even a single response.
// Legacy readers keep the original object, including any outstanding cursor.
export function readBrokerEvidence(raw, name, now = Date.now(), validateSingle = false) {
  check([OPEN, FILLED, ALL, ...TRADE].includes(name) || !!pickOf(name));
  let at = Infinity, first, pendingTradePage;
  const rows = [];
  function read(file) {
    const path = join(raw, file);
    const stat = lstatSync(path);
    check(stat.isFile() && Math.floor(stat.mtimeMs) <= now);
    at = Math.min(at, stat.mtimeMs);
    return JSON.parse(readFileSync(path, 'utf8'));
  }
  try {
    first = read(name);
    const prefix = name.slice(0, -5) + '-page-';
    const files = readdirSync(raw).filter(s => s.startsWith(prefix));
    if (!files.length && !validateSingle) return { json: first, at };
    const ctx = context(name, first);
    const cursors = new Set(), ids = new Map(), anonymous = new Set();
    const wrapped = name === FILLED || name === ALL || !!pickOf(name);
    if (wrapped) {
      valid(first);
      check(same(Object.keys(first).sort(), name === FILLED ? ['createdAtGte','mode','payload'] : ['payload','request']));
    }
    if (ctx.trade) pendingTradePage = first;
    const initial = pageOf(wrapped ? first.payload : first, ctx);
    append(initial, ctx, rows, ids, anonymous);
    pendingTradePage = undefined;
    // The initial open/filled response may omit the account. In that case the
    // verified main account from the scheduled environment must bind the chain.
    check(!files.length || ctx.bound());
    let cursor = initial.cursor;
    for (let n = 2; n <= files.length + 1; n++) {
      check(cursor && !cursors.has(cursor));
      cursors.add(cursor);
      const input = read(prefix + String(n).padStart(3, '0') + '.json');
      check(object(input) && same(Object.keys(input).sort(), ['payload', 'request']));
      ctx.request(input.request, cursor);
      // Only a request linked to this account and cursor may contribute.
      // Keep the raw reply until every row has passed the strict check.
      if (ctx.trade) pendingTradePage = {account_number:input.request.account_number, payload:input.payload};
      const page = pageOf(input.payload, ctx);
      check(page.key === initial.key);
      append(page, ctx, rows, ids, anonymous);
      pendingTradePage = undefined;
      cursor = page.cursor;
    }
    check(cursor === null && [...ctx.totals].every(n => n === rows.length));
    const body = { [ctx.trade ? 'trades' : 'orders']: rows };
    if (ctx.echo()) body.account_number = ctx.echo();
    if (ctx.trade) body.span = initial.span;
    const payload = { data: body };
    return { json: wrapped ? { ...first, payload } : payload, at };
  } catch {
    // Never let an invalid chain look like a successful empty/terminal page.
    // A verified trade prefix can add observed losses, never clear prior ones.
    const json = TRADE.includes(name) ? { truncated: true, data: rows.length ? { trades: rows } : first } : null;
    // A malformed row can interrupt append before a later valid loss.
    // Only the additive guard reads pages. Keep the verified prefix for
    // other consumers, and never turn the partial reply into coverage.
    if (json && pendingTradePage && pendingTradePage !== json.data) json.pages = [pendingTradePage];
    return { json, at: NaN };
  }
}

export const readBrokerPages = (raw, filename) => readBrokerEvidence(raw, filename).json;

// Positions are mandatory. A partial response must never become an empty book.
// Keep a single verbatim response when the existing replay readers understand it.
export function readPositionEvidence(raw, name, now = Date.now()) {
  try {
    check(['positions.json', 'agentic-positions.json'].includes(name) && Number.isFinite(now));
    const ctx = context(name), prefix = name.slice(0, -5) + '-page-';
    const count = readdirSync(raw).filter(s => s.startsWith(prefix)).length;
    const rows = [], symbols = new Set(), ids = new Set(), cursors = new Set();
    let at = Infinity, first, cursor, normalize = false;
    for (let n = 1; n <= count + 1; n++) {
      const path = join(raw, n === 1 ? name : prefix + String(n).padStart(3, '0') + '.json');
      const stat = lstatSync(path);
      check(stat.isFile() && Math.floor(stat.mtimeMs) <= now);
      at = Math.min(at, stat.mtimeMs);
      const file = JSON.parse(readFileSync(path, 'utf8'));
      if (n === 1) first = file;
      else {
        // The continuation cannot supply its own missing first-page identity.
        check(ctx.bound() && cursor && !cursors.has(cursor));
        cursors.add(cursor);
        check(object(file) && same(Object.keys(file).sort(), ['payload', 'request']));
        ctx.request(file.request, cursor);
      }
      const next = new Set(), more = new Set();
      function metadata(x, paging) {
        valid(x);
        ctx.identity(x);
        check(!x.partial && !x.incomplete && !x.truncated && !x.isPartial && !x.is_partial &&
          !x.hasNextPage && !x.has_next_page && !x.hasMore && !x.has_next && !x.hasNext &&
          !x.nextCursor && !x.nextPageToken && !x.next_page && !x.nextPage && !x.nextPageUrl &&
          !x.next_page_url && !x.continuation_token && !x.continuationToken && !x.cursor &&
          !x.next_token && !x.nextToken && !x.is_truncated && !x.isTruncated && !x.has_more_pages &&
          x.request == null && x.filters == null);
        for (const k of ['next', 'next_cursor', 'next_page_token']) if (Object.hasOwn(x, k)) {
          const v = x[k];
          check(paging && (v === null || v === '' || token(v)));
          next.add(v || null);
        }
        if (x.has_more != null) {
          check(paging && typeof x.has_more === 'boolean');
          more.add(x.has_more);
        }
        for (const total of [x.total_count, x.totalCount]) if (total != null) {
          check(paging && Number.isSafeInteger(total) && total >= 0);
          ctx.totals.add(total);
        }
      }
      function inspect(x, paging) {
        metadata(x, paging);
        for (const p of [x.pagination, x.page_info, x.pageInfo]) if (p != null) {
          metadata(p, paging);
          if (p.account_number != null || p.accountNumber != null) normalize = true;
          check(p.pagination == null && p.page_info == null && p.pageInfo == null);
        }
      }
      function decode(x, depth = 0) {
        check(depth < 8);
        if (Array.isArray(x)) {
          if (!x.some(v => v?.type === 'text')) return x;
          x = { content: x };
        }
        inspect(x, true);
        check(x.payload == null && x.result == null && x.results == null && x.orders == null &&
          x.trades == null && x.symbol == null && x.symbols == null && x.nonzero == null);
        if (x.positions != null) {
          check(Array.isArray(x.positions) && x.data == null && x.structuredContent == null && x.content == null);
          return x.positions;
        }
        if (x.data != null) {
          check(object(x.data) && Array.isArray(x.data.positions) && x.structuredContent == null && x.content == null);
          return decode(x.data, depth + 1);
        }
        const parts = [];
        if (depth > 0) normalize = true;
        if (x.structuredContent != null) parts.push(decode(x.structuredContent, depth + 1));
        if (x.content != null) {
          check(Array.isArray(x.content) && x.content.length === 1);
          const part = x.content[0];
          inspect(part, false);
          check((part.type == null || part.type === 'text') && typeof part.text === 'string');
          if (part.account_number != null || part.accountNumber != null) normalize = true;
          parts.push(decode(JSON.parse(part.text), depth + 1));
        }
        if (parts.length > 1 && ctx.echo()) normalize = true;
        check(parts.length && parts.every(p => same(p, parts[0])));
        return parts[0];
      }
      for (const row of decode(n === 1 ? file : file.payload)) {
        inspect(row, false);
        const symbol = row.symbol ?? row.ticker, qty = row.quantity ?? row.qty;
        check(token(symbol) && !symbols.has(symbol.toUpperCase()) &&
          (row.ticker == null || row.ticker === symbol));
        for (const v of [qty, row.qty ?? qty]) check((typeof v === 'number' ||
          (typeof v === 'string' && /^\d+(?:\.\d+)?$/.test(v))) && Number.isFinite(+v) && +v >= 0 && +v === +qty);
        if (row.id != null) { check(token(row.id) && !ids.has(row.id)); ids.add(row.id); }
        symbols.add(symbol.toUpperCase());
        rows.push(row);
      }
      cursor = [...next][0] ?? null;
      check(next.size <= 1 && more.size <= 1 && (!more.size || more.has(!!cursor)));
    }
    check(cursor === null && [...ctx.totals].every(total => total === rows.length));
    if (!count && !normalize) return { json: first, at };
    const data = { positions: rows };
    if (ctx.echo()) data.account_number = ctx.echo();
    return { json: { data }, at };
  } catch {
    throw Error('Unverified position pages');
  }
}
