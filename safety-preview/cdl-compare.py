"""Compare a separately acquired official candidate to the verified mirror pilot.

Equality applies only to this exact window and raw class bytes. A matching
candidate is NOT proof of independent source provenance or national identity.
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

BOUNDS = (-389635., 1625765., -388625., 1626775.)
RES = 10
EXPECTED = "4de16152de1be2cd81659d9a42c3b12cc47d2aa5ffb9dd62ec8039d1a6bb1551"
SNAPSHOT = "G6Z185YW9BGGQ57GATH0"
MAX_BYTES = 128 * 1024**2


def compare(ds, bounds=BOUNDS, expected=EXPECTED):
    if (ds.driver != "GTiff" or ds.count != 1 or ds.dtypes != ("uint8",)
            or ds.crs != CRS.from_epsg(5070) or ds.nodata not in (None, 0)
            or ds.width > 10000 or ds.height > 10000
            or ds.width * ds.height > 50_000_000):
        raise ValueError("Not a bounded native-class candidate")
    t = ds.transform
    if not all(math.isfinite(v) for v in tuple(t)) or (t.a,t.b,t.d,t.e)!=(10,0,0,-10):
        raise ValueError("Wrong grid orientation or resolution")
    x0,y0,x1,y1=bounds
    vals=((x0-t.c)/RES,(t.f-y1)/RES,(x1-x0)/RES,(y1-y0)/RES)
    if not all(math.isfinite(v) and abs(v-round(v)) <= 1e-8 for v in vals):
        raise ValueError("Candidate is not aligned to exact pilot lattice")
    col,row,w,h=map(round,vals)
    if not (0<=col<col+w<=ds.width and 0<=row<row+h<=ds.height and w*h<=10201):
        raise ValueError("Incomplete or oversized comparison window")
    a=ds.read(1,window=Window(col,row,w,h),masked=True)
    if a.shape!=(h,w) or np.ma.getmaskarray(a).any() or np.any((a.data==0)|(a.data==81)):
        raise ValueError("Masked or unknown cells cannot match the fully classified pilot")
    digest=hashlib.sha256(a.data.tobytes(order="C")).hexdigest()
    return {"status":"exact-window-match" if digest==expected else "pixel-mismatch",
            "matchesExpectedRawBytes":digest==expected,"pixelBytesSHA256":digest,
            "expectedPixelBytesSHA256":expected,"referenceSnapshot":SNAPSHOT,
            "bounds":list(bounds),"shape":[h,w],"pixelCount":w*h,
            "independentSourceProvenanceVerified":False,
            "upstreamRevisionVerified":False,"countyCoverageVerified":False,
            "cropHeightObserved":False}


def digest_file(path):
    h=hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda:f.read(1024**2),b""):
            h.update(chunk)
    return h.hexdigest()


def compare_file(path):
    path=path.resolve(strict=True)
    if not path.is_file() or not 0<path.stat().st_size<=MAX_BYTES:
        raise ValueError("Candidate exceeds bounded input size")
    before=digest_file(path)
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"):
        with rasterio.open(path) as ds:
            result=compare(ds)
    if digest_file(path)!=before:
        raise ValueError("Candidate changed during comparison")
    result["candidateFileSHA256"]=before
    result["candidateBytes"]=path.stat().st_size
    return result


class Tests(unittest.TestCase):
    def fixture(self, data, bounds=(10,0,30,20), x=0, res=10, crs="EPSG:5070", mask=None):
        a=np.asarray(data,dtype="uint8")
        with MemoryFile() as f:
            with f.open(driver="GTiff",width=a.shape[1],height=a.shape[0],count=1,
                        dtype="uint8",crs=crs,nodata=0,
                        transform=from_origin(x,a.shape[0]*res,res,res)) as ds:
                ds.write(a,1)
                if mask is not None:
                    ds.write_mask(np.asarray(mask,dtype="uint8"))
                expected=hashlib.sha256(bytes([1,4,24,5])).hexdigest()
                return compare(ds,bounds,expected)

    def test_exact_subwindow(self):
        r=self.fixture([[7,1,4],[8,24,5]])
        self.assertTrue(r["matchesExpectedRawBytes"])
        self.assertFalse(r["independentSourceProvenanceVerified"])

    def test_same_histogram_wrong_order(self):
        r=self.fixture([[7,4,1],[8,24,5]])
        self.assertEqual(r["status"],"pixel-mismatch")

    def test_shifted_lattice(self):
        with self.assertRaises(ValueError):
            self.fixture([[7,1,4],[8,24,5]],x=5)

    def test_incomplete(self):
        with self.assertRaises(ValueError):
            self.fixture([[7,1,4],[8,24,5]],bounds=(10,0,40,20))

    def test_resampled_or_wrong_crs(self):
        for kw in ({"res":30},{"crs":"EPSG:3857"}):
            with self.assertRaises(ValueError):
                self.fixture([[7,1,4],[8,24,5]],**kw)

    def test_unknown_or_masked(self):
        for data in ([[7,0,4],[8,24,5]],[[7,81,4],[8,24,5]]):
            with self.assertRaises(ValueError):
                self.fixture(data)
        with self.assertRaises(ValueError):
            self.fixture([[7,1,4],[8,24,5]],mask=[[255,0,255],[255,255,255]])


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--test",action="store_true")
    p.add_argument("--input",type=Path)
    args=p.parse_args()
    if args.test and not args.input:
        unittest.main(argv=["cdl-compare.py"],verbosity=2)
    elif args.input and not args.test:
        result=compare_file(args.input)
        print(json.dumps(result,indent=2,allow_nan=False))
        if not result["matchesExpectedRawBytes"]:
            raise SystemExit(1)
    else:
        p.error("Use --test or --input FILE")
