"""Two separately pinned road cohorts; raw support only, not visibility."""
import hashlib
import json
import math
import runpy
import sys
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

import numpy as np
import rasterio
from rasterio.io import MemoryFile
from rasterio.transform import from_origin
from pyproj import Transformer, network

ROOT = Path(__file__).resolve().parent
adapter = runpy.run_path(str(ROOT / "terrain-profile.py"))
mask = runpy.run_path(str(ROOT / "terrain-road-mask-pilot.py"))
SOURCE = "63e73019d34efa0476ae83d3"
PIN = "80fce28756bc67e50642e72f46261a20c7e86e7d41e1cd4455de397a1e7430d4"
URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x37y421_KS_StatewideFordGray_2018_A18.tif"
BYTES = 234994123
FROZEN = "47124e745ead7d70f2c25f815907e7b7e50928eabcea4fa0f60df51a65cf98c7"


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def sha(value):
    return hashlib.sha256(value).hexdigest()


SECOND = ("63e73027d34efa0476ae83d9",
          "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x37y418_KS_StatewideFordGray_2018_A18.tif",
          256981704, "a0de67ad2e6962b15334032346c23a36f65a9b3b872f538048e49ce60fec13e9",
          "d04222f6de845dcf5de10111e9c2b50a3dd00e7390b17418d22bcb9c53885f47", 53, 216)
FIRST = (SOURCE, URL, BYTES, PIN, FROZEN, 29, 105)


def select(plan, second=False):
    source, url, size, _, frozen, count, piece_count = SECOND if second else FIRST
    excluded = {r["roadId"] for r in select(plan)} if second else set()
    if plan.get("countyFips") != "20069" or plan.get("status") != "catalog-rectangle-candidates-only":
        raise ValueError("Wrong plan")
    products = [p for p in plan["candidateProducts"] if p["sourceId"] == source]
    if len(products) != 1 or products[0]["downloadURL"] != url or products[0]["sizeInBytes"] != size:
        raise ValueError("Pinned source metadata changed")
    roads = []
    seen = set()
    for road in plan["segments"]:
        if road["roadId"] in seen:
            raise ValueError("Duplicate road")
        seen.add(road["roadId"])
        pieces = road["pieces"]
        if road["roadId"] in excluded or not pieces or not all(q["insideCatalogQuery"] and q["intervals"] and
                                 all(source in i["sourceIds"] for i in q["intervals"])
                                 for q in pieces):
            continue
        for q in pieces:
            cursor = 0
            for i in q["intervals"]:
                if i["start"] != cursor or not cursor < i["end"] <= 1:
                    raise ValueError("Noncontiguous catalog partition")
                cursor = i["end"]
            if cursor != 1:
                raise ValueError("Incomplete catalog partition")
        roads.append({"roadId": road["roadId"], "pieces": [
            {k: q[k] for k in ("vertexIndex", "startLonLat", "endLonLat")} for q in pieces]})
    roads.sort(key=lambda r: r["roadId"])
    if len(roads) != count or sum(len(r["pieces"]) for r in roads) != piece_count or sha(canonical(roads)) != frozen:
        raise ValueError("Frozen road/geometry selection changed; review required")
    return roads


def piece_profile(ds, start, end):
    # Split only if necessary to respect existing adapter's 2 km ceiling.
    length = math.dist(start, end)
    if not math.isfinite(length) or not 0 < length <= 4000:
        raise ValueError("Unexpected piece length")
    n = math.ceil(length / 1999)
    coords = [tuple(a + (b-a)*i/n for a,b in zip(start,end)) for i in range(n+1)]
    parts = []
    for a,b in zip(coords, coords[1:]):
        p = adapter["pixel_profile"](ds,a,b)
        known = math.fsum(i["endM"]-i["startM"] for i in p["intervals"] if i["status"] == "raw-pixels")
        unknown = math.fsum(i["endM"]-i["startM"] for i in p["intervals"] if i["status"] == "unknown")
        if not math.isclose(known+unknown,p["lengthM"],abs_tol=1e-7,rel_tol=0):
            raise ValueError("Support length not conserved")
        parts.append({"endpoints": [a,b], "knownGridM": known, "unknownGridM": unknown, "profile": p})
    if not math.isclose(math.fsum(p["profile"]["lengthM"] for p in parts),length,abs_tol=1e-7,rel_tol=0):
        raise ValueError("Piece length not conserved")
    return {"lengthGridM": length, "knownGridM": math.fsum(p["knownGridM"] for p in parts),
            "unknownGridM": math.fsum(p["unknownGridM"] for p in parts), "parts": parts}


