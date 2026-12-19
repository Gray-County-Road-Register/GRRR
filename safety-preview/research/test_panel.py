import unittest
from unittest.mock import patch

import numpy as np

from panel import annual_rows, classify, lines_index, analyze, uncertainty


class Identity:
    accuracy = 2

    def transform(self, x, y, **kwargs):
        return x, y


class Bounds(unittest.TestCase):
    def test_single_and_boundary_ties(self):
        for d, expected in [(175, "singleInside"), (176, "singleBoundary"),
                            (325, "singleBoundary"), (325.01, "outside")]:
            self.assertEqual(classify(np.array([d]), 250, 75)[0], expected)

    def test_overlap_is_one_ambiguous_event(self):
        label, lo, hi = classify(np.array([10, 300, 400]), 250, 75)
        self.assertEqual((label, list(lo), list(hi)), ("multiple", [0], [0, 1]))

    def test_larger_allowance_only_widens_bounds(self):
        d = np.arange(500)
        _, a, b = classify(d, 250, 75)
        _, c, e = classify(d, 250, 125)
        self.assertTrue(set(c) < set(a) and set(b) < set(e))

    def test_invalid_input(self):
        for d in [-1, np.nan, np.inf]:
            with self.assertRaises(ValueError):
                classify(np.array([d]), 250, 75)

    def test_multipart_and_duplicate_vertices(self):
        dist = lines_index([{"parts": [[[0, 0], [0, 0], [2, 0]], [[1, 2], [1, 4]]]},
                            {"parts": [[[1, 5], [1, 6]]]}], Identity())
        np.testing.assert_allclose(dist(np.array([1, 3])), [0, 2])
        np.testing.assert_allclose(dist(np.array([1, -1])), [1, 6])

    def test_projection_allowances(self):
        _, budget = uncertainty(Identity(), np.array([[0., 0.]]))
        self.assertEqual(budget[0], 1 + 2 * Identity.accuracy)

    @patch("panel.operation", return_value=(Identity(), {}))
    def test_zero_nearby_is_not_a_missing_year_or_a_duplicate(self, _):
        point = dict(year=2023, lat=0, lng=0, severity="fatal")
        rel = dict(asOf="2025-01-01", crashes=[point, point, dict(point, year=2025)],
                   total=3, missing=0, outside=0)
        summary, bounds = analyze(dict(release=rel, source={}, nodes=[dict(xy=[0, 0]),
                                  dict(xy=[500, 0])], segments=[{"parts": [[[0, 0], [1, 1]]]}]))
        self.assertEqual(bounds["junction"][0].tolist(), [[2, 2], [0, 0]])
        self.assertEqual(summary["years"][0]["junctions"]["zeroPossible"], 1)
        self.assertIsNone(annual_rows(rel)[1]["mapped"])
        self.assertNotIn("junctions", summary["years"][1])
        self.assertEqual(summary["years"][2]["coverage"], "partial")
        self.assertEqual(summary["additionalUncertaintyM"]["0"]["junction"]["singleInside"], 3)


if __name__ == "__main__":
    unittest.main()
