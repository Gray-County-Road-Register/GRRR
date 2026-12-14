"""Read-only, bounded third-party native-grid CDL comparison pilot.
Never treat a mirror's provenance assertions as independently verified USDA data.
"""
import hashlib
import json
import math
import re
import unittest
from datetime import datetime, timezone

import numpy as np

TAG = "10m-2025"
GRID = (-2417815., 3321235., 10., 480509, 316295)
PILOT = (-100.45076, 37.59249)  # public Montezuma town reference, not a road survey
RADIUS_M = 500


def window(x, y, grid=GRID):
    x0, y0, res, width, height = grid
    if not all(math.isfinite(v) for v in (x, y)) or res != 10:
        raise ValueError("Invalid pilot position/grid")
    c0 = math.floor((x-RADIUS_M-x0)/res)
    c1 = math.ceil((x+RADIUS_M-x0)/res)
    r0 = math.floor((y0-y-RADIUS_M)/res)
    r1 = math.ceil((y0-y+RADIUS_M)/res)
    if not (0 <= c0 < c1 <= width and 0 <= r0 < r1 <= height
            and (r1-r0)*(c1-c0) <= 10201):
        raise ValueError("Pilot outside bounded source grid")
    return r0, r1, c0, c1


def summarize(data):
    if data.dtype != np.uint8 or data.ndim != 2 or not 0 < data.size <= 10201:
        raise ValueError("Unexpected categorical payload")
    counts = np.bincount(data.ravel(), minlength=256)
    unknown = int(counts[0]+counts[81])
    if unknown == data.size:
        raise ValueError("No classified pilot cells")
    return {"pixelCount": int(data.size), "unknownPixels": unknown,
            "rawClassCounts": {str(i): int(v) for i,v in enumerate(counts) if v},
            "pixelBytesSHA256": hashlib.sha256(data.tobytes(order="C")).hexdigest()}


SOURCE_URL = "https://www.nass.usda.gov/Research_and_Science/Cropland/Release/datasets/2025_10m_cdls.zip"


def provenance_claim(attrs, index_window):
    """Require the publisher's exact per-year provenance schema, not just a tag."""
    files = attrs.get("source_files")
    claim = files.get("2025") if isinstance(files, dict) else None
    if (not isinstance(claim, dict) or claim.get("source_url") != SOURCE_URL
            or not isinstance(claim.get("zip_sha256"), str)
            or not re.fullmatch(r"[0-9a-f]{64}", claim["zip_sha256"])
            or type(claim.get("zip_size_bytes")) is not int
            or claim["zip_size_bytes"] <= 0):
        raise ValueError("Missing or unexpected 2025 upstream provenance claim")
    shape, offset = claim.get("source_shape"), claim.get("placement_offset")
    if shape != [GRID[4], GRID[3]] or offset != [0, 0]:
        raise ValueError("Unexpected 2025 source placement; inspect revision")
    r0,r1,c0,c1 = index_window
    if not (0 <= r0 < r1 <= shape[0] and 0 <= c0 < c1 <= shape[1]):
        raise ValueError("Pilot outside claimed original raster")
    return {k:claim[k] for k in ("source_url","zip_sha256","zip_size_bytes",
                                  "source_shape","placement_offset")}


