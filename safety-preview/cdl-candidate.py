"""Inspect bounded local CDL GeoTIFF candidates without reprojection or resampling.

A matching grid specification is necessary but not proof of native grid
alignment, year, coverage, source revision, or field-level crop truth.
No network, no crop height inference and no public output.
"""
import argparse
import hashlib
import json
import math
import unittest
from pathlib import Path

import numpy as np
import rasterio
from rasterio.crs import CRS
from rasterio.io import MemoryFile
from rasterio.transform import from_origin
from rasterio.windows import Window

MAX_BYTES = 128 * 1024**2
MAX_PIXELS = 50_000_000
MAX_SIDE = 10_000
BLOCK = 512


def resolution(year):
    if type(year) is not int or not 2008 <= year <= 2025:
        raise ValueError("Unsupported CDL year")
    return 10 if year >= 2024 else 30


def inspect(ds, year, bounds):
    """Bounds must be explicit regional EPSG:5070 pilot/envelope coordinates."""
    res = resolution(year)
    if (ds.driver != "GTiff" or ds.count != 1 or ds.dtypes != ("uint8",)
            or ds.crs != CRS.from_epsg(5070)
            or not 0 < ds.width <= MAX_SIDE or not 0 < ds.height <= MAX_SIDE
            or ds.width * ds.height > MAX_PIXELS):
        raise ValueError("Not a bounded single-band UInt8 Albers CDL candidate")
    t = ds.transform
    if (not all(math.isfinite(v) for v in tuple(t))
            or t.b != 0 or t.d != 0
            or not math.isclose(t.a, res, abs_tol=1e-6, rel_tol=0)
            or not math.isclose(t.e, -res, abs_tol=1e-6, rel_tol=0)):
        raise ValueError("Wrong grid orientation or nominal native pixel size")
    if ds.nodata not in (None, 0):
        raise ValueError("Unexpected CDL nodata code; review metadata")
    if (len(bounds) != 4 or not all(math.isfinite(v) for v in bounds)
            or not bounds[0] < bounds[2] or not bounds[1] < bounds[3]):
        raise ValueError("Invalid requested bounds")
    b = ds.bounds
    if not (b.left <= bounds[0] and b.bottom <= bounds[1]
            and b.right >= bounds[2] and b.top >= bounds[3]):
        raise ValueError("Raster does not contain requested envelope")
    counts = np.zeros(256, dtype=np.int64)
    unknown = 0
    cloud = 0
    for row in range(0, ds.height, BLOCK):
        for col in range(0, ds.width, BLOCK):
            w = Window(col, row, min(BLOCK, ds.width-col), min(BLOCK, ds.height-row))
            a = ds.read(1, window=w, masked=True)
            masked = np.ma.getmaskarray(a)
            cloud += int(np.count_nonzero(~masked & (a.data == 81)))
            invalid = masked | (a.data == 0) | (a.data == 81)
            unknown += int(np.count_nonzero(invalid))
            counts += np.bincount(a.data[~invalid], minlength=256)
    known = int(counts.sum())
    if known + unknown != ds.width * ds.height or not known:
        raise ValueError("No usable classes or inconsistent pixel accounting")
    return {"status": "candidate-grid-inspected", "assertedYear": year,
            "yearVerified": False, "sourceRevisionVerified": False,
            "nativeGridAlignmentVerified": False, "countyCoverageVerified": False,
            "cropHeightObserved": False, "crs": "EPSG:5070",
            "resolutionM": res, "transform": list(t)[:6],
            "rasterBounds": list(b), "requestedEnvelope": list(bounds),
            "width": ds.width, "height": ds.height, "knownPixels": known,
            "unknownPixels": unknown, "cloudNoDataClass81Pixels": cloud,
            "histogramExtent": "entire input rectangle",
            "rawClassCounts": {str(i): int(n) for i, n in enumerate(counts) if n}}


