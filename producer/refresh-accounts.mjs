// Publication gate only. Inputs are ignored local files; errors contain fixed codes
// and file names, never the broker response, values, account numbers or a parse error.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { etDate } from './market.mjs';
import { brokerageEquity } from './equityseries.mjs';
import { readPositionEvidence } from './broker-pages.mjs';

export class RefreshError extends Error {}
function requireThat(ok, message) {
  if (!ok) throw new RefreshError(message);
}
function read(raw, name, now, since = 0) {
  try {
    const file = join(raw, name), stat = lstatSync(file);
    requireThat(stat.isFile(), name + ' is not a regular file');
    // mtime is a file-system measurement. Allow same-tick writes even
    // when the machine clock has millisecond resolution.
    requireThat(stat.mtimeMs >= since && Math.floor(stat.mtimeMs) <= now &&
      etDate(new Date(stat.mtimeMs)) === etDate(new Date(now)), name + ' is outside this run');
    return { body: JSON.parse(readFileSync(file, 'utf8')), at: stat.mtimeMs };
  } catch (e) {
    if (e instanceof RefreshError) throw e;
    throw new RefreshError(name + (e.code === 'ENOENT' ? ' is missing' : ' cannot be read'));
  }
}

export function verifyStart(raw, { head, sourceBlob, actualBlob }, now = Date.now()) {
  const { body, at } = read(raw, 'refresh-start-private.json', now);
  requireThat(body?.schema === 1 && ['FETCH_ALL', 'FETCH_LIGHT'].includes(body.mode) &&
    /^[a-f0-9]{40,64}$/.test(head) && /^[a-f0-9]{40,64}$/.test(sourceBlob) &&
    body.head === head && body.snapshot === sourceBlob && sourceBlob === actualBlob,
    'preflight revision or snapshot mismatch');
  return at;
}

const number = x => (typeof x === 'number' || (typeof x === 'string' && /^-?\d+(?:\.\d+)?$/.test(x))) &&
  Number.isFinite(Number(x));
const partial = x => x && (x.next || x.next_cursor || x.next_page_token || x.has_more || x.truncated);

// Only accept shapes build-data.mjs actually consumes. Robinhood sometimes omits
// account_number; check it wherever supplied and retain the builder's independent
// check against the prior books. File names alone do not prove the broker identity.
function accountFile(raw, name, account, since, now) {
  let body;
  if (name.endsWith('positions.json')) {
    let evidence;
    try { evidence = readPositionEvidence(raw, name, now); }
    catch { throw new RefreshError(name + ' incomplete or unreadable position pages'); }
    requireThat(evidence.at >= since && etDate(new Date(evidence.at)) === etDate(new Date(now)),
      name + ' is outside this run');
    body = evidence.json;
  } else {
    body = read(raw, name, now, since).body;
  }
  function check(x) {
    requireThat(x && typeof x === 'object' && !x.isError && !x.error && !x.errors?.length && x.success !== false && !x.stale &&
      !partial(x) && !partial(x.pagination) && !partial(x.page_info), name + ' incomplete or errored');
    for (const id of [x.account_number, x.accountNumber]) if (id != null) {
      requireThat(/^\d+$/.test(String(id)) && String(id).endsWith(account.tail) &&
        (!account.number || String(id) === account.number),
        name + ' account mismatch');
      account.number = String(id);
    }
  }
  check(body);
  const content = Array.isArray(body) && body[0]?.type === 'text' ? body : body.content;
  let value = body.structuredContent ?? body;
  if (!body.structuredContent && content != null) {
    requireThat(Array.isArray(content) && content.length === 1 && typeof content[0]?.text === 'string',
      name + ' ambiguous response');
    try { value = JSON.parse(content[0].text); }
    catch { throw new RefreshError(name + ' invalid content'); }
  }
  check(value);
  const data = value.data ?? value;
  check(data);
  if (name.endsWith('portfolio.json')) {
    const bp = data.buying_power?.buying_power ?? data.buying_power;
    requireThat(number(data.cash) && (account.tail === '0741'
      ? [data.total_value, data.equity_value, data.options_value].every(number)
      : number(bp)), name + ' invalid portfolio');
    return data;
  }
  const rows = value.data?.positions ?? value.positions ?? value;
  requireThat(Array.isArray(rows), name + ' positions array missing');
  const positions = new Map(), seen = new Set();
  for (const row of rows) {
    check(row);
    const symbol = row.symbol ?? row.ticker, qty = row.quantity ?? row.qty;
    requireThat(typeof symbol === 'string' && symbol && symbol.trim() === symbol && !seen.has(symbol) &&
      number(qty) && +qty >= 0, name + ' invalid or duplicate position');
    seen.add(symbol);
    if (+qty > 0) positions.set(symbol, +qty);
  }
  return positions;
}

export function accountInputs(raw, since, now = Date.now()) {
  const account = (prefix, id) => ({
    portfolio: accountFile(raw, prefix + 'portfolio.json', id, since, now),
    positions: accountFile(raw, prefix + 'positions.json', id, since, now)
  });
  return { main: account('', { tail: '0741', number: process.env.PF_ACCOUNT }),
    agentic: account('agentic-', { tail: '3900' }) };
}

// Validate the actual decrypted artifact against the pre-build inputs. Never
// trust a successful replay of the self-directed book alone.
export function verifyAccounts(built, inputs, started, now = Date.now()) {
  const at = Date.parse(built?.generatedAt);
  requireThat(at >= started && at <= now && built?.main?.positionsCarried === false,
    'snapshot missing current account data');
  for (const key of ['main', 'agentic']) {
    const { portfolio, positions } = inputs[key], output = built[key];
    const cash = Number(portfolio.cash);
    requireThat(output?.asOf === built.generatedAt && Number.isFinite(output.equity) &&
      output.cash === (key === 'main' ? +cash.toFixed(2) : cash) &&
      Array.isArray(output.positions) && output.positions.length === positions.size &&
      new Set(output.positions.map(p => p?.symbol)).size === positions.size &&
      output.positions.every(p => positions.has(p?.symbol) && positions.get(p.symbol) === p.qty),
      key + ' account replay mismatch');
    if (key === 'main') {
      requireThat(output.equity === brokerageEquity(portfolio).equity, 'main equity replay mismatch');
    } else {
      const invested = output.positions.reduce((sum, p) => sum + p.value, 0);
      requireThat(output.buyingPower === Number(portfolio.buying_power?.buying_power ?? portfolio.buying_power) &&
        output.positions.every(p => Number.isFinite(p.value)) &&
        output.equity === +(cash + invested).toFixed(2), 'agentic equity replay mismatch');
    }
  }
}
