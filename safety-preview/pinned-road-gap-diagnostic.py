"""Adjacent-tile raw support diagnostic; no mosaicking or elevation qualification."""
import hashlib
import json
import math
import runpy
import sys
import tempfile
import unittest
from pathlib import Path

import rasterio
from rasterio.crs import CRS
from rasterio.io import MemoryFile
from rasterio.transform import from_origin
import numpy as np
from pyproj import network

ROOT = Path(__file__).resolve().parent
batch = runpy.run_path(str(ROOT / "pinned-tile-road-batch.py"))
SOURCE = "63e73002d34efa0476ae83c9"
URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x38y418_KS_StatewideFordGray_2018_A18.tif"
SIZE = 255081340
# First acquisition: exact-head run 49839468689, verified archive 17018243505.
PINNED_SHA256 = "e7b6e94ba9609296dcc5ad52f4bd69f60d6c9bbde84d991574230905afe7d283"
PRIOR_RESULT_SHA256 = "46ab7bb7d81dda83c1125c2ef18f52b5185914bba62d9a17f2b53eca2213b85c"
PIN_EVIDENCE = {"runId": 49839468689, "artifactId": 17018243505,
                "artifactSHA256": "6b0574ab55fedbe6d3b1c5948016bb4fdb081048463547fb33c34a3e4ffd9d23"}
CATALOG = {"artifactId": 17004256154, "runId": 49803674977,
           "artifactSHA256": "d4fc6f2a9444be9530456298430d197d9105a0114b7d6311a885aad09020ccda",
           "retrievedAt": "2026-12-16T13:06:49.019Z"}
EPS = 1e-7


def partition(intervals, length):
    if not math.isfinite(length) or length <= 0 or not intervals:
        raise ValueError("Invalid profile length")
    cursor = 0.
    for i in intervals:
        a, b = i["startM"], i["endM"]
        if not (math.isfinite(a) and math.isfinite(b) and
                abs(a-cursor) <= EPS and a < b <= length + EPS and
                i["status"] in ("unknown", "raw-pixels")):
            raise ValueError("Invalid profile partition")
        cursor = b
    if abs(cursor-length) > EPS:
        raise ValueError("Incomplete profile")


def intersect_unknown(old, candidate, length):
    """Compare support only over the existing unknown intervals, not midpoints."""
    partition(old, length)
    partition(candidate, length)
    j = 0
    rows = []
    for i in old:
        if i["status"] != "unknown":
            continue
        a, b = i["startM"], i["endM"]
        while j < len(candidate) and candidate[j]["endM"] <= a:
            j += 1
        k = j
        while k < len(candidate) and candidate[k]["startM"] < b:
            c = candidate[k]
            lo, hi = max(a, c["startM"]), min(b, c["endM"])
            if lo < hi:
                rows.append({"startM": lo, "endM": hi,
                             "candidateStatus": c["status"]})
            k += 1
    old_length = math.fsum(i["endM"]-i["startM"] for i in old if i["status"] == "unknown")
    supported = math.fsum(i["endM"]-i["startM"] for i in rows if i["candidateStatus"] == "raw-pixels")
    # Uncovered numerical slivers are not claimed as supported.
    if supported > old_length + EPS or math.fsum(i["endM"]-i["startM"] for i in rows) > old_length + EPS:
        raise ValueError("Support exceeds previous unknown")
    return rows, min(supported, old_length), max(0., old_length-supported)


def targets(prior):
    second = batch["SECOND"]
    if (prior["sourceId"] != second[0] or prior["asset"]["sha256"] != second[3] or
            prior["selectionSHA256"] != second[4] or len(prior["roads"]) != second[5]):
        raise ValueError("Unexpected prior source or selection")
    selected = []
    road_ids = set()
    count = 0
    total = []
    for road in prior["roads"]:
        if road["roadId"] in road_ids:
            raise ValueError("Duplicate road")
        road_ids.add(road["roadId"])
        for piece in road["pieces"]:
            payload = {k:v for k,v in piece.items() if k != "pieceSHA256"}
            if batch["sha"](batch["canonical"](payload)) != piece["pieceSHA256"]:
                raise ValueError("Piece checksum mismatch")
            for n, part in enumerate(piece["parts"]):
                p = part["profile"]
                partition(p["intervals"], p["lengthM"])
                unknown = [i for i in p["intervals"] if i["status"] == "unknown"]
                if unknown:
                    selected.append((road["roadId"], piece["vertexIndex"], n, part))
                    count += len(unknown)
                    total.extend(i["endM"]-i["startM"] for i in unknown)
    if (len({t[0] for t in selected}) != 6 or count != 5204 or
            not math.isclose(math.fsum(total), 5110.509505, abs_tol=1e-5, rel_tol=0)):
        raise ValueError("Prior gap cohort changed; stop for review")
    return selected