def inspect_file(path, year, bounds):
    path = path.resolve(strict=True)
    if not path.is_file() or not 0 < path.stat().st_size <= MAX_BYTES:
        raise ValueError("Candidate file exceeds bounded inspection size")
    def digest():
        h = hashlib.sha256()
        with path.open("rb") as f:
            for chunk in iter(lambda: f.read(1024**2), b""):
                h.update(chunk)
        return h.hexdigest()
    before = digest()
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"):
        with rasterio.open(path) as ds:
            result = inspect(ds, year, bounds)
    if digest() != before:
        raise ValueError("Candidate changed during inspection")
    result.update({"sha256": before, "bytes": path.stat().st_size,
                   "externalSidecarsUsed": False})
    return result


class Tests(unittest.TestCase):
    def fixture(self, values, year=2025, res=10, crs="EPSG:5070",
                bounds=(0, 0, 20, 20), dtype="uint8", nodata=0, mask=None):
        a = np.asarray(values, dtype=dtype)
        with MemoryFile() as f:
            with f.open(driver="GTiff", width=a.shape[1], height=a.shape[0],
                        count=1, dtype=dtype, crs=crs,
                        transform=from_origin(0, a.shape[0]*res, res, res),
                        nodata=nodata) as ds:
                ds.write(a, 1)
                if mask is not None:
                    ds.write_mask(np.asarray(mask, dtype="uint8"))
                return inspect(ds, year, bounds)

    def test_classes_and_background(self):
        d = self.fixture([[1, 4], [0, 24]])
        self.assertEqual(d["rawClassCounts"], {"1": 1, "4": 1, "24": 1})
        self.assertEqual(d["unknownPixels"], 1)
        self.assertFalse(d["nativeGridAlignmentVerified"])
        self.assertFalse(d["yearVerified"])

    def test_mask_and_background(self):
        d = self.fixture([[1, 4], [0, 24]], mask=[[255, 0], [255, 255]])
        self.assertEqual(d["rawClassCounts"], {"1": 1, "24": 1})
        self.assertEqual(d["unknownPixels"], 2)

    def test_cloud_no_data_is_not_known(self):
        d = self.fixture([[81, 1], [0, 24]])
        self.assertEqual(d["cloudNoDataClass81Pixels"], 1)
        self.assertEqual(d["unknownPixels"], 2)
        self.assertEqual(d["rawClassCounts"], {"1": 1, "24": 1})
        with self.assertRaises(ValueError):
            self.fixture([[81, 81], [0, 0]])

    def test_historical_resolution(self):
        d = self.fixture([[1, 4], [0, 24]], year=2023, res=30)
        self.assertEqual(d["resolutionM"], 30)

    def test_resampled_new_edition_rejected(self):
        with self.assertRaises(ValueError):
            self.fixture([[1, 4], [0, 24]], res=30)

    def test_web_mercator_rejected(self):
        with self.assertRaises(ValueError):
            self.fixture([[1, 4], [0, 24]], crs="EPSG:3857")

    def test_incomplete_envelope_rejected(self):
        with self.assertRaises(ValueError):
            self.fixture([[1, 4], [0, 24]], bounds=(0, 0, 21, 20))

    def test_empty_and_wrong_nodata_rejected(self):
        with self.assertRaises(ValueError):
            self.fixture([[0, 0], [0, 0]])
        with self.assertRaises(ValueError):
            self.fixture([[1, 4], [0, 24]], nodata=255)

    def test_wrong_dtype_and_year_rejected(self):
        with self.assertRaises(ValueError):
            self.fixture([[1, 4], [0, 24]], dtype="float32")
        with self.assertRaises(ValueError):
            self.fixture([[1, 4], [0, 24]], year=2026)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--test", action="store_true")
    p.add_argument("--input", type=Path)
    p.add_argument("--year", type=int)
    p.add_argument("--bounds", nargs=4, type=float, metavar=("MINX", "MINY", "MAXX", "MAXY"))
    a = p.parse_args()
    if a.test and a.input is None:
        unittest.main(argv=["cdl-candidate.py"], verbosity=2)
    elif a.input and a.year is not None and a.bounds and not a.test:
        print(json.dumps(inspect_file(a.input, a.year, a.bounds), indent=2, allow_nan=False))
    else:
        p.error("Use --test or --input FILE --year YEAR --bounds MINX MINY MAXX MAXY")


if __name__ == "__main__":
    main()
