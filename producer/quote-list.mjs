// Prints the exact get_equity_quotes call behind quotes.json (PRODUCER.md step 2, "Quote list").
// Saved position replies never pass through the session, so code builds the union. Tickers only:
// no quantity, value or account detail. It makes no broker call and writes nothing.
//   node producer/quote-list.mjs            # one call, saved to a file
//   node producer/quote-list.mjs --inline   # the same call for a session without the save option
import { heldFromRaw, heldFromSnapshot, targetSymbols } from './analyze-universe.mjs';
import { liveQuoteSymbols } from './apex-quotes.cjs';
import { readSnapshot } from './fetchgate.mjs';
import { callText } from './hist-plan.mjs';
import { LEADER_SYMBOLS } from './leaders.mjs';
import { etDate } from './market.mjs';
import { MARKET_SYMBOLS } from './markets.mjs';
import { pickQuoteUniverse } from './pickgrade.mjs';

/** Holdings of both books, the Apex selection, the Agentic target, current and graded Picks, markets, leaders, VTI. */
export function quoteList({ held = [], apex = [], target = [], picks = [] } = {}) {
  const names = [...held, ...(apex || []), ...target, ...picks, ...MARKET_SYMBOLS, ...LEADER_SYMBOLS, 'VTI'];
  return [...new Set(names.map(s => String(s || '').trim().toUpperCase()).filter(Boolean))];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const snap = await readSnapshot(), now = new Date();
  const raw = heldFromRaw(), apex = liveQuoteSymbols(now.getTime());
  const symbols = quoteList({ held: [...raw, ...heldFromSnapshot(snap)], apex, target: targetSymbols(),
    picks: pickQuoteUniverse(snap?.picks, { asOf: etDate(now) }) });
  console.log(callText({ file: 'quotes.json', symbols }, process.argv.includes('--inline')));
  if (!raw.length) console.log('No positions saved in this run yet. Holdings come from the last snapshot: rerun after saving both position files.');
  if (!snap) console.log('No readable snapshot: current Daily Picks are not in this list.');
  if (!apex) console.log('No verified current weekly Apex file: no selection is included.');
}
