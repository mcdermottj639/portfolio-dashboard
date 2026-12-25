"""Synthetic regressions for the offline publication gate; no owner records."""
import base64
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

SPEC = importlib.util.spec_from_file_location('validate_data', Path(__file__).resolve().parents[1] / 'scripts/validate-data.py')
VALIDATOR = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(VALIDATOR)


class DataValidationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.path = self.root / 'data.json'

    def tearDown(self):
        self.temp.cleanup()

    def check(self, raw):
        self.path.write_bytes(raw if isinstance(raw, bytes) else raw.encode())
        VALIDATOR.validate_file(self.path)

    def test_object_and_array(self):
        for raw in ['{"v":1,"unknown":null}', '[{"v":0}]', '{}', '[]']:
            with self.subTest(raw=raw):
                self.check(raw)

    def test_unicode_and_encrypted_text_are_opaque(self):
        self.check(json.dumps({'note': 'café', 'encrypted': 'opaque-not-decrypted'}))

    def test_duplicate_keys_rejected_at_any_depth(self):
        for raw in ['{"a":1,"a":2}', '{"a":[{"v":1,"v":2}]}', '{"a":1,"\\u0061":2}']:
            with self.subTest(raw=raw), self.assertRaises(VALIDATOR.DataError):
                self.check(raw)

    def test_same_key_in_separate_objects_allowed(self):
        self.check('[{"v":1},{"v":2}]')

    def test_non_finite_values_rejected(self):
        for raw in ['{"v":NaN}', '{"v":Infinity}', '{"v":-Infinity}', '{"v":1e999}', '{"v":-1e999}']:
            with self.subTest(raw=raw), self.assertRaises(VALIDATOR.DataError):
                self.check(raw)

    def test_integer_form_overflow_rejected(self):
        for sign in ['', '-']:
            with self.subTest(sign=sign), self.assertRaises(VALIDATOR.DataError):
                self.check('{"v":' + sign + '9' * 400 + '}')

    def test_large_but_finite_integer_allowed(self):
        for sign in ['', '-']:
            with self.subTest(sign=sign):
                self.check('{"v":' + sign + '1' + '0' * 308 + '}')

    def test_valid_finite_numbers(self):
        self.check('{"v":[0,-1,1.25,1e10,1e-10]}')

    def test_malformed_json_rejected_without_echo(self):
        with self.assertRaises(VALIDATOR.DataError) as error:
            self.check('{"private-secret-marker": invalid}')
        self.assertNotIn('private-secret-marker', str(error.exception))
        self.assertIn('line 1', str(error.exception))

    def test_duplicate_key_not_echoed(self):
        with self.assertRaises(VALIDATOR.DataError) as error:
            self.check('{"private-secret-marker":1,"private-secret-marker":2}')
        self.assertNotIn('private-secret-marker', str(error.exception))

    def test_bad_encoding(self):
        with self.assertRaises(VALIDATOR.DataError):
            self.check(b'{"v":"\xff"}')

    def test_missing_file(self):
        with self.assertRaises(VALIDATOR.DataError):
            VALIDATOR.validate_file(self.path)

    def test_scalar_roots_rejected(self):
        for raw in ['null', '1', 'true', '"text"']:
            with self.subTest(raw=raw), self.assertRaises(VALIDATOR.DataError):
                self.check(raw)

    def test_default_selection_retains_required_feeds(self):
        selected = VALIDATOR.selected_files(self.root, [])
        self.assertEqual({p.relative_to(self.root).as_posix() for p in selected}, set(VALIDATOR.REQUIRED))

    def test_default_selection_includes_new_nested_feed(self):
        (self.root / 'data/new').mkdir(parents=True)
        (self.root / 'data/new/feed.json').write_text('{}')
        self.assertIn(self.root / 'data/new/feed.json', VALIDATOR.selected_files(self.root, []))

    def test_linked_directory_is_not_silently_skipped(self):
        (self.root / 'data').mkdir()
        target = self.root / 'linked-content'
        target.mkdir()
        (target / 'bad.json').write_text('not-json-private-marker')
        (self.root / 'data/nested').symlink_to(target, target_is_directory=True)
        with self.assertRaises(VALIDATOR.DataError) as error:
            VALIDATOR.selected_files(self.root, [])
        self.assertNotIn('private-marker', str(error.exception))

    def test_dangling_directory_link_is_rejected(self):
        (self.root / 'data').mkdir()
        (self.root / 'data/nested').symlink_to(self.root / 'missing', target_is_directory=True)
        with self.assertRaises(VALIDATOR.DataError):
            VALIDATOR.selected_files(self.root, [])

    def test_linked_data_root_is_rejected(self):
        target = self.root / 'linked-content'
        target.mkdir()
        (self.root / 'data').symlink_to(target, target_is_directory=True)
        with self.assertRaises(VALIDATOR.DataError):
            VALIDATOR.selected_files(self.root, [])

    def test_selected_file_does_not_require_other_feeds(self):
        self.assertEqual(VALIDATOR.selected_files(self.root, ['data/predictions.json']), [self.root / 'data/predictions.json'])

    def test_escape_and_unrelated_paths_rejected(self):
        for name in ['../outside.json', '/tmp/outside.json', 'producer/research.json', 'data/file.txt']:
            with self.subTest(name=name), self.assertRaises(VALIDATOR.DataError):
                VALIDATOR.selected_files(self.root, [name])

    def test_symlink_rejected(self):
        target = self.root / 'target.json'
        target.write_text('{}')
        self.path.symlink_to(target)
        with self.assertRaises(VALIDATOR.DataError):
            VALIDATOR.validate_file(self.path)
        with self.assertRaises(VALIDATOR.DataError):
            VALIDATOR.selected_files(self.root, ['data.json'])



