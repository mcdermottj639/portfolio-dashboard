// A scheduled collection starts in a clean checkout. This validates that checkout
// without fetching objects, resetting a branch or trusting a cached origin/main.
// The publisher must *also* recheck the remote before its conditional push.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function beginRefresh(root, mode, priorBytes) {
  const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).trim();
  // Return only fixed messages. Git errors can include remote credentials.
  let failure = 'local revision or snapshot unavailable';
  try {
    const head = git('rev-parse', '--verify', 'HEAD^{commit}');
    const snapshot = git('rev-parse', '--verify', 'HEAD:data.json');
    if (![head, snapshot].every(s => /^[0-9a-f]{40}$/.test(s))) return failure;
    // Bind the exact bytes used to choose the mode, as well as the working file.
    const actual = createHash('sha1').update('blob ' + priorBytes.length + '\0').update(priorBytes).digest('hex');
    if (snapshot !== actual || !lstatSync(join(root, 'data.json')).isFile() ||
        git('hash-object', '--no-filters', 'data.json') !== snapshot) return 'snapshot differs from HEAD';
    if (git('status', '--porcelain', '--untracked-files=no')) return 'tracked files differ from HEAD';

    failure = 'cannot verify origin/main';
    const remote = git('ls-remote', '--exit-code', '--refs', 'origin', 'refs/heads/main');
    if (!/^[0-9a-f]{40}\trefs\/heads\/main$/.test(remote)) return failure;
    if (remote !== head + '\trefs/heads/main') return 'checkout differs from current origin/main';

    // An exclusive marker keeps two launches in this checkout from mixing raw
    // files. Independent runners require serialization at the trigger itself.
    failure = 'fresh private workspace unavailable';
    const raw = join(root, 'producer', 'raw');
    mkdirSync(raw, { recursive: true, mode: 0o700 });
    if (!lstatSync(raw).isDirectory() || readdirSync(raw).length) return 'private workspace in use or contains prior inputs';
    writeFileSync(join(raw, 'refresh-start-private.json'), JSON.stringify({ schema: 1, mode, head, snapshot }),
      { flag: 'wx', mode: 0o600 });
    return null;
  } catch { return failure; }
}
