// producer/overview-merge.mjs — one company record per ticker, across refreshes.
//
// Until Dec 2 2026 outside services filled growth, margins and forward P/E. A record that still holds them is kept, because
// today's Robinhood reply has none of those fields. But the whole old record used to win, so its P/E, market value and
// 52-week range stayed frozen too, and today's Robinhood figures were thrown away (found Dec 25 2026).
// Now today's Robinhood figures replace their old copies and carry a date. Everything else in the old record is untouched.
// The sector is left alone: the two sources name sectors differently, and Allocation groups by that name.
const FRESH = ['MarketCapitalization', '52WeekHigh', '52WeekLow'];
const has = (v) => v != null && v !== '' && v !== 'None';
export function refreshKept(prior, today) {
  const out = { ...prior };
  for (const k of FRESH) if (has(today[k])) out[k] = today[k];
  // No P/E today is an answer too (a loss), so an old one must not stand in for it.
  if ('PERatio' in today) out.PERatio = today.PERatio;
  if (today._rhAsOf) out._rhAsOf = today._rhAsOf;
  return out;
}
