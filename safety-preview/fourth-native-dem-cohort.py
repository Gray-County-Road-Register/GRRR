"""Fourth disjoint native cohort; checksum-pinned raw replay, no accepted terrain."""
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
third = runpy.run_path(str(ROOT / "third-native-dem-cohort.py"))
batch = third["batch"]
SOURCE = "63e72ffbd34efa0476ae83c7"
URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x38y419_KS_StatewideFordGray_2018_A18.tif"
SIZE = 253872071
RASTER_SHA = "d4803623e58b29e10520fc35af1d80d35637d0469b3a7abef2680b887c3d2ced"
SELECTION_SHA = "e6f38ea8b2b9d6ade5b252fda386b6f5f11f9de020ba0cdd817f2d3bea857a7e"
CATALOG_SHA = "8d1d0e35127abac1fd00d8d4c4ff9e2e94051a32c81fd86f50b519d7913a8a30"
EXCLUDED_SHA = "7b31c9e2eb6fdbe859e5661595ea12e6104c1285e4059c263e8d593841d7f5b7"
# Third selection IDs from byte-identical replay artifact 17064176311.
THIRD_IDS = {"ng911:" + s for s in """
14132477281075 1413247728113 1413247728114 1413247728116 1413247728171
1413247728247 1413247728248 1413247728249 1413247728250 1413247728251
1413247728252 1413247728253 1413247728271 1413247728272 1413247728273
1413247728274 1413247728294 1413247728298 1413247728398 1413247728594
1413247728622 1413247728623 1413247728691 1413247728698 1413247728741
1413247728744 1413247728763 1413247728868 1413247728869 1413247728870
1413247728919 1413247728923 141324772893 1413247728969 1413247728970
14132477291109 14132477291110 14132477291202 14132477291575 14132477291694
14132477291807 14132477291808 14132477291809 14132477291810
""".split()}


def exclusions(plan):
    first, second = batch["select"](plan), batch["select"](plan, second=True)
    prior = {r["roadId"] for r in first + second}
    ids = prior | THIRD_IDS
    if len(prior) != 82 or len(THIRD_IDS) != 44 or len(ids) != 126:
        raise ValueError("Prior cohorts overlap or changed")
    third["require_sha"](batch["canonical"](sorted(ids)), EXCLUDED_SHA, "excluded IDs")
    if not ids <= {r["roadId"] for r in plan["segments"]}:
        raise ValueError("Missing prior road")
    return ids


def require_asset(asset):
    if asset["bytes"] != SIZE or asset["sha256"] != RASTER_SHA:
        raise ValueError("Pinned raster size or SHA256 changed")



# Same checksum-pinned tile, at most three more bounded disjoint cohorts.
# Each selection is recorded before any elevation reads for that cohort.
MAX_CONTINUATION_BATCHES = 3
EXPECTED_ELIGIBLE = 337
# Verified against artifact 17076220346, exact source head 047a310.
CONTINUATION_PINS = (
    (100, 237, "1725070d548f70398998d5eb6a88a17829ae7a9fcd2bf8713826fb9e32015202"),
    (100, 137, "cbfc1367d3d0b90b914eb1d884e36f195a248d15c7df71391af3ca67827c6ea9"),
    (37, 37, "6d287ae13a40802f46f2dfc3ebc6f7d62f67fa01608def515c1af0c4c5fb3f91"),
)

def require_continuation(index, chosen, eligible, selection_bytes):
    if not 1 <= index <= len(CONTINUATION_PINS):
        raise ValueError("Unexpected continuation index")
    expected_chosen, expected_eligible, expected_sha = CONTINUATION_PINS[index-1]
    if len(chosen) != expected_chosen or eligible != expected_eligible:
        raise ValueError("Pinned continuation count changed")
    third["require_sha"](selection_bytes, expected_sha, "continuation selection")


def continuation_batches(segments, excluded, first, eligible, bounds, transform):
    ids = {r["roadId"] for r in first}
    if len(ids) != len(first) or ids & excluded or eligible < len(ids):
        raise ValueError("Invalid first cohort")
    used = set(excluded) | ids
    remaining = eligible - len(ids)
    for index in range(1, MAX_CONTINUATION_BATCHES + 1):
        if not remaining:
            break
        chosen, count = third["select"](segments, used, bounds, transform)
        new_ids = {r["roadId"] for r in chosen}
        if (count != remaining or not new_ids or len(new_ids) != len(chosen)
                or new_ids & used or len(new_ids) > count):
            raise ValueError("Continuation selection accounting changed")
        yield index, chosen, count, sorted(used)
        used.update(new_ids)
        remaining -= len(new_ids)

