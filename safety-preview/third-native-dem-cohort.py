"""Third disjoint cohort on the pinned eastern native grid; raw support only."""
import hashlib
import json
import math
import runpy
import sys
import tempfile
import unittest
from pathlib import Path

import rasterio
from pyproj import Transformer, network

ROOT = Path(__file__).resolve().parent
batch = runpy.run_path(str(ROOT / "pinned-tile-road-batch.py"))
gap = runpy.run_path(str(ROOT / "pinned-road-gap-diagnostic.py"))
ROAD_SHA = "4bb0e02ddcef1527c02415bf179b97a8666f46fbbf542852460b9997ee6aba52"
PLAN_SHA = "4275097efb36b9220322f362bace17d81ffba911924eddbf01195304c2be4e93"
SELECTION_SHA = "d77f3ff475473e72b41be3935a71a4875b2eea8b0cde921149cbc7f8f8a92698"
MAX_ROADS, MAX_PIECES, MAX_LENGTH = 100, 500, 200000
INSET_M = 1.0  # Native pixel selection margin, not an accuracy bound.


def select(segments, excluded, bounds, transform):
    left, bottom, right, top = bounds
    if not all(map(math.isfinite, bounds)) or right-left <= 2 or top-bottom <= 2:
        raise ValueError("Invalid native bounds")
    chosen, seen, total_length, total_pieces, eligible = [], set(), 0., 0, 0
    for road in sorted(segments, key=lambda r: r["roadId"]):
        rid = road["roadId"]
        if rid in seen:
            raise ValueError("Duplicate road")
        seen.add(rid)
        if rid in excluded or not road["pieces"]:
            continue
        pieces = []
        for q in road["pieces"]:
            if not q["insideCatalogQuery"]:
                break
            a, b = [tuple(transform(*q[k])) for k in ("startLonLat", "endLonLat")]
            length = math.dist(a, b)
            if not math.isfinite(length) or not 0 < length <= 4000:
                raise ValueError("Invalid projected piece length")
            if not all(left+INSET_M < x < right-INSET_M and bottom+INSET_M < y < top-INSET_M
                       for x, y in (a, b)):
                break
            pieces.append({**{k:q[k] for k in ("vertexIndex","startLonLat","endLonLat")},
                           "startXY":a, "endXY":b, "lengthGridM":length})
        if len(pieces) != len(road["pieces"]):
            continue
        eligible += 1
        length = math.fsum(q["lengthGridM"] for q in pieces)
        if (len(chosen) >= MAX_ROADS or total_pieces+len(pieces) > MAX_PIECES
                or total_length+length > MAX_LENGTH):
            continue
        chosen.append({"roadId":rid,"pieces":pieces})
        total_length += length
        total_pieces += len(pieces)
    return chosen, eligible


def require_sha(raw, expected, label):
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError(f"Pinned {label} changed")