def grid_relation(old, ds):
    """Same horizontal CRS and standard grid required; origin offset is evidence.

    Independently traverse the candidate's native pixels along the same XY ray.
    A fractional offset prohibits cell-to-cell comparison or mosaicking, not
    a candidate-only mask diagnostic. Never resample or combine elevations.
    """
    header = batch["mask"]["header"](ds)
    if ds.crs != CRS.from_wkt(old["crs"]):
        raise ValueError("Different horizontal CRS")
    col, row = ~ds.transform * (old["transform"][2], old["transform"][5])
    if not all(math.isfinite(v) for v in (col, row)):
        raise ValueError("Nonfinite grid offset")
    residual = [v-round(v) for v in (col, row)]
    return {"priorHeader": old, "candidateHeader": header,
            "priorOriginInCandidatePixels": [col, row],
            "fractionalPixelOffset": residual,
            "sameLattice": all(abs(v) <= EPS for v in residual),
            "nativeGridSupportOnly": True, "mosaicAuthorized": False,
            "cellComparisonAuthorized": False}



def seam_diagnostic(west, east):
    """Descriptive native-cell comparison only; never qualify or modify elevations.

    Pair nearest centers only if displacement is <= 1 mm, a diagnostic
    selection tolerance, not an engineering accuracy or acceptance threshold.
    Every paired cell in the overlap is considered; masks are counted separately.
    """
    a, b = batch["mask"]["header"](west), batch["mask"]["header"](east)
    if west.crs != east.crs:
        raise ValueError("Seam horizontal CRS mismatch")
    dx, dy = (~east.transform) * (west.transform.c, west.transform.f)
    if not all(math.isfinite(v) for v in (dx,dy)):
        raise ValueError("Nonfinite seam offset")
    ix, iy = round(dx), round(dy)
    residual = [dx-ix,dy-iy]
    if max(abs(v) for v in residual) > .001:
        raise ValueError("Seam pairing displacement exceeds diagnostic limit")
    x0,x1 = max(0,-ix), min(west.width,east.width-ix)
    y0,y1 = max(0,-iy), min(west.height,east.height-iy)
    if x1 <= x0 or y1 <= y0 or (x1-x0)*(y1-y0) > 500000:
        raise ValueError("Missing or excessive overlap")
    from rasterio.windows import Window
    w,h = x1-x0,y1-y0
    left = west.read(1,window=Window(x0,y0,w,h),masked=True).astype("float64")
    right = east.read(1,window=Window(x0+ix,y0+iy,w,h),masked=True).astype("float64")
    lv = ~np.ma.getmaskarray(left) & np.isfinite(left.data)
    rv = ~np.ma.getmaskarray(right) & np.isfinite(right.data)
    valid = lv & rv
    diff = right.data[valid]-left.data[valid]
    def summary(d):
        if not len(d):
            return None
        if not np.all(np.isfinite(d)):
            raise ValueError("Nonfinite seam difference")
        return {"count": int(len(d)), "min":float(np.min(d)),
                "max":float(np.max(d)), "mean":float(np.mean(d)),
                "rmse":float(np.sqrt(np.mean(d*d))),
                "median":float(np.median(d)),
                "absP95":float(np.percentile(np.abs(d),95)),
                "absMax":float(np.max(np.abs(d)))}
    bands=[]
    for j in range(0,h,1000):
        k=min(j+1000,h)
        m=valid[j:k]
        bands.append({"westRowStart":y0+j,"westRowEndExclusive":y0+k,
                      "pairedCells":int(m.size),"validBoth":int(m.sum()),
                      "eastMinusWest":summary(right.data[j:k][m]-left.data[j:k][m])})
    return {"status":"descriptive-native-center-comparison-only",
            "westHeader":a,"eastHeader":b,"fractionalPixelOffset":residual,
            "pairingLimitGridM":.001,"pairedCells":w*h,
            "validBoth":int(valid.sum()),"westOnly":int((lv & ~rv).sum()),
            "eastOnly":int((rv & ~lv).sum()),"neither":int((~lv & ~rv).sum()),
            "eastMinusWest":summary(diff),"bands":bands,
            "unitsQualified":False,"seamVerified":False,
            "verticalDatumVerified":False,"mosaicAuthorized":False,
            "visibilityAssessmentAuthorized":False}

def verify_pins(asset, prior_digest):
    if prior_digest != PRIOR_RESULT_SHA256:
        raise ValueError("Prior result checksum mismatch")
    if asset["bytes"] != SIZE:
        raise ValueError("Adjacent source differs from catalog size")
    if asset["sha256"] != PINNED_SHA256:
        raise ValueError("Adjacent source checksum mismatch")


