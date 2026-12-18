"""Bounded DEM cell-profile adapter for WP3. No sight-distance or engineering conclusion.

Coordinates are already in the raster's projected horizontal CRS. Output is a
piecewise-constant *pixel model*, not a continuous terrain envelope: vertical
datum, accuracy, interpolation, lane geometry and temporal applicability are
separate gates. Conservative cell inclusion handles edges and corner touches.
"""
import argparse
import json
import math
import os
from importlib.util import find_spec
import unittest
from pathlib import Path

import numpy as np
import rasterio
from rasterio.io import MemoryFile
from rasterio.transform import from_origin
from rasterio.windows import Window

MAX_LENGTH_M = 2000
EPS = 1e-8


def _axis_cells(v):
    n = round(v)
    return (n - 1, n) if abs(v - n) <= EPS else (math.floor(v),)


def _crossings(a, b):
    if a == b:
        return []
    return [(k - a) / (b - a) for k in range(math.floor(min(a, b)) + 1,
                                             math.ceil(max(a, b))) if 0 < (k-a)/(b-a) < 1]


def pixel_profile(ds, start_xy, end_xy):
    """Raw cell min/max by ray interval; unknown if any touched cell is invalid.

    Include both cells along an edge and all four at an exact corner. Endpoint
    touches are included; callers cannot use this as a screened-clear result.
    The uncertainty interval of actual terrain is NOT the raw cell min/max.
    """
    if (ds.count != 1 or not ds.crs or not ds.crs.is_projected
            or ds.crs.linear_units.lower() not in ("metre", "meter")
            or ds.transform.b != 0 or ds.transform.d != 0
            or ds.transform.a <= 0 or ds.transform.e >= 0
            or not all(math.isclose(v, 1, abs_tol=0.01, rel_tol=0) for v in ds.res)):
        raise ValueError("Expected one-band, north-up, 1 m projected DEM")
    if len(start_xy) != 2 or len(end_xy) != 2 or not all(
            math.isfinite(v) for v in (*start_xy, *end_xy)):
        raise ValueError("Invalid projected endpoints")
    length = math.dist(start_xy, end_xy)
    if not 0 < length <= MAX_LENGTH_M:
        raise ValueError("Ray length exceeds pilot bounds or is zero")
    c0, r0 = ~ds.transform * tuple(start_xy)
    c1, r1 = ~ds.transform * tuple(end_xy)
    cuts = sorted(set([0., 1., *_crossings(c0, c1), *_crossings(r0, r1)]))
    # Read once, with a one-cell halo for exact boundary touches. Never use
    # boundless fill (which could turn outside coverage into apparent terrain).
    left = max(0, math.floor(min(c0, c1)) - 1)
    right = min(ds.width, math.floor(max(c0, c1)) + 2)
    top = max(0, math.floor(min(r0, r1)) - 1)
    bottom = min(ds.height, math.floor(max(r0, r1)) + 2)
    data = (ds.read(1, window=Window(left, top, right-left, bottom-top), masked=True)
            if right > left and bottom > top else None)
    mask = np.ma.getmaskarray(data) if data is not None else None

    def cells(t):
        c, r = c0 + t*(c1-c0), r0 + t*(r1-r0)
        return {(row, col) for row in _axis_cells(r) for col in _axis_cells(c)}

    def cell_value(row, col):
        if (data is None or not top <= row < bottom or not left <= col < right
                or mask[row-top, col-left]):
            return None
        v = float(data.data[row-top, col-left])
        return v if math.isfinite(v) else None

    intervals = []
    for a, b in zip(cuts, cuts[1:]):
        touched = cells(a) | cells((a+b)/2) | cells(b)
        values = [cell_value(row, col) for row, col in sorted(touched)]
        known = all(v is not None for v in values)
        intervals.append({"startM": a*length, "endM": b*length,
                          "touchedCellCount": len(values),
                          "rawCellMinZ": min(values) if known else None,
                          "rawCellMaxZ": max(values) if known else None,
                          "status": "raw-pixels" if known else "unknown"})
    return {"lengthM": length, "horizontalCRS": ds.crs.to_string(),
            "intervals": intervals, "verticalDatumVerified": False,
            "continuousTerrainVerified": False, "status": "raw-profile-only"}