def main(roads_path, plan_path, out):
    network.set_network_enabled(False)
    raw = roads_path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != ROAD_SHA:
        raise ValueError("Frozen road source changed")
    plan_raw = plan_path.read_bytes()
    require_sha(plan_raw, PLAN_SHA, "prior plan")
    plan = json.loads(plan_raw)
    if (plan.get("sourceMode") != "retained-two-product-subset-not-live" or
            plan.get("sourceHashes",{}).get("roadsSha256") != ROAD_SHA or
            len(plan["segments"]) != 1985):
        raise ValueError("Unexpected retained plan")
    first, second = batch["select"](plan), batch["select"](plan, second=True)
    excluded = {r["roadId"] for r in first+second}
    if len(excluded) != 82:
        raise ValueError("Prior cohort union changed")
    out.mkdir(exist_ok=False)
    with tempfile.TemporaryDirectory() as temp:
        tile = Path(temp)/"native.tif"
        asset = batch["mask"]["pilot"]["fetch_asset"](gap["URL"],tile,batch["mask"]["CAP"])
        if asset["bytes"] != gap["SIZE"] or asset["sha256"] != gap["PINNED_SHA256"]:
            raise ValueError("Pinned eastern raster changed")
        with rasterio.open(tile) as ds:
            header = batch["mask"]["header"](ds)
            op = Transformer.from_crs("EPSG:4326",ds.crs.to_wkt(),always_xy=True,allow_ballpark=False)
            chosen, eligible = select(plan["segments"],excluded,tuple(ds.bounds),
                                      lambda x,y:op.transform(x,y,errcheck=True))
            if not chosen:
                raise ValueError("No eligible new roads")
            # Record deterministic selection BEFORE reading any elevation pixels.
            selection = batch["canonical"](chosen)
            require_sha(selection, SELECTION_SHA, "third selection")
            (out/"selection.json").write_bytes(selection)
            (out/"selection-receipt.json").write_bytes(batch["canonical"]({
                "status":"checksum-pinned-selection-replay","selectionSHA256":batch["sha"](selection),
                "priorRoadCount":len(excluded),"excludedPriorIds":sorted(excluded),
                "priorSelectionSHA256":[batch["FIRST"][4],batch["SECOND"][4]],
                "eligibleRoadCount":eligible,"chosenRoadCount":len(chosen),
                "planSHA256":batch["sha"](plan_raw),"roadsSHA256":ROAD_SHA,
                "sourceId":gap["SOURCE"],"asset":asset,"header":header,
                "insetGridM":INSET_M,"caps":[MAX_ROADS,MAX_PIECES,MAX_LENGTH]}))
            rows = []
            for road in chosen:
                pieces = []
                for q in road["pieces"]:
                    p = batch["piece_profile"](ds,q["startXY"],q["endXY"])
                    p.update({k:q[k] for k in ("vertexIndex","startLonLat","endLonLat","startXY","endXY")})
                    p["pieceSHA256"] = batch["sha"](batch["canonical"](p))
                    pieces.append(p)
                rows.append({"roadId":road["roadId"],"pieces":pieces,
                             **{k:math.fsum(p[k] for p in pieces) for k in ("lengthGridM","knownGridM","unknownGridM")}})
            totals = {k:math.fsum(r[k] for r in rows) for k in ("lengthGridM","knownGridM","unknownGridM")}
            if not math.isclose(totals["knownGridM"]+totals["unknownGridM"],totals["lengthGridM"],abs_tol=1e-6,rel_tol=0):
                raise ValueError("Support not conserved")
            result = {"status":"nominal-native-raw-support-only","sourceId":gap["SOURCE"],
                      "asset":asset,"header":header,"operation":op.description,"operationAccuracyM":op.accuracy,
                      "selectionSHA256":batch["sha"](selection),"planSHA256":batch["sha"](plan_raw),
                      "roads":rows,"totals":totals,"roadGeometryVerified":False,
                      "verticalDatumVerified":False,"gridToGroundApplied":False,
                      "continuousTerrainVerified":False,"countywideCoverageVerified":False,
                      "visibilityAssessmentAuthorized":False,"selectionIndependentlyPinned":False,
                      "selectionChecksumPinned":True}
            (out/"result.json").write_bytes(batch["canonical"](result))
            print(json.dumps({"roads":len(rows),"eligible":eligible,"pieces":sum(len(r["pieces"]) for r in rows),
                              "selectionSHA256":result["selectionSHA256"],**totals}))


class Fixtures(unittest.TestCase):
    def road(self,rid,a=(2,2),b=(5,5)):
        return {"roadId":rid,"pieces":[{"vertexIndex":0,"startLonLat":a,"endLonLat":b,"insideCatalogQuery":True}]}
    def choose(self,roads,excluded=()):
        return select(roads,set(excluded),(0,0,10,10),lambda x,y:(x,y))
    def test_excluded_and_deterministic(self):
        rows,n=self.choose([self.road("c"),self.road("b"),self.road("a")],["b"])
        self.assertEqual([r["roadId"] for r in rows],["a","c"])
        self.assertEqual(n,2)
    def test_native_edge(self):
        self.assertEqual(self.choose([self.road("a",b=(9,5))]),([],0))
    def test_whole_road(self):
        r=self.road("a")
        r["pieces"]+=self.road("a",a=(5,5),b=(11,5))["pieces"]
        self.assertEqual(self.choose([r]),([],0))
    def test_duplicates(self):
        with self.assertRaisesRegex(ValueError,"Duplicate"):
            self.choose([self.road("a"),self.road("a")])
    def test_cap(self):
        rows,n=self.choose([self.road(str(i)) for i in range(101)])
        self.assertEqual((len(rows),n),(100,101))
    def test_pin_rejects_changed_bytes(self):
        raw = b"selection"
        expected = hashlib.sha256(raw).hexdigest()
        require_sha(raw, expected, "test")
        with self.assertRaisesRegex(ValueError, "Pinned test changed"):
            require_sha(raw + b" ", expected, "test")
    def test_nonfinite(self):
        with self.assertRaises(ValueError):
            self.choose([self.road("a",b=(float("nan"),5))])


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        unittest.main(argv=[sys.argv[0]])
    elif len(sys.argv) == 4:
        main(*map(Path,sys.argv[1:]))
    else:
        raise SystemExit("Expected ROADS PLAN OUTPUT or --test")