class SnapshotWrappingTests(unittest.TestCase):
    """data.json is public only as the encrypted snapshot, in one of its two forms. Nothing here is decrypted."""

    def setUp(self):
        sealed = {'iter': 150000, **{key: base64.b64encode(bytes(size)).decode() for key, size in [('salt', 16), ('iv', 12), ('ct', 64)]}}
        self.text = {'enc': 1, 'v': 1, **sealed}
        self.gzip = {'enc': 1, 'v': 2, 'zip': 'gzip', **sealed}

    def test_both_forms_are_accepted(self):
        for doc in (self.text, self.gzip):
            VALIDATOR.check_snapshot(doc)

    def test_anything_else_is_refused(self):
        without = {key: value for key, value in self.text.items() if key != 'ct'}
        for doc in ({}, [], {'generatedAt': 'made up', 'main': {'positions': []}}, without, {**self.text, 'positions': []},
                    {**self.gzip, 'positions': []}, {**self.text, 'zip': 'gzip'}, {**self.gzip, 'v': 1}, {**self.gzip, 'zip': 'br'},
                    {**self.gzip, 'v': 3}, {**self.text, 'v': 2}, {**self.text, 'enc': True}, {**self.text, 'iter': 1},
                    {**self.text, 'salt': 'AAAA'}, {**self.text, 'iv': None}, {**self.gzip, 'ct': 'not base64!'}, {**self.gzip, 'ct': 'AAAA'}):
            with self.subTest(doc=str(doc)[:60]), self.assertRaises(VALIDATOR.DataError):
                VALIDATOR.check_snapshot(doc)

    def test_command_refuses_a_readable_snapshot_without_showing_it(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            for doc, code in ((self.text, 0), (self.gzip, 0), ({'main': {'note': 'private-marker'}}, 1)):
                (root / 'data.json').write_text(json.dumps(doc))
                out = io.StringIO()
                with mock.patch.object(VALIDATOR, 'ROOT', root), contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                    self.assertEqual(VALIDATOR.main(['data.json']), code)
                self.assertNotIn('private-marker', out.getvalue())


class AccountIndependenceTests(unittest.TestCase):
    """Owner rule 2026-11-30 (rules v2.8.3): Apex and Agentic research are independent."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / 'apex-targets.json'

    def tearDown(self):
        self.temp.cleanup()

    def doc(self, version, why, lst='vetoed'):
        return {'rulesVersion': version, 'targets': [], lst: [{'sym': 'ZZZ', 'why': why, 'source': 'synthetic'}]}

    def check(self, doc):
        self.path.write_text(json.dumps(doc))
        VALIDATOR.validate_file(self.path)

    def test_cross_account_veto_rejected_from_v283(self):
        for version in ('v2.8.3', 'v2.9', 'v3'):
            for why in ('held >= $250 in 3900', 'Agentic holds it', 'combined cap with 3900', 'duplicates the agentic book'):
                for lst in ('vetoed', 'dropped', 'removed', 'blockedByCap'):
                    with self.subTest(version=version, why=why, lst=lst), self.assertRaises(VALIDATOR.DataError):
                        self.check(self.doc(version, why, lst))

    def test_own_account_rejections_still_allowed(self):
        for why in ('price under SMA200', 'R/R at entry 1.2 < 1.5', 'theme cap: tech at 40%', 'IREN owner-managed core',
                    'earnings in 2 trading days'):
            with self.subTest(why=why):
                self.check(self.doc('v2.8.3', why))

    def test_older_rules_versions_keep_their_history(self):
        self.check(self.doc('v2.8.2', 'held >= $250 in 3900'))

    def test_error_names_no_payload(self):
        with self.assertRaises(VALIDATOR.DataError) as ctx:
            self.check(self.doc('v2.8.3', 'held >= $250 in 3900 SECRETSYM'))
        self.assertNotIn('SECRETSYM', str(ctx.exception))

class FrozenControlsTests(unittest.TestCase):
    def ledger(self, **changes):
        row = dict(gate='live-pick', sym='SYN', source='live', composite=8, entryRule='open', status='pending')
        cohort = dict(asOf='2026-11-30T07:52:00-05:00', rulesVersion='paper', liveRulesVersion='v2',
                      liveIncluded=True, liveStatus='added-late', liveAddedAt='2026-12-01T08:03:00-05:00',
                      picks=[row, dict(row, gate='live-rr', sym='TEST')])
        return {'shadow': {'cohorts': [dict(cohort, **changes)]}}

    def test_grading_and_reordering_are_allowed(self):
        current = self.ledger()
        picks = current['shadow']['cohorts'][0]['picks']
        picks.reverse()
        picks[0].update(entryPx=17, entryDate='2026-12-01', status='entered')
        VALIDATOR.preserve_controls(self.ledger(), current)

    def test_unmerged_capture_survives_even_if_main_was_pending(self):
        pending = self.ledger(picks=[], liveIncluded=False, liveStatus='pending', liveAddedAt=None)
        missing = self.ledger(picks=[], liveIncluded=False, liveStatus='missing', liveAddedAt=None)
        VALIDATOR.preserve_controls(pending, missing)
        VALIDATOR.preserve_controls(pending, self.ledger())
        with self.assertRaises(VALIDATOR.DataError):
            VALIDATOR.preserve_controls(self.ledger(), missing)

    def test_captured_zero_is_distinct_from_missing(self):
        with self.assertRaises(VALIDATOR.DataError):
            VALIDATOR.preserve_controls(self.ledger(picks=[]), {'shadow': {'cohorts': []}})

    def test_drop_change_or_duplicate_is_rejected(self):
        picks = self.ledger()['shadow']['cohorts'][0]['picks']
        for change in (dict(picks=picks[:1]), dict(picks=picks[1:]), dict(picks=picks + picks),
                       dict(picks=[dict(picks[0], sym='OTHER'), picks[1]]),
                       dict(liveAddedAt=None), dict(liveRulesVersion='different'), dict(liveIncluded=False)):
            with self.subTest(change=change), self.assertRaises(VALIDATOR.DataError):
                VALIDATOR.preserve_controls(self.ledger(), self.ledger(**change))

    def test_bad_structure_or_duplicate_cohort_fails_without_payload(self):
        duplicated = self.ledger()
        duplicated['shadow']['cohorts'] *= 2
        for bad in ([], {'shadow': {'cohorts': None}}, self.ledger(picks=[{'secret': True}]), duplicated):
            with self.assertRaises(VALIDATOR.DataError) as error:
                VALIDATOR.preserve_controls(self.ledger(), bad)
            self.assertNotIn('secret', str(error.exception))


class PerfPublicTests(unittest.TestCase):
    """Public widget file: percent returns only, exact shape, no money-like keys (synthetic)."""

    @staticmethod
    def doc():
        series = lambda: {'ret': {'1W': 1.25, '1M': None, 'YTD': 6.11, '12M': None},
                          'from': {'1W': '2026-12-09', '1M': None, 'YTD': '2026-01-02', '12M': None}}
        return {'schema': 1, 'asOf': '2026-12-16T12:00:00-05:00', 'periods': ['1W', '1M', 'YTD', '12M'],
                'accounts': {'apex': {'label': 'Apex ••0741', **series()}, 'agentic': {'label': 'Agentic ••3900', **series()}},
                'bench': {'SPY': series(), 'QQQ': series()}}

    def write(self, doc):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        path = Path(temp.name) / 'perf-public.json'
        path.write_text(json.dumps(doc, ensure_ascii=False), encoding='utf-8')
        return VALIDATOR.validate_file(path)

    def test_valid_document_passes(self):
        self.write(self.doc())

    def test_money_like_keys_rejected_anywhere(self):
        for key in ('balance', 'equity', 'value', 'qty', '$', 'marketValue', 'cash', 'buyingPower', 'positions', 'shares'):
            for where in ('root', 'account', 'ret'):
                doc = self.doc()
                target = {'root': doc, 'account': doc['accounts']['apex'], 'ret': doc['accounts']['apex']['ret']}[where]
                target[key] = 1
                with self.subTest(key=key, where=where), self.assertRaises(VALIDATOR.DataError):
                    self.write(doc)

    def test_shape_label_and_null_pairing_enforced(self):
        changes = [lambda d: d['bench'].update(DIA=d['bench']['SPY']),
                   lambda d: d['accounts']['apex'].update(label='Apex 123450741'),
                   lambda d: d['accounts'].update(ira=d['accounts']['apex']),
                   lambda d: d['accounts']['apex']['ret'].update(YTD=0) or d['accounts']['apex']['from'].update(YTD=None),
                   lambda d: d['accounts']['apex']['ret'].update(YTD='6%'),
                   lambda d: d.update(periods=['YTD'])]
        for i, change in enumerate(changes):
            doc = self.doc()
            change(doc)
            with self.subTest(case=i), self.assertRaises(VALIDATOR.DataError):
                self.write(doc)


if __name__ == '__main__':
    unittest.main()