# Prefer the locally built accelerator. A broken native installation or a
# calculation error must remain visible rather than silently switching engines.
_engine = os.environ.get("GRRR_TERRAIN_ENGINE", "auto")
if _engine not in {"auto", "python", "rust"}:
    raise ValueError("Unknown GRRR_TERRAIN_ENGINE")
if _engine == "rust" or (_engine == "auto" and find_spec("grrr_terrain") is not None):
    from grrr_terrain import pixel_profile


class ProfileTests(unittest.TestCase):
    def profile(self, data, start, end):
        array = np.asarray(data, dtype="float32")
        with MemoryFile() as mf:
            with mf.open(driver="GTiff", width=array.shape[1], height=array.shape[0],
                         count=1, dtype="float32", crs="EPSG:26914",
                         transform=from_origin(0, array.shape[0], 1, 1),
                         nodata=-9999) as ds:
                ds.write(array, 1)
                return pixel_profile(ds, start, end)

    def test_horizontal_crossing_preserves_peak_and_distance(self):
        p = self.profile([[1, 9, 2]], (.5, .5), (2.5, .5))
        self.assertEqual(len(p["intervals"]), 3)
        self.assertEqual(max(i["rawCellMaxZ"] for i in p["intervals"]), 9)
        self.assertAlmostEqual(p["intervals"][-1]["endM"], 2)
        self.assertFalse(p["continuousTerrainVerified"])

    def test_exact_corner_includes_off_diagonal(self):
        p = self.profile([[1, 7], [8, 2]], (.5, 1.5), (1.5, .5))
        self.assertEqual(len(p["intervals"]), 2)
        self.assertTrue(all(i["rawCellMaxZ"] == 8 for i in p["intervals"]))

    def test_grid_edge_includes_both_sides_and_nodata(self):
        p = self.profile([[1, 1], [-9999, 2]], (.2, 1), (1.8, 1))
        self.assertTrue(any(i["status"] == "unknown" for i in p["intervals"]))
        self.assertIsNone(p["intervals"][0]["rawCellMinZ"])

    def test_outside_is_unknown(self):
        p = self.profile([[3]], (-.5, .5), (.5, .5))
        self.assertTrue(any(i["status"] == "unknown" for i in p["intervals"]))

    def test_reverse_symmetry(self):
        data = [[1, 2, 3]]
        a = self.profile(data, (.2, .5), (2.8, .5))["intervals"]
        b = self.profile(data, (2.8, .5), (.2, .5))["intervals"]
        self.assertEqual([i["rawCellMaxZ"] for i in a],
                         [i["rawCellMaxZ"] for i in reversed(b)])

    def test_invalid_length(self):
        with self.assertRaises(ValueError):
            self.profile([[1]], (.5, .5), (.5, .5))
        with self.assertRaises(ValueError):
            self.profile([[1]], (.5, .5), (2001.5, .5))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--test", action="store_true")
    p.add_argument("--pilot", type=Path)
    args = p.parse_args()
    if args.test:
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(ProfileTests)
        result = unittest.TextTestRunner(verbosity=2).run(suite)
        if not result.wasSuccessful():
            raise SystemExit(1)
    elif args.pilot:
        with rasterio.open(args.pilot) as ds:
            x, y = ds.xy(ds.height//2, ds.width//2)
            profile = pixel_profile(ds, (x-100, y-100), (x+100, y+100))
        rows = profile.pop("intervals")
        known = [i for i in rows if i["status"] == "raw-pixels"]
        profile.update({"testGeometry": "synthetic diagonal through raster center, not a road",
                        "intervalCount": len(rows), "knownIntervalCount": len(known),
                        "minimumRawZ": min((i["rawCellMinZ"] for i in known), default=None),
                        "maximumRawZ": max((i["rawCellMaxZ"] for i in known), default=None)})
        print(json.dumps(profile, indent=2, allow_nan=False))
    else:
        p.error("Use --test or --pilot")


if __name__ == "__main__":
    main()