def sample_rows(ds, chosen):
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
    return rows, totals


def main(roads_path, plan_path, out):
    network.set_network_enabled(False)
    third["require_sha"](roads_path.read_bytes(), third["ROAD_SHA"], "road source")
    raw = plan_path.read_bytes()
    third["require_sha"](raw, third["PLAN_SHA"], "prior plan")
    plan = json.loads(raw)
    excluded = exclusions(plan)
    out.mkdir(exist_ok=False)
    with tempfile.TemporaryDirectory() as temp:
        tile = Path(temp) / "native.tif"
        asset = batch["mask"]["pilot"]["fetch_asset"](URL, tile, batch["mask"]["CAP"])
        require_asset(asset)
        with rasterio.open(tile) as ds:
            header = batch["mask"]["header"](ds)
            op = Transformer.from_crs("EPSG:4326", ds.crs.to_wkt(), always_xy=True, allow_ballpark=False)
            chosen, eligible = third["select"](plan["segments"], excluded, tuple(ds.bounds),
                                                lambda x,y: op.transform(x,y,errcheck=True))
            if not chosen:
                raise ValueError("No eligible new roads")
            selection = batch["canonical"](chosen)
            third["require_sha"](selection, SELECTION_SHA, "fourth selection")
            if eligible != EXPECTED_ELIGIBLE:
                raise ValueError("Pinned tile eligible road count changed")
            (out / "selection.json").write_bytes(selection)
            receipt = {"status":"checksum-pinned-not-independent-review","sourceId":SOURCE,
                       "catalogSHA256":CATALOG_SHA,"catalogCandidateCount":337,
                       "catalogArtifactId":16985495335,"asset":asset,"header":header,
                       "excludedPriorIds":sorted(excluded),"excludedIdsSHA256":EXCLUDED_SHA,
                       "priorSelectionSHA256":[batch["FIRST"][4],batch["SECOND"][4],third["SELECTION_SHA"]],
                       "planSHA256":third["PLAN_SHA"],"roadsSHA256":third["ROAD_SHA"],
                       "selectionSHA256":batch["sha"](selection),"eligibleRoadCount":eligible,
                       "chosenRoadCount":len(chosen),"insetGridM":third["INSET_M"],
                       "caps":[third["MAX_ROADS"],third["MAX_PIECES"],third["MAX_LENGTH"]]}
            (out / "selection-receipt.json").write_bytes(batch["canonical"](receipt))
            rows, totals = sample_rows(ds, chosen)
            result = {"status":"nominal-native-raw-support-only","sourceId":SOURCE,
                      "asset":asset,"header":header,"operation":op.description,"operationAccuracyM":op.accuracy,
                      "selectionSHA256":receipt["selectionSHA256"],"planSHA256":receipt["planSHA256"],
                      "roads":rows,"totals":totals,"roadGeometryVerified":False,"verticalDatumVerified":False,
                      "gridToGroundApplied":False,"continuousTerrainVerified":False,"countywideCoverageVerified":False,
                      "visibilityAssessmentAuthorized":False,"selectionIndependentlyPinned":False,
                      "selectionChecksumPinned":True,"rasterChecksumPinned":True}
            (out / "result.json").write_bytes(batch["canonical"](result))
            print(json.dumps({"roads":len(rows),"eligible":eligible,"pieces":sum(len(r["pieces"]) for r in rows),
                              "selectionSHA256":receipt["selectionSHA256"],**totals}))


            # Preserve original replay outputs unchanged; new cohorts are separate.
            previous_hashes = [*receipt["priorSelectionSHA256"], SELECTION_SHA]
            remaining = eligible - len(chosen)
            summary = []
            for index, additional, count, prior_ids in continuation_batches(
                    plan["segments"], excluded, chosen, eligible, tuple(ds.bounds),
                    lambda x,y: op.transform(x,y,errcheck=True)):
                sub = out / f"continuation-{index}"
                sub.mkdir(exist_ok=False)
                selection_bytes = batch["canonical"](additional)
                require_continuation(index, additional, count, selection_bytes)
                selection_sha = batch["sha"](selection_bytes)
                (sub / "selection.json").write_bytes(selection_bytes)
                (sub / "selection-receipt.json").write_bytes(batch["canonical"]({
                    **receipt, "status":"checksum-pinned-not-independent-review", "excludedPriorIds":prior_ids,
                    "excludedIdsSHA256":batch["sha"](batch["canonical"](prior_ids)),
                    "priorSelectionSHA256":list(previous_hashes), "selectionSHA256":selection_sha,
                    "eligibleRoadCount":count,"chosenRoadCount":len(additional)}))
                new_rows, new_totals = sample_rows(ds, additional)
                new_result = {**result,"selectionSHA256":selection_sha,"roads":new_rows,
                              "totals":new_totals,"selectionChecksumPinned":True}
                (sub / "result.json").write_bytes(batch["canonical"](new_result))
                remaining = count - len(additional)
                summary.append({"batch":index,"selectionSHA256":selection_sha,
                                "roadCount":len(additional),"remaining":remaining,**new_totals})
                previous_hashes.append(selection_sha)
            if remaining != 0 or len(summary) != len(CONTINUATION_PINS):
                raise ValueError("Pinned continuation incomplete")
            (out / "continuation-summary.json").write_bytes(batch["canonical"]({
                "status":"raw-candidates-not-qualified","rasterSHA256":RASTER_SHA,
                "initialRemaining":eligible-len(chosen),"remaining":remaining,"batches":summary}))
            print(json.dumps({"continuation":summary,"remaining":remaining}))


