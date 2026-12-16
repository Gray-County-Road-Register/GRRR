"""Offline checks on what is plotted and on incompatible profiles."""
from copy import deepcopy
import json
import unittest

from relative_profile import evaluate
from relative_view import evidence_note, render
from test_relative_profile import fixture


def scenario():
    raw = fixture([0, 0, 1, 2, 1, 0, 0, 0], shift=820.)
    report = evaluate(raw)
    report['eyeRays'] = evaluate(raw, target=3.5)['rays']
    report['eyeTargetFt'] = 3.5
    return report


class ViewerTests(unittest.TestCase):
    def test_only_relative_values_and_matched_scenarios(self):
        r = scenario()
        r['roadLabel'] = '</script><b>test</b>'
        page = render(r, {0: r, 4: r})
        self.assertNotIn('@@', page)
        self.assertNotIn('rawCell', page)
        self.assertIn('&lt;/script&gt;&lt;b&gt;test', page)
        data = page.split('type="application/json">')[1].split('</script>')[0]
        length, allowance, offsets = json.loads(data)
        self.assertAlmostEqual(length, 800)
        self.assertEqual(allowance, 2)
        self.assertEqual(sorted(offsets), ['0', '4'])
        rows, obj, eye = offsets['0']
        self.assertEqual(rows[0][2:], [0, 0])
        self.assertEqual(len(obj), len(eye))
        self.assertEqual(obj[0][3], r['rays'][0]['baseLowFt'])
        self.assertEqual(eye[0][3], r['eyeRays'][0]['baseLowFt'])

    def test_invalid_terrain_or_alternative_fails_closed(self):
        base = scenario()
        for key, val in [('eyeTargetFt', 2), ('eyeRays', []), ('roadId', 'other'),
                         ('rasterSHA256', 'other'), ('lateralOffsetGridM', 2)]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                render(base, {4: {**base, key: val}})
        bad = deepcopy(base)
        del bad['profile'][1]
        with self.assertRaises(ValueError):
            render(bad)
        with self.assertRaises(ValueError):
            render(evaluate(fixture([None, 1, 2, 3, 4])))

    def test_no_stale_observations_on_missing_tiles(self):
        checks = dict(reportSHA256='same', shortPairs=20, observedPairSpacingFt=[29,188],
                      closestLongerPairFt=4453, maximumFt=.41437)
        s = dict(failedTiles=0, tileCount=10, eligiblePairs=12,
                 singleCellZ=dict(supported=12, maximumFt=.4711),
                 bilinearZ=dict(supported=12, maximumFt=.3812))
        samples = dict(reportSHA256='same', summary=s)
        self.assertIn('0.471 ft', evidence_note(checks, samples))
        s['bilinearZ']['supported'] = 11
        with self.assertRaises(ValueError):
            evidence_note(checks, samples)
