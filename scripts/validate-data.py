#!/usr/bin/env python3
"""Validate published JSON without network access, decryption, or payload logging.

No arguments checks data.json and every JSON file under data/, including the
three required public feeds. Explicit paths validate only those selected files.
data.json must be the encrypted snapshot. Only its wrapping is checked.
--paper-baseline compares frozen live controls against an earlier or unmerged paper file.
This is a publication gate, not a freshness, research, or trading approval.
"""
from __future__ import annotations

import argparse
import base64
import json
import math
import re
from pathlib import Path
import sys
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
REQUIRED = ('data.json', 'data/apex-targets.json', 'data/business.json', 'data/predictions.json')


class DataError(ValueError):
    """A safe-to-log category; never includes payload values or keys."""


def unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise DataError('duplicate object key')
        result[key] = value
    return result


def finite_float(value: str) -> float:
    number = float(value)
    if not math.isfinite(number):
        raise DataError('non-finite number')
    return number


def finite_int(value: str) -> int:
    # JSON integer literals also become JavaScript Numbers in the dashboard.
    number = int(value)
    try:
        if not math.isfinite(float(number)):
            raise DataError('non-finite number')
    except OverflowError:
        raise DataError('non-finite number') from None
    return number


def reject_constant(_value: str) -> None:
    raise DataError('non-standard numeric constant')


def validate_file(path: Path) -> dict | list:
    if path.is_symlink():
        raise DataError('symlink is not a published JSON file')
    try:
        value = json.loads(path.read_text(encoding='utf-8'),
                           object_pairs_hook=unique_object,
                           parse_float=finite_float,
                           parse_int=finite_int,
                           parse_constant=reject_constant)
    except json.JSONDecodeError as exc:
        # The exception's normal string can contain private payload fragments.
        raise DataError(f'invalid JSON at line {exc.lineno}, column {exc.colno}') from None
    except UnicodeError:
        raise DataError('invalid UTF-8') from None
    except OSError:
        raise DataError('missing or unreadable file') from None
    except (RecursionError, ValueError) as exc:
        if isinstance(exc, DataError):
            raise
        raise DataError('unsupported JSON numeric value or nesting') from None
    if not isinstance(value, (dict, list)):
        raise DataError('root must be an object or array')
    if path.name == 'apex-targets.json' and isinstance(value, dict):
        check_account_independence(value)
    if path.name == 'perf-public.json':
        check_perf_public(value)
    return value


# The two forms of the encrypted snapshot, as snapshotForm in producer/emit.mjs describes them: the encrypted text,
# and the same text gzipped before it was encrypted. Anything else, a readable file above all, is refused.
SNAPSHOT_FORMS = [json.dumps(form, sort_keys=True) for form in (
    {'enc': 1, 'v': 1, 'iter': 150000}, {'enc': 1, 'v': 2, 'iter': 150000, 'zip': 'gzip'})]
SEALED_BYTES = {'salt': 16, 'iv': 12, 'ct': None}


def check_snapshot(doc: Any) -> None:
    # One extra key of any kind makes another form, so nothing readable can travel beside the encrypted part.
    if not isinstance(doc, dict) or json.dumps({key: value for key, value in doc.items() if key not in SEALED_BYTES},
                                               sort_keys=True) not in SNAPSHOT_FORMS:
        raise DataError('not the encrypted snapshot in a supported form')
    for key, size in SEALED_BYTES.items():
        try:
            length = len(base64.b64decode(doc.get(key) or '', validate=True))
        except (TypeError, ValueError):
            length = 0
        if length < 16 if size is None else length != size:
            raise DataError(f'invalid encrypted snapshot field: {key}')


# Public widget file (owner 2026-12-15: "Yes, % only."). Mirrors validatePerfPublic in
# producer/perf-public.mjs: an exact key whitelist, percent figures or null, and no key anywhere
# that looks like money or a holding. Balances and positions live only in the encrypted data.json.
PERF_PERIODS = ['1W', '1M', 'YTD', '12M']
PERF_LABELS = {'apex': 'Apex ••0741', 'agentic': 'Agentic ••3900'}
MONEY_KEY = re.compile(r'\$|balance|equity|value|qty|quant|share|cash|buying|power|position|holding|amount|cost|pnl|price|margin|loan|deposit|flow|ira', re.I)
_DAY = re.compile(r'\d{4}-\d{2}-\d{2}')