def pilot():
    import icechunk
    import zarr
    from pyproj import CRS, Transformer, network
    network.set_network_enabled(False)
    # Regional approximate coordinate used only to choose a window.
    t = Transformer.from_crs(4326, 5070, always_xy=True, allow_ballpark=False)
    x,y = t.transform(*PILOT, errcheck=True)
    r0,r1,c0,c1 = window(x,y)
    storage = icechunk.s3_storage(bucket="chill",
        prefix="usda-cropland-data-layer/v0.1.0.icechunk",
        endpoint_url="https://data.source.coop", region="us-east-1",
        anonymous=True, force_path_style=True)
    repo = icechunk.Repository.open(storage)
    snapshot = repo.lookup_tag(TAG)
    session = repo.readonly_session(snapshot_id=snapshot)
    group = zarr.open_group(session.store, path="10m", mode="r")
    if group.attrs.get("crs") != "EPSG:5070":
        raise ValueError("Unexpected mirror CRS")
    sr = group["spatial_ref"].attrs
    x0,y0,res,w,h = GRID
    if CRS.from_wkt(sr["spatial_ref"]).to_epsg() != 5070 or tuple(
            map(float,sr["GeoTransform"].split())) != (x0,res,0.,y0,0.,-res):
        raise ValueError("Mirror grid changed")
    a = group["crop_type"]
    if a.ndim != 3 or a.shape[1:] != (h,w) or a.shape[0] != 2 or a.dtype != np.dtype("uint8"):
        raise ValueError("Unexpected source array shape")
    years = np.asarray(group["year"][:])
    indices = np.flatnonzero(years == 2025)
    if years.shape != (2,) or len(indices) != 1:
        raise ValueError("Missing unique year")
    if not (np.array_equal(group["x"][c0:c1], x0+(np.arange(c0,c1)+.5)*res)
            and np.array_equal(group["y"][r0:r1], y0-(np.arange(r0,r1)+.5)*res)):
        raise ValueError("Pixel-center mismatch")
    claim = provenance_claim(dict(group.attrs), (r0,r1,c0,c1))
    data = np.asarray(a[int(indices[0]),r0:r1,c0:c1])
    if data.shape != (r1-r0,c1-c0):
        raise ValueError("Incomplete window")
    result = summarize(data)
    result.update(source="https://source.coop/chill/usda-cropland-data-layer/README.md",
        snapshot=str(snapshot), tag=TAG, group="10m", year=2025, crs="EPSG:5070",
        resolutionM=10, indexWindow=[r0,r1,c0,c1],
        bounds=[x0+c0*res,y0-r1*res,x0+c1*res,y0-r0*res],
        retrievedAt=datetime.now(timezone.utc).isoformat(),
        upstreamPixelIdentityVerified=False, sourceRevisionVerified=False,
        countyCoverageVerified=False, cropHeightObserved=False,
        status="third-party-comparison-pilot-only")
    # Capture claimed provenance, not a verification of the national source.
    result["mirrorProvenanceClaims"] = claim
    return result


class Tests(unittest.TestCase):
    def test_bounded_window(self):
        r0,r1,c0,c1=window(-400000.,1600000.)
        self.assertLessEqual((r1-r0)*(c1-c0),10201)

    def test_reject_outside(self):
        with self.assertRaises(ValueError):
            window(1e9,1e9)

    def test_unknown_and_hash(self):
        d=summarize(np.array([[0,81],[1,4]],dtype="uint8"))
        self.assertEqual(d["unknownPixels"],2)
        self.assertEqual(d["pixelCount"],4)
        self.assertEqual(d["rawClassCounts"]["81"],1)

    def test_claim_required_and_placement_checked(self):
        claim = {"source_url":SOURCE_URL,"zip_sha256":"a"*64,
                 "zip_size_bytes":1,"source_shape":[GRID[4],GRID[3]],
                 "placement_offset":[0,0]}
        attrs = {"source_files":{"2025":claim}}
        self.assertEqual(provenance_claim(attrs,(0,1,0,1)),claim)
        for bad in ({}, {"source_files":{"2025":dict(claim,zip_sha256="bad")}},
                    {"source_files":{"2025":dict(claim,placement_offset=[1,0])}}):
            with self.assertRaises(ValueError):
                provenance_claim(bad,(0,1,0,1))

    def test_reject_empty_and_float(self):
        for a in (np.zeros((2,2),dtype="uint8"),np.ones((2,2),dtype=float)):
            with self.assertRaises(ValueError):
                summarize(a)


if __name__=="__main__":
    import sys
    if sys.argv[1:]==["--test"]:
        unittest.main(argv=[sys.argv[0]],verbosity=2)
    elif sys.argv[1:]==["--pilot"]:
        print(json.dumps(pilot(),indent=2,allow_nan=False))
    else:
        raise SystemExit("Use --test or --pilot")
