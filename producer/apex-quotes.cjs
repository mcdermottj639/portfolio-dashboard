// Read-only quote coverage for both refresh modes. Include names awaiting
// instrument verification. A symbol in this list never implies approval.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

function liveQuoteSymbols(now = Date.now(), path = join(__dirname, '../data/apex-live-v29.json')) {
  try {
    const m = JSON.parse(readFileSync(path, 'utf8'));
    require('../ui/apex-live.js').validate(m, now);
    if (Object.keys(m.checks).length) return null;
    return Object.keys(m.targets);
  } catch { return null; }
}

module.exports = { liveQuoteSymbols };
if (require.main === module) {
  const symbols = liveQuoteSymbols();
  console.log(JSON.stringify(symbols || []));
  if (!symbols) process.exitCode = 1;
}
