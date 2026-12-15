"""Offline terrain selection checks. Supply synthetic standard data only."""

import json
import unittest

import numpy as np
from rasterio.io import MemoryFile
from rasterio.transform import from_origin
from terrain_selection import scores, select_windows


class Offset:
    def __init__(self, dx=0.0, dy=0.0):
        self.dx, self.dy = dx, dy

    def transform(self, x, y, errcheck):
        if not errcheck:
            raise AssertionError("Transform errors must be visible")
        return x + self.dx, y + self.dy


def choose(z, *, tiles=None, excluded=(), op=None):
    # Two anchored interior cores on standard grid, top-left offsets (128,128)
    # and (128,256). Standard tile extends 1 m past their south and east edges.
    with (
        MemoryFile() as mem,
        mem.open(
            driver="GTiff",
            height=z.shape[0],
            width=z.shape[1],
            count=1,
            dtype="float32",
            transform=from_origin(0, 500, 1, 1),
            nodata=-999999,
        ) as ds,
    ):
        ds.write(z.astype("float32"), 1)
        return select_windows(
            ds, tiles if tiles is not None else {"a": (0, 0, 500, 500)}, excluded, op or Offset()
        )


class SelectionTests(unittest.TestCase):
    def test_direction_and_slope_on_exact_plane(self):
        y, x = np.indices((130, 130))
        r = scores(3 * x - 4 * y)
        self.assertEqual(
            [r["medianEastSlope"], r["medianNorthSlope"], r["medianSlope"]], [3.0, 4.0, 5.0]
        )
        self.assertIsNone(r["ridgeScore"])
        self.assertIsNone(r["ridgeAxis"])

    def test_positive_proxy_and_axis_tie(self):
        patch = np.zeros((130, 130))
        patch[60, 61] = 3.5
        patch[61, 60] = 3.5
        r = scores(patch, 128, 256)
        self.assertEqual(
            [r["ridgeScore"], r["ridgeRow"], r["ridgeCol"], r["ridgeAxis"]], [3.5, 187, 316, "east"]
        )
        # Each end of the north-south line is 25 m away and inside the core.
        patch[60, 61] = patch[61, 60] = 0
        patch[40, 2] = 3
        patch[15, 2], patch[65, 2] = 1, 2
        self.assertEqual(scores(patch)["ridgeAxis"], "north")
        self.assertEqual(scores(patch)["ridgeScore"], 1.5)

    def test_invalid_diagonal_neighbor_stops_scoring(self):
        for v in (np.nan, np.inf, -999999, np.ma.masked):
            patch = np.ma.zeros((130, 130))
            patch[129, 0] = v
            self.assertIsNone(scores(patch))
        with self.assertRaises(ValueError):
            scores(np.ones((128, 128)))

    def test_flat_ties_have_one_winner_and_no_ridge(self):
        r = choose(np.ones((257, 385)))
        self.assertEqual(r["counts"]["completeCores"], 6)
        self.assertEqual(r["counts"]["missingHalo"], 4)
        self.assertEqual(r["counts"]["eligible"], 2)
        self.assertEqual(r["uniqueSelectedWindows"], 1)
        self.assertEqual(r["selected"]["lowSlope"]["bounds"], [128, 244, 256, 372])
        self.assertEqual(r["selected"]["highSlope"]["col"], 128)
        self.assertIsNone(r["selected"]["ridge"])
        json.dumps(r, allow_nan=False)

    def test_slope_selection_and_excluded_rectangles(self):
        z = np.zeros((257, 385))
        z[:, 256:] = np.arange(129) * 0.125
        r = choose(z)
        self.assertEqual(
            (r["selected"]["lowSlope"]["col"], r["selected"]["highSlope"]["col"]), (128, 256)
        )
        r = choose(z, excluded=[(255.5, 255, 256, 256)])
        self.assertEqual(r["counts"]["excludedOverlap"], 1)
        self.assertEqual(r["selected"]["lowSlope"]["col"], 256)
        z[127, 127] = -999999
        self.assertEqual(choose(z)["counts"]["incompleteGradient"], 1)

    def test_both_tile_margins_are_mandatory(self):
        z = np.ones((257, 385))
        tiles = {"a": (123, 239, 389, 377)}
        self.assertEqual(choose(z, tiles=tiles)["counts"]["eligible"], 2)
        r = choose(z, tiles=tiles, op=Offset(dx=0.1))
        self.assertEqual(r["counts"]["outsideH1Margin"], 1)
        self.assertEqual(r["selected"]["highSlope"]["col"], 128)
        r = choose(z, tiles={"a": (123.1, 239, 390, 377)}, op=Offset(dx=0.1))
        self.assertEqual(r["counts"]["noUniqueH0Tile"], 1)
        with self.assertRaises(ValueError):
            choose(z, tiles={"a": tiles["a"], "b": tiles["a"]})
        with self.assertRaises(ValueError):
            choose(z, op=Offset(dx=np.nan))

    def test_ridge_tie_uses_global_pixel_order(self):
        z = np.zeros((257, 385))
        z[220, 188] = z[180, 332] = 5.0
        r = choose(z)
        self.assertEqual(r["selected"]["ridge"]["ridgeCol"], 332)
        self.assertEqual(r["selected"]["ridge"]["ridgeRow"], 180)
        self.assertEqual(r["uniqueSelectedWindows"], 2)

    def test_unavailable_and_corrupt_inputs(self):
        z = np.zeros((257, 385))
        for tile in ((99, 220, 101, 222), (8, 8, 7, 7), (0, 0, np.nan, 500)):
            with self.assertRaises(ValueError):
                choose(z, tiles={"a": tile})
        with self.assertRaises(ValueError):
            choose(z[:-1])
        with self.assertRaises(ValueError):
            choose(z, excluded=[(0, 0, 400, 400)])


if __name__ == "__main__":
    unittest.main()
