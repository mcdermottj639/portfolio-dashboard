"""Read-only served shell verification; never downloads/decrypts account data."""
from pathlib import Path
import base64
import hashlib
import json
import re
import subprocess
import time
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
BASE = 'https://mcdermottj639.github.io/portfolio-dashboard/'
# Match deployment bytes, not a Windows checkout's optional CRLF conversion.
worker = subprocess.check_output(['git', 'show', 'HEAD:sw.js'], cwd=ROOT)
match = re.search(rb'const SHELL_MANIFEST = (\{.*?\});\n// END GENERATED SHELL INTEGRITY', worker, re.S)
if not match:
    raise SystemExit('Committed service worker has no generated shell manifest')
manifest = json.loads(match.group(1))
assets = [(urllib.parse.urljoin(BASE, a['url']), a['integrity'], a['kind']) for a in manifest['assets']]
assets.append((BASE + 'sw.js', 'sha256-' + base64.b64encode(hashlib.sha256(worker).digest()).decode(), 'script'))
types = {'html': {'text/html'}, 'style': {'text/css'}, 'image': {'image/png'},
         'json': {'application/json', 'application/manifest+json'},
         'script': {'application/javascript', 'text/javascript', 'application/ecmascript', 'text/ecmascript'}}
pending = {url: (integrity, kind) for url, integrity, kind in assets}
last = {}
deadline = time.monotonic() + 180
while pending and time.monotonic() < deadline:
    for url, (expected, kind) in list(pending.items()):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        try:
            sep = '&' if '?' in url else '?'
            req = urllib.request.Request(url + sep + 'verify=' + str(time.time_ns()), headers={'Cache-Control': 'no-cache'})
            with urllib.request.urlopen(req, timeout=min(15, remaining)) as response:
                if response.status != 200 or response.geturl() != req.full_url or response.headers.get_content_type() not in types[kind]:
                    last[url] = 'response status, redirect or content type differs from worker requirements'
                    continue
                algorithm = expected.split('-', 1)[0]
                actual = algorithm + '-' + base64.b64encode(hashlib.new(algorithm, response.read()).digest()).decode()
            last[url] = 'content differs' if actual != expected else 'verified'
            if actual == expected:
                del pending[url]
        except Exception as error:
            last[url] = type(error).__name__
    if pending:
        time.sleep(min(4, max(0, deadline - time.monotonic())))
if pending:
    raise SystemExit('Published shell did not match this commit: ' + ', '.join(url + ' (' + last.get(url, 'unread') + ')' for url in pending))
print(f'Served shell matches committed manifest: {len(assets)} files; build {manifest["build"]}')
