// Reads the public snapshot commit subject only. Unknown is never treated as ok.
function verdict(subject) {
  const m = / · apex review (ok|skipped (\d{1,2}))$/.exec(String(subject || ''));
  if (!m) return { state: 'unknown', count: 0 };
  return m[2] ? { state: Number(m[2]) > 0 ? 'skipped' : 'unknown', count: Number(m[2]) } : { state: 'ok', count: 0 };
}
module.exports = { verdict };