def main(prior_path, out):
    network.set_network_enabled(False)
    raw = prior_path.read_bytes()
    prior_digest = hashlib.sha256(raw).hexdigest()
    if prior_digest != PRIOR_RESULT_SHA256:
        raise ValueError("Prior result checksum mismatch")
    prior = json.loads(raw)
    chosen = targets(prior)
    out.mkdir(exist_ok=False)
    rows = []
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "adjacent.tif"
        asset = batch["mask"]["pilot"]["fetch_asset"](URL, path, batch["mask"]["CAP"])
        (out / "acquisition.json").write_bytes(batch["canonical"]({
            "sourceId": SOURCE, "catalog": CATALOG, "expectedBytes": SIZE, "asset": asset,
            "expectedSHA256": PINNED_SHA256, "pinEvidence": PIN_EVIDENCE,
            "status": "pinned-replay-acquisition-attempt"}))
        verify_pins(asset, prior_digest)
        with rasterio.open(path) as ds:
            relation = grid_relation(prior["header"], ds)
            header = relation["candidateHeader"]
            (out / "grid-relation.json").write_bytes(batch["canonical"](relation))
            print(json.dumps({k:relation[k] for k in ("sameLattice","fractionalPixelOffset")}))
            # Acquire the other exact pinned asset; never substitute an updated tile.
            second = batch["SECOND"]
            west_path = Path(temp) / "west.tif"
            west_asset = batch["mask"]["pilot"]["fetch_asset"](second[1], west_path, batch["mask"]["CAP"])
            if west_asset["bytes"] != second[2] or west_asset["sha256"] != second[3]:
                raise ValueError("Seam west source checksum or size mismatch")
            with rasterio.open(west_path) as west:
                seam = seam_diagnostic(west, ds)
            if seam["westHeader"] != prior["header"]:
                raise ValueError("Seam west header differs from pinned prior")
            seam.update({"westAsset":west_asset,"eastAsset":asset,
                         "priorResultSHA256":prior_digest})
            (out / "seam-diagnostic.json").write_bytes(batch["canonical"](seam))
            print(json.dumps({k:seam[k] for k in ("pairedCells","validBoth","eastMinusWest")}))
            # Even when origins differ, distance intervals share the same XY ray.
            # These are unaccepted candidate mask observations, not seam repair.
            for road, vertex, n, part in chosen:
                p = part["profile"]
                q = batch["adapter"]["pixel_profile"](ds, *part["endpoints"])
                if abs(p["lengthM"]-q["lengthM"]) > EPS:
                    raise ValueError("Profile length mismatch")
                intervals, supported, unknown = intersect_unknown(p["intervals"], q["intervals"], p["lengthM"])
                rows.append({"roadId":road,"vertexIndex":vertex,"partIndex":n,
                             "candidateSupportedGridM":supported,"remainingUnknownGridM":unknown,
                             "intervals":intervals})
    result = {"status":"pinned-replay-candidate-support-only-not-accepted",
              "sourceId":SOURCE,"asset":asset,"catalog":CATALOG,"header":header,
              "gridRelation":relation,"coverageQualificationAuthorized":False,
              "priorResultSHA256":prior_digest,"pinEvidence":PIN_EVIDENCE,
              "priorSelectionSHA256":prior["selectionSHA256"],"parts":rows,
              "candidateSupportedGridM":math.fsum(r["candidateSupportedGridM"] for r in rows),
              "remainingUnknownGridM":math.fsum(r["remainingUnknownGridM"] for r in rows),
              "roadGeometryVerified":False,"verticalDatumVerified":False,
              "seamVerified":False,"gridToGroundApplied":False,
              "continuousTerrainVerified":False,"visibilityAssessmentAuthorized":False,
              "candidateChecksumPreviouslyPinned":True}
    (out / "result.json").write_bytes(batch["canonical"](result))
    print(json.dumps({k:result[k] for k in ("status","candidateSupportedGridM","remainingUnknownGridM")}))


