"""Offline tests. No network or raster dependencies required."""
import math
import unittest

from relative_corridor import ENDS, OFFSETS, endpoints, local_pair, sample_pixel, single_profile


def fixture():
    length = math.dist(*endpoints(2))
    return {"lengthM": length, "horizontalCRS": "EPSG:26914",
            "intervals": [{"startM": 0.0, "endM": 5.0, "status": "raw-pixels",
                           "rawCellMinZ": -1.0, "rawCellMaxZ": 0.0, "touchedCellCount": 2},
                          {"startM": 5.0, "endM": length, "status": "unknown",
                           "rawCellMinZ": None, "rawCellMaxZ": None, "touchedCellCount": 3}]}


class CorridorTests(unittest.TestCase):
    def test_frozen_geometry_and_signed_perpendicular_translation(self):
        self.assertEqual(endpoints(0), ENDS)
        self.assertEqual(OFFSETS, (-4, -2, 0, 2, 4))
        length = math.dist(*ENDS)
        dx, dy = ((v-u)/length for u, v in zip(*ENDS))
        for offset in OFFSETS:
            pair = endpoints(offset)
            self.assertAlmostEqual(math.dist(*pair), length, places=8)
            for (x, y), (u, v) in zip(ENDS, pair):
                self.assertAlmostEqual((u-x)*dx + (v-y)*dy, 0, places=8)
                self.assertAlmostEqual((v-y)*dx - (u-x)*dy, offset, places=8)
        for invalid in (True, 1, 2.1, -6, math.nan):
            with self.assertRaises(ValueError):
                endpoints(invalid)

    def test_cells_and_masked_intervals_remain_separate(self):
        raw = fixture()
        record = single_profile(raw, 2)
        self.assertEqual(record["intervalCount"], 2)
        self.assertEqual(record["supportGridM"], {"a-only": 5, "neither": raw["lengthM"]-5})
        self.assertEqual(record["spans"][0]["a"]["rawCellMaxZ"], 0)
        self.assertIsNone(record["spans"][1]["a"]["rawCellMaxZ"])
        self.assertFalse(record["sourceBExamined"])
        self.assertFalse(record["mosaicCreated"])
        self.assertFalse(record["visibilityAssessmentAuthorized"])

    def test_no_gaps_invalid_bounds_or_mask_filling(self):
        for index, key, value in ((0, "startM", 0.1), (1, "startM", 4.9), (1, "endM", 20),
                                  (0, "rawCellMaxZ", float("inf")), (0, "rawCellMinZ", 1),
                                  (1, "rawCellMinZ", 0), (0, "status", "unknown")):
            raw = fixture()
            raw["intervals"][index][key] = value
            with self.assertRaises(ValueError):
                single_profile(raw, 2)

    def test_centerline_requires_exact_replay(self):
        with self.assertRaisesRegex(ValueError, "differs from the #71"):
            single_profile(fixture(), 0)


class PairTests(unittest.TestCase):
    @staticmethod
    def read(row, col):
        return {"status": "valid", "value": 2.0*col + 4.0*row}

    def test_center_indexing_and_containing_cell(self):
        sample = sample_pixel(1.25, .75, self.read)
        self.assertEqual(sample["singleCellZ"], 2)
        self.assertEqual(sample["bilinearZ"], 2.5)
        self.assertEqual([n["weight"] for n in sample["neighbors"]],
                         [.1875, .5625, .0625, .1875])

    def test_missing_zero_weight_neighbor_suppresses_interpolation(self):
        for status in ("outside", "masked-or-nonfinite"):
            def read(r, c):
                return self.read(r, c) if r == c == 0 else {"status": status, "value": None}
            result = sample_pixel(.5, .5, read)
            self.assertEqual(result["singleCellZ"], 0)
            self.assertIsNone(result["bilinearZ"])
            self.assertIsNone(sample_pixel(1.5, 1.5, read)["singleCellZ"])

    def test_signed_pair_difference_and_null_propagation(self):
        pixel = lambda x, y: (.5, .5 if y < 4205220 else 1.5)
        result = local_pair(pixel, self.read)
        self.assertAlmostEqual(result["givenDeltaM"], -.2320)
        self.assertAlmostEqual(result["comparison"]["publishedDEMZM"]["errorM"], .0448)
        self.assertAlmostEqual(result["comparison"]["bilinearZ"]["errorM"], 4.232)
        self.assertFalse(result["localAccuracyVerified"])
        missing = local_pair(pixel, lambda r, c: self.read(r, c) if r == 0
                             else {"status": "outside", "value": None})
        for key in ("bilinearZ", "singleCellZ"):
            self.assertEqual(missing["comparison"][key], {"deltaM": None, "errorM": None})


if __name__ == "__main__":
    unittest.main()