def main(plan_path, out, second=False):
    source, url, size, pin, frozen, _, _ = SECOND if second else FIRST
    network.set_network_enabled(False)
    raw = plan_path.read_bytes()
    plan = json.loads(raw)
    roads = select(plan, second=second)
    out.mkdir(exist_ok=False)
    (out / "selection.json").write_bytes(canonical(roads))
    rows = []
    with tempfile.TemporaryDirectory() as temp:
        tile = Path(temp) / "pinned.tif"
        asset = mask["pilot"]["fetch_asset"](url, tile, mask["CAP"])
        if asset["bytes"] != size or asset["sha256"] != pin:
            raise ValueError("Pinned raster changed")
        with rasterio.open(tile) as ds:
            header = mask["header"](ds)
            op = Transformer.from_crs("EPSG:4326", ds.crs.to_wkt(), always_xy=True, allow_ballpark=False)
            for road in roads:
                pieces = []
                for q in road["pieces"]:
                    start,end = [op.transform(*q[k],errcheck=True) for k in ("startLonLat","endLonLat")]
                    p = piece_profile(ds,start,end)
                    p.update(q)
                    p["pieceSHA256"] = sha(canonical(p))
                    pieces.append(p)
                rows.append({"roadId": road["roadId"], "pieces": pieces,
                             **{k: math.fsum(p[k] for p in pieces) for k in ("lengthGridM","knownGridM","unknownGridM")}})
            result = {"status":"nominal-pinned-raw-pixel-support-only","sourceId":source,"asset":asset,
                      "header":header,"operation":op.description,"operationAccuracyM":op.accuracy,
                      "roads":rows,"selectionSHA256":frozen,"planSHA256":sha(raw),
                      "excludedPriorSelectionSHA256": FROZEN if second else None,
                      "sourceMode": plan.get("sourceMode", "catalog-plan-input"),
                      "retainedArtifactId": plan.get("retainedArtifactId"),
                      "liveCatalogChecked": False if plan.get("sourceMode") == "retained-two-product-subset-not-live" else None,
                      "roadGeometryVerified":False,"verticalDatumVerified":False,
                      "gridToGroundApplied":False,"continuousTerrainVerified":False,
                      "countywideCoverageVerified":False,"visibilityAssessmentAuthorized":False}
    (out / "result.json").write_bytes(canonical(result))
    print(json.dumps({"roads":len(rows),"pieces":sum(len(r["pieces"]) for r in rows),
                      **{k: math.fsum(r[k] for r in rows) for k in ("lengthGridM","knownGridM","unknownGridM")}}))


class SelectionFixtures(unittest.TestCase):
    def setUp(self):
        def piece(ids):
            return {"vertexIndex": 0, "startLonLat": [-100, 38],
                    "endLonLat": [-100, 38.01], "insideCatalogQuery": True,
                    "intervals": [{"start": 0, "end": 1, "sourceIds": ids}]}
        self.plan = {"countyFips": "20069", "status": "catalog-rectangle-candidates-only",
                     "candidateProducts": [{"sourceId": k, "downloadURL": k, "sizeInBytes": 1}
                                           for k in ("a", "b")],
                     "segments": [{"roadId": "shared", "pieces": [piece(["a", "b"])]},
                                  {"roadId": "next", "pieces": [piece(["b"])]}]}
        def config(k, road):
            q = self.plan["segments"][road]
            selected = [{"roadId": q["roadId"], "pieces": [
                {key: q["pieces"][0][key] for key in ("vertexIndex", "startLonLat", "endLonLat")}]}]
            return (k, k, 1, "pin", sha(canonical(selected)), 1, 1)
        p = patch.dict(globals(), {"FIRST": config("a", 0), "SECOND": config("b", 1)})
        p.start()
        self.addCleanup(p.stop)

    def test_shared_road_excluded_from_second(self):
        self.assertEqual([r["roadId"] for r in select(self.plan)], ["shared"])
        self.assertEqual([r["roadId"] for r in select(self.plan, second=True)], ["next"])

    def test_changed_prior_geometry_rejects_second(self):
        self.plan["segments"][0]["pieces"][0]["endLonLat"] = [-100, 38.02]
        with self.assertRaisesRegex(ValueError, "Frozen"):
            select(self.plan, second=True)

    def test_changed_second_source_size_rejected(self):
        self.plan["candidateProducts"][1]["sizeInBytes"] = 2
        with self.assertRaisesRegex(ValueError, "metadata changed"):
            select(self.plan, second=True)

    def test_second_interval_gap_rejected(self):
        self.plan["segments"][1]["pieces"][0]["intervals"][0]["start"] = 0.1
        with self.assertRaisesRegex(ValueError, "Noncontiguous"):
            select(self.plan, second=True)


class Fixtures(unittest.TestCase):
    def check(self, values, a, b):
        with MemoryFile() as mf:
            arr = np.array(values,dtype="float32")
            with mf.open(driver="GTiff",width=arr.shape[1],height=arr.shape[0],count=1,
                         dtype="float32",crs="EPSG:26914",transform=from_origin(0,arr.shape[0],1,1),nodata=-9999) as ds:
                ds.write(arr,1)
                return piece_profile(ds,a,b)
    def test_mask(self):
        p=self.check([[1,-9999,3]],(.5,.5),(2.5,.5))
        self.assertGreater(p["unknownGridM"],0)
        self.assertAlmostEqual(p["knownGridM"]+p["unknownGridM"],2)
    def test_edge(self):
        p=self.check([[1,2]],(.2,0),(1.8,0))
        self.assertAlmostEqual(p["knownGridM"],0)
    def test_split(self):
        p=self.check([[1]*2002],(.5,.5),(2001.5,.5))
        self.assertEqual(len(p["parts"]),2)
        self.assertAlmostEqual(p["knownGridM"],2001)
    def test_zero(self):
        with self.assertRaises(ValueError):
            self.check([[1]],(.5,.5),(.5,.5))


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        unittest.main(argv=[sys.argv[0]])
    elif len(sys.argv) == 4 and sys.argv[3] == "--second":
        main(Path(sys.argv[1]),Path(sys.argv[2]),second=True)
    elif len(sys.argv) == 3:
        main(Path(sys.argv[1]),Path(sys.argv[2]))
    else:
        raise SystemExit("Expected PLAN OUTPUT [--second] or --test")