class Fixtures(unittest.TestCase):
    def test_seam_native_pairs_masks_and_signed_difference(self):
        with MemoryFile() as a, MemoryFile() as b:
            kw = dict(driver="GTiff",width=3,height=2,count=1,dtype="float32",
                      crs="EPSG:26914",nodata=-9999)
            with a.open(**kw,transform=from_origin(0,2,1,1)) as west, b.open(
                    **kw,transform=from_origin(2.00001,2,1,1)) as east:
                west.write(np.array([[1,2,3],[1,2,-9999]],dtype="float32"),1)
                east.write(np.array([[4,5,6],[8,5,6]],dtype="float32"),1)
                q=seam_diagnostic(west,east)
                self.assertEqual((q["pairedCells"],q["validBoth"],q["eastOnly"]),(2,1,1))
                self.assertEqual(q["eastMinusWest"]["mean"],1)
                self.assertFalse(q["seamVerified"])
                self.assertFalse(q["unitsQualified"])
                east.write(np.full((2,3),-9999,dtype="float32"),1)
                q=seam_diagnostic(west,east)
                self.assertIsNone(q["eastMinusWest"])
                self.assertEqual(q["validBoth"],0)

    def test_seam_rejects_large_fractional_shift(self):
        with MemoryFile() as a, MemoryFile() as b:
            kw = dict(driver="GTiff",width=3,height=2,count=1,dtype="float32",
                      crs="EPSG:26914",nodata=-9999)
            with a.open(**kw,transform=from_origin(0,2,1,1)) as west, b.open(
                    **kw,transform=from_origin(2.25,2,1,1)) as east:
                with self.assertRaisesRegex(ValueError,"displacement"):
                    seam_diagnostic(west,east)

    def test_pinned_replay_rejects_source_and_prior_changes(self):
        asset = {"bytes": SIZE, "sha256": PINNED_SHA256}
        verify_pins(asset, PRIOR_RESULT_SHA256)
        for changed, prior in [
                ({**asset, "bytes": SIZE + 1}, PRIOR_RESULT_SHA256),
                ({**asset, "sha256": "0"*64}, PRIOR_RESULT_SHA256),
                (asset, "0"*64)]:
            with self.assertRaises(ValueError):
                verify_pins(changed, prior)

    def test_native_shifted_grid_support(self):
        with MemoryFile() as mf:
            with mf.open(driver="GTiff", width=4, height=3, count=1,
                         dtype="float32", crs="EPSG:26914",
                         transform=from_origin(.25, 3.25, 1, 1), nodata=-9999) as ds:
                ds.write(np.ones((3, 4), dtype="float32"), 1)
                old = {"crs": ds.crs.to_wkt(), "transform": list(from_origin(0, 3, 1, 1))}
                relation = grid_relation(old, ds)
                self.assertFalse(relation["sameLattice"])
                self.assertEqual(relation["fractionalPixelOffset"], [-.25,.25])
                self.assertFalse(relation["mosaicAuthorized"])
                self.assertFalse(relation["cellComparisonAuthorized"])
                p = batch["adapter"]["pixel_profile"](ds, (.5, 1.5), (2.5, 1.5))
                unknown = [{"startM":0,"endM":2,"status":"unknown"}]
                self.assertAlmostEqual(intersect_unknown(unknown,p["intervals"],2)[1],2)
                ds.write(np.full((3,4),-9999,dtype="float32"),1)
                q = batch["adapter"]["pixel_profile"](ds, (.5, 1.5), (2.5, 1.5))
                self.assertEqual(intersect_unknown(unknown,q["intervals"],2)[1:],(0,2))

    def test_partial(self):
        old = [{"startM":0,"endM":1,"status":"raw-pixels"},
               {"startM":1,"endM":3,"status":"unknown"}]
        new = [{"startM":0,"endM":2,"status":"raw-pixels"},
               {"startM":2,"endM":3,"status":"unknown"}]
        _, known, unknown = intersect_unknown(old,new,3)
        self.assertEqual((known,unknown),(1,1))
    def test_no_double_count(self):
        old = [{"startM":0,"endM":1,"status":"unknown"},
               {"startM":1,"endM":2,"status":"unknown"}]
        new = [{"startM":0,"endM":2,"status":"raw-pixels"}]
        self.assertEqual(intersect_unknown(old,new,2)[1:],(2,0))
    def test_mask_remains_unknown(self):
        rows = [{"startM":0,"endM":2,"status":"unknown"}]
        self.assertEqual(intersect_unknown(rows,rows,2)[1:],(0,2))
    def test_reject_gap(self):
        old = [{"startM":0,"endM":2,"status":"unknown"}]
        with self.assertRaises(ValueError):
            intersect_unknown(old,[{"startM":1,"endM":2,"status":"raw-pixels"}],2)
    def test_reject_overlap(self):
        old = [{"startM":0,"endM":2,"status":"unknown"}]
        with self.assertRaises(ValueError):
            intersect_unknown(old,[{"startM":0,"endM":1.5,"status":"raw-pixels"},
                                   {"startM":1,"endM":2,"status":"raw-pixels"}],2)


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        unittest.main(argv=[sys.argv[0]])
    elif len(sys.argv) == 3:
        main(Path(sys.argv[1]), Path(sys.argv[2]))
    else:
        raise SystemExit("Expected PRIOR_RESULT OUTPUT or --test")