def _money_keys(value: Any, path: str) -> None:
    if isinstance(value, dict):
        for key, inner in value.items():
            if MONEY_KEY.search(key):
                raise DataError(f'perf-public: money-like key at {path}.{key}')
            _money_keys(inner, f'{path}.{key}')
    elif isinstance(value, list):
        for inner in value:
            _money_keys(inner, path)


def _exact(value: Any, keys: list[str], where: str) -> None:
    if not isinstance(value, dict) or sorted(value) != sorted(keys):
        raise DataError(f'perf-public: {where} must have exactly {", ".join(sorted(keys))}')


def _series(value: dict, where: str) -> None:
    for part in ('ret', 'from'):
        _exact(value.get(part), PERF_PERIODS, f'{where}.{part}')
    for period in PERF_PERIODS:
        ret, start = value['ret'][period], value['from'][period]
        if (ret is None) != (start is None):
            raise DataError(f'perf-public: {where} {period} return and start must both be set or both null')
        if ret is not None and (isinstance(ret, bool) or not isinstance(ret, (int, float)) or abs(ret) >= 1000):
            raise DataError(f'perf-public: {where}.ret.{period} must be a percent or null')
        if start is not None and (not isinstance(start, str) or not _DAY.fullmatch(start)):
            raise DataError(f'perf-public: {where}.from.{period} must be a date or null')


def check_perf_public(doc: Any) -> None:
    _money_keys(doc, '$')
    _exact(doc, ['schema', 'asOf', 'periods', 'accounts', 'bench'], '$')
    if doc['schema'] != 1 or doc['periods'] != PERF_PERIODS or not isinstance(doc['asOf'], str):
        raise DataError('perf-public: schema, periods or asOf invalid')
    _exact(doc['accounts'], list(PERF_LABELS), '$.accounts')
    for key, label in PERF_LABELS.items():
        account = doc['accounts'][key]
        _exact(account, ['label', 'ret', 'from'], f'$.accounts.{key}')
        if account['label'] != label:
            raise DataError(f'perf-public: $.accounts.{key}.label must be {label}')
        _series(account, f'$.accounts.{key}')
    _exact(doc['bench'], ['SPY', 'QQQ'], '$.bench')
    for symbol in ('SPY', 'QQQ'):
        _exact(doc['bench'][symbol], ['ret', 'from'], f'$.bench.{symbol}')
        _series(doc['bench'][symbol], f'$.bench.{symbol}')
    text = _DAY.sub('', json.dumps(doc, ensure_ascii=False).replace(doc['asOf'], ''))
    if re.search(r'\d{5,}', text):
        raise DataError('perf-public: long digit run (possible account number)')


# Owner rule 2026-11-30 (Apex rules v2.8.3): Apex ••0741 and Agentic ••3900 are independent strategies.
# A holding, cap or target in one account never vetoes, scores, caps or sizes a name in the other's
# research; combined exposure is information only. Cross-account wash-sale safeguards stay (they are
# tax rules, not eligibility rules, and never appear as a research rejection). Files written under an
# older rules version keep their history and are not re-judged.
INDEPENDENCE_FROM = (2, 8, 3)
REJECTION_LISTS = ('vetoed', 'dropped', 'removed', 'blockedByCap', 'blockedByTheme')
_ACCOUNT = re.compile(r'3900|agentic', re.I)
_CROSS = re.compile(r'\bheld\b|\bhold(s|ing)?\b|\bown(s|ed)?\b|combined|duplicate', re.I)


def rules_version(value: Any) -> tuple[int, ...] | None:
    m = re.fullmatch(r'v?(\d+(?:\.\d+)*)', str(value or '').strip())
    return tuple(int(x) for x in m.group(1).split('.')) if m else None


def check_account_independence(doc: dict[str, Any]) -> None:
    version = rules_version(doc.get('rulesVersion'))
    if version is None or version < INDEPENDENCE_FROM:
        return
    for name in REJECTION_LISTS:
        rows = doc.get(name)
        if not isinstance(rows, list):
            continue
        for row in rows:
            if not isinstance(row, dict):
                continue
            text = ' '.join(str(row.get(k) or '') for k in ('why', 'reason', 'gate', 'source'))
            if _ACCOUNT.search(text) and _CROSS.search(text):
                raise DataError(f'apex-targets: a {name} entry rejects a name because of the other account '
                                '(cross-account rule removed in rules v2.8.3)')


