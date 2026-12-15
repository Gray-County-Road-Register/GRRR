import json
import unittest

import numpy as np
from terrain_stats import summarize


def window(origin=0, difference=1.0, east=0.0, north=0.0):
    r, c = np.indices((130, 130), dtype=float)
    z = (c - 1) * east - (r - 1) * north
    x, y = origin + c[1:-1, 1:-1] - 1, 1 - r[1:-1, 1:-1]
    a = z[1:-1, 1:-1].copy()
    return {
        "halo": z,
        "standard": a,
        "h0": a - difference,
        "h1": a + 2 * difference,
        "x": x,
        "y": y,
        "e": x + 0.125,
        "n": y,
        "common": np.ones_like(x, dtype=bool),
    }


class TerrainStatsTests(unittest.TestCase):
    def test_common_support_signed_differences_and_horizontal_shift(self):
        w = window()
        w["h0"][0, 0], w["h1"][0, 1] = np.nan, -999999
        w["h0"][0, 1], w["h1"][0, 0] = 1e6, 2e6
        w["common"][0, :2] = False
        s = summarize({"a": w})["pooled"]
        self.assertEqual([s[k] for k in ("supportH0", "supportH1", "common")], [16383, 16383, 16382])
        self.assertEqual(s["H0"]["mean"], 1)
        self.assertEqual(s["H1"]["median"], -2)
        self.assertEqual(s["H1"]["p95Absolute"], 2)
        self.assertEqual(s["H0"]["maxAbsolute"], 1)
        self.assertEqual(s["horizontalShiftMax"], 0.125)
        self.assertEqual(s["horizontalShiftMin"], 0.125)

    def test_window_means_and_pooled_have_distinct_weights(self):
        w = window(128, 4)
        w["h0"][:64] = np.nan
        w["common"][:64] = False
        r = summarize({"a": window(), "b": w})
        self.assertEqual(r["uniqueWindows"], 2)
        self.assertEqual(r["pooled"]["H0"]["mean"], 2)
        self.assertAlmostEqual(r["pooled"]["H0"]["rmse"], np.sqrt(6))
        self.assertEqual(r["equalWindowMeans"]["H0"]["rmse"], 2.5)
        json.dumps(r, allow_nan=False)

    def test_direction_and_flat_relief(self):
        for e, n, direction in [
            (1, 1, "risingEast"),
            (-1, 0, "risingWest"),
            (1, 2, "risingNorth"),
            (0, -1, "risingSouth"),
            (0, 0, "level"),
        ]:
            s = summarize({"w": window(east=e, north=n)})["windows"]["w"]
            self.assertEqual(s["gradient"]["medianEastSlope"], e)
            self.assertEqual(s["gradient"]["medianNorthSlope"], n)
            self.assertEqual(s["strata"]["orientation"][direction]["common"], 16384)
            self.assertEqual(s["strata"]["curvature"]["equal"]["common"], 16384)
            self.assertIsNone(s["strata"]["curvature"]["below"]["H1"])

    def test_unknown_context_keeps_overall_support(self):
        w = window()
        w["halo"][0, 0] = np.nan
        w["halo"][65, 65] = w["standard"][64, 64] = 1
        r = summarize({"w": w})["pooled"]
        self.assertEqual(r["common"], 16384)
        self.assertEqual(r["gradient"]["missing"], 1)
        self.assertEqual(r["strata"]["curvature"]["above"]["common"], 1)
        self.assertEqual(r["strata"]["curvature"]["below"]["common"], 4)
        for rows in r["strata"].values():
            self.assertEqual(sum(row["common"] for row in rows.values()), 16383)

    def test_reject_partial_overlaps_wrong_masks_and_damaged_windows(self):
        for overlap in (0, 127):
            with self.assertRaises(ValueError):
                summarize({"a": window(), "b": window(overlap)})
        for key, value in (
            ("common", False),
            ("common", 1),
            ("h0", np.nan),
            ("x", 5),
            ("e", np.inf),
            ("h1", np.full((128, 128), np.nan)),
            ("halo", np.zeros((130, 129))),
            ("halo", np.ones((130, 130))),
        ):
            with self.subTest(key=key), self.assertRaises(ValueError):
                summarize({"a": dict(window(), **{key: value})})
        w = window()
        w["common"][0, 0] = False
        with self.assertRaises(ValueError):
            summarize({"a": w})


if __name__ == "__main__":
    unittest.main()