class Fixtures(unittest.TestCase):
    def test_continuation_disjoint_and_bounded(self):
        roads = [{"roadId":f"r{i:03d}","pieces":[{"vertexIndex":0,
                  "startLonLat":[2,2],"endLonLat":[5,5],"insideCatalogQuery":True}]}
                 for i in range(338)]
        excluded = {"r000"}
        first, eligible = third["select"](roads,excluded,(0,0,10,10),lambda x,y:(x,y))
        batches = list(continuation_batches(roads,excluded,first,eligible,(0,0,10,10),lambda x,y:(x,y)))
        self.assertEqual([len(x[1]) for x in batches],[100,100,37])
        self.assertEqual([x[2] for x in batches],[237,137,37])
        ids = [r["roadId"] for r in first] + [r["roadId"] for x in batches for r in x[1]]
        self.assertEqual(len(set(ids)),337)
        self.assertNotIn("r000",ids)
        self.assertEqual([len(x[3]) for x in batches],[101,201,301])

    def test_continuation_rejects_changed_eligible_count(self):
        roads = [{"roadId":"new","pieces":[{"vertexIndex":0,
                  "startLonLat":[2,2],"endLonLat":[5,5],"insideCatalogQuery":True}]}]
        with self.assertRaisesRegex(ValueError,"accounting changed"):
            list(continuation_batches(roads,set(),[],2,(0,0,10,10),lambda x,y:(x,y)))

    def test_continuation_pin_rejects_changed_bytes(self):
        with self.assertRaisesRegex(ValueError,"Pinned continuation selection changed"):
            require_continuation(1, [None] * 100, 237, b"changed")

    def test_continuation_pin_rejects_count_and_index(self):
        for index, count, eligible in ((0, 100, 237), (4, 100, 237),
                                       (1, 99, 237), (2, 100, 138)):
            with self.assertRaises(ValueError):
                require_continuation(index, [None] * count, eligible, b"changed")

    def test_raster_pin(self):
        require_asset({"bytes": SIZE, "sha256": RASTER_SHA})
        for asset in ({"bytes": SIZE, "sha256": "0" * 64}, {"bytes": SIZE + 1, "sha256": RASTER_SHA}):
            with self.assertRaisesRegex(ValueError, "Pinned raster"):
                require_asset(asset)
    def test_selection_pin_rejects_changed_bytes(self):
        with self.assertRaisesRegex(ValueError, "Pinned fourth selection changed"):
            third["require_sha"](b"changed", SELECTION_SHA, "fourth selection")
    def test_third_id_count(self):
        self.assertEqual(len(THIRD_IDS),44)
    def test_excluded_from_native_selection(self):
        rid = sorted(THIRD_IDS)[0]
        def road(r):
            return {"roadId":r,"pieces":[{"vertexIndex":0,"startLonLat":[2,2],"endLonLat":[5,5],"insideCatalogQuery":True}]}
        chosen,n = third["select"]([road(rid),road("new")],THIRD_IDS,(0,0,10,10),lambda x,y:(x,y))
        self.assertEqual(([r["roadId"] for r in chosen],n),(["new"],1))
    def test_wrong_exclusion_hash_rejected(self):
        with self.assertRaisesRegex(ValueError,"Pinned excluded IDs changed"):
            third["require_sha"](batch["canonical"](["wrong"]),EXCLUDED_SHA,"excluded IDs")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        unittest.main(argv=[sys.argv[0]])
    elif len(sys.argv) == 4:
        main(*map(Path,sys.argv[1:]))
    else:
        raise SystemExit("Expected ROADS PLAN OUTPUT or --test")