def frozen_controls(doc: dict | list) -> dict:
    """Keep the original decisions, including an explicitly empty live cohort.

    Entry prices/dates, marks and status of individual names evolve during grading.
    Cohort identity, timing and the selection/rejection evidence do not.
    """
    controls = {}
    try:
        cohorts = doc['shadow']['cohorts']
        if not isinstance(cohorts, list):
            raise TypeError
        seen = set()
        for cohort in cohorts:
            stamp = cohort['asOf']
            day = stamp[:10]
            if day in seen or not isinstance(cohort['picks'], list):
                raise DataError('invalid or duplicate paper cohort')
            seen.add(day)
            rows = {}
            for pick in cohort['picks']:
                if pick['gate'].startswith('live-'):
                    key = (pick['gate'], pick['sym'])
                    if key in rows:
                        raise DataError('duplicate frozen live decision')
                    rows[key] = tuple(pick.get(k) for k in ('source', 'composite', 'entryRule'))
            captured = cohort.get('liveIncluded') is True
            if captured != (cohort.get('liveStatus') in ('added-late', 'included')) or (rows and not captured):
                raise DataError('inconsistent paper live capture')
            if captured:
                controls[day] = (stamp, cohort.get('rulesVersion'), cohort.get('liveRulesVersion'),
                                 cohort.get('liveStatus'), cohort.get('liveAddedAt'), rows)
    except (KeyError, TypeError, AttributeError):
        raise DataError('malformed paper shadow ledger') from None
    return controls


def preserve_controls(previous: dict | list, candidate: dict | list) -> None:
    current = frozen_controls(candidate)
    for day, snapshot in frozen_controls(previous).items():
        if current.get(day) != snapshot:
            raise DataError('frozen live comparison evidence lost or changed. Reconcile the original '
                            'timestamped capture before publishing. Never reconstruct from outcomes.')


def discover_json(root: Path) -> set[str]:
    """Enumerate data entries without following or silently skipping links."""
    data = root / 'data'
    if data.is_symlink():
        raise DataError('symlink is not a published JSON path')
    if not data.exists():
        return set()  # Required missing feeds are rejected by validate_file.
    names: set[str] = set()
    pending = [data]
    try:
        while pending:
            directory = pending.pop()
            for path in directory.iterdir():
                if path.is_symlink():
                    raise DataError('symlink is not a published JSON path')
                if path.is_dir():
                    pending.append(path)
                elif path.suffix == '.json':
                    names.add(path.relative_to(root).as_posix())
    except OSError:
        raise DataError('missing or unreadable data directory') from None
    return names


def selected_files(root: Path, arguments: list[str]) -> list[Path]:
    names = arguments or sorted(set(REQUIRED) | discover_json(root))
    paths = []
    for name in names:
        candidate = root / name
        try:
            relative = candidate.resolve().relative_to(root.resolve())
        except ValueError:
            raise DataError('selected path is outside the repository') from None
        if relative.suffix != '.json' or not (relative == Path('data.json') or relative.parts[0] == 'data'):
            raise DataError('selected path must be data.json or a JSON file under data/')
        # Resolving for the boundary check must not silently follow a symlink.
        if any(p.is_symlink() for p in [candidate, *candidate.parents] if p != root.parent):
            raise DataError('symlink is not a published JSON path')
        paths.append(candidate)
    return sorted(set(paths))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('paths', nargs='*', help='Optional published JSON paths relative to the repository root')
    parser.add_argument('--paper-baseline', type=Path, action='append', default=[],
                        help='Preserve captured live controls from this paper JSON file (repeatable)')
    args = parser.parse_args(argv)
    try:
        paths = selected_files(ROOT, args.paths)
        if args.paper_baseline:
            candidate = validate_file(selected_files(ROOT, ['data/apex-paper-v29.json'])[0])
            for prior in args.paper_baseline:
                preserve_controls(validate_file(prior), candidate)
    except DataError as exc:
        print(f'Data validation failed: {exc}', file=sys.stderr)
        return 1
    failed = 0
    for path in paths:
        try:
            value = validate_file(path)
            if path == ROOT / 'data.json':
                check_snapshot(value)
        except DataError as exc:
            # Do not log filenames from untrusted payloads or the payload itself.
            print(f'Data validation failed: {json.dumps(path.relative_to(ROOT).as_posix())}: {exc}', file=sys.stderr)
            failed += 1
    print(f'Published JSON: {len(paths) - failed}/{len(paths)} files valid; no payload content logged.')
    return 1 if failed else 0


if __name__ == '__main__':
    raise SystemExit(main())
