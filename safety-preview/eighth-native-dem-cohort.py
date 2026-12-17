"""Acquire eighth native DEM once; bounded disjoint raw support only."""
import json
import runpy
import sys
import tempfile
import unittest
from pathlib import Path

import rasterio
from pyproj import Transformer, network

ROOT = Path(__file__).resolve().parent
seventh = runpy.run_path(str(ROOT / "seventh-native-dem-cohort.py"))
sixth, fifth, fourth, third, batch = (seventh[k] for k in ("sixth", "fifth", "fourth", "third", "batch"))
SOURCE = "63e72febd34efa0476ae83bb"
URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x39y417_KS_StatewideFordGray_2018_A18.tif"
SIZE = 254968347
EXCLUDED_SHA = "e8f1361643a392bba9a7dea47668997e238a7e2d918153ac52cdfaf9f6231f3c"
# Exact-head replay archive 17102182277.
SUFFIXES = {
    "1413247728": "1015 1019 1020 1038 1039 1040 1041 1042 1043 1044 1045 1046 1047 1048 1049 1050 1051 1052 146 180 258 358 359 360 361 362 363 364 365 396 487 488 489 490 491 492 493 494 495 496 607 608 673 816 818 86 87 88 891 921 922",
    "1413247729": "1113 1141 1142 1143 1144 1145 1146 1172 1173 1174 1228 1236 1237 1264 1265 1266 1267 1268 1270 1315 1316 1317 1318 1319 1378 1389 1426 1427 1428 1429 1430 1431 1456 1488 1571 1572 1574 1576 1577 1579 1584 1606 1607 1638 1639 1640 1670 1671 1672 1741 1742 1743 1827 1873 1883 1887 1888 1889 1893 1897 1906 1908 1918 1919",
}


def seventh_ids():
    raw = [prefix + s for prefix, suffixes in SUFFIXES.items() for s in suffixes.split()]
    ids = {"ng911:" + s for s in raw}
    if len(raw) != 115 or len(ids) != 115:
        raise ValueError("Frozen seventh cohort IDs changed")
    return ids


def exclusions(plan):
    prior, added = seventh["exclusions"](plan), seventh_ids()
    if len(prior) != 839 or prior & added:
        raise ValueError("Overlapping prior cohort")
    ids = prior | added
    third["require_sha"](batch["canonical"](sorted(ids)), EXCLUDED_SHA, "all prior IDs")
    if len(ids) != 954 or not ids <= {r["roadId"] for r in plan["segments"]}:
        raise ValueError("Prior cohort union changed")
    return ids


cohorts = seventh["cohorts"]


# Verified acquisition archive 17107357385; pins authorize raw replay only.
RASTER_SHA = "f05a571f482c88693dde35c772fa1224134ad4dd8fd0071945d64b0dd6055b47"
PINS = (
    (71, 71, "54398397c62055ba98264b233f4f2cdea5b183f8894daf89c3ac83fa372c7533"),
)


def check_pin(index, selection, eligible, count):
    if not 1 <= index <= len(PINS):
        raise ValueError("Unexpected eighth cohort index")
    expected_count, expected_eligible, digest = PINS[index - 1]
    if (count, eligible) != (expected_count, expected_eligible):
        raise ValueError("Pinned eighth cohort count changed")
    third["require_sha"](selection, digest, "eighth cohort selection")


def check_complete(summary):
    if len(summary) != len(PINS) or summary[-1]["remaining"] != 0:
        raise ValueError("Pinned eighth cohort replay incomplete")


def main(roads_path, plan_path, out):
    network.set_network_enabled(False)
    third["require_sha"](roads_path.read_bytes(), third["ROAD_SHA"], "road source")
    raw = plan_path.read_bytes()
    third["require_sha"](raw, third["PLAN_SHA"], "prior plan")
    plan = json.loads(raw)
    excluded = exclusions(plan)
    out.mkdir(exist_ok=False)
    prior_hashes = [batch["FIRST"][4], batch["SECOND"][4], third["SELECTION_SHA"],
                    fourth["SELECTION_SHA"], *[p[2] for p in fourth["CONTINUATION_PINS"]], *[p[2] for p in fifth["PINS"]], *[p[2] for p in sixth["PINS"]], *[p[2] for p in seventh["PINS"]]]
    summary = []
    with tempfile.TemporaryDirectory() as temp:
        tile = Path(temp) / "native.tif"
        asset = batch["mask"]["pilot"]["fetch_asset"](URL, tile, batch["mask"]["CAP"])
        if asset["sha256"] != RASTER_SHA:
            raise ValueError("Pinned raster checksum changed")
        if asset["bytes"] != SIZE:
            raise ValueError("Catalog raster size changed")
        with rasterio.open(tile) as ds:
            header = batch["mask"]["header"](ds)
            op = Transformer.from_crs("EPSG:4326", ds.crs.to_wkt(),
                                      always_xy=True, allow_ballpark=False)
            for index, chosen, eligible, used in cohorts(
                    plan["segments"], excluded, tuple(ds.bounds),
                    lambda x,y: op.transform(x,y,errcheck=True)):
                sub = out / f"batch-{index}"
                sub.mkdir(exist_ok=False)
                selection = batch["canonical"](chosen)
                check_pin(index, selection, eligible, len(chosen))
                sha = batch["sha"](selection)
                (sub / "selection.json").write_bytes(selection)
                receipt = {"status":"checksum-pinned-raw-candidate", "sourceId":SOURCE,
                           "catalogSHA256":fourth["CATALOG_SHA"], "catalogArtifactId":16985495335,
                           "catalogCandidateCount":71, "asset":asset, "header":header,
                           "excludedPriorIds":used, "excludedIdsSHA256":batch["sha"](batch["canonical"](used)),
                           "priorSelectionSHA256":list(prior_hashes), "planSHA256":third["PLAN_SHA"],
                           "roadsSHA256":third["ROAD_SHA"], "selectionSHA256":sha,
                           "eligibleRoadCount":eligible, "chosenRoadCount":len(chosen),
                           "insetGridM":third["INSET_M"],
                           "caps":[third["MAX_ROADS"],third["MAX_PIECES"],third["MAX_LENGTH"]]}
                (sub / "selection-receipt.json").write_bytes(batch["canonical"](receipt))
                rows, totals = fourth["sample_rows"](ds, chosen)
                result = {"status":"nominal-native-raw-support-only", "sourceId":SOURCE,
                          "asset":asset, "header":header, "operation":op.description,
                          "operationAccuracyM":op.accuracy, "selectionSHA256":sha,
                          "planSHA256":third["PLAN_SHA"], "roads":rows,"totals":totals,
                          "roadGeometryVerified":False,"verticalDatumVerified":False,
                          "gridToGroundApplied":False,"continuousTerrainVerified":False,
                          "countywideCoverageVerified":False,"visibilityAssessmentAuthorized":False,
                          "selectionIndependentlyPinned":False,"selectionChecksumPinned":True,
                          "rasterChecksumPinned":True}
                (sub / "result.json").write_bytes(batch["canonical"](result))
                summary.append({"batch":index,"selectionSHA256":sha,"roadCount":len(rows),
                                "remaining":eligible-len(rows),**totals})
                prior_hashes.append(sha)
            check_complete(summary)
            (out / "summary.json").write_bytes(batch["canonical"]({
                "status":"raw-candidates-not-qualified","rasterSHA256":asset["sha256"],
                "remaining":summary[-1]["remaining"],"batches":summary}))
            print(json.dumps({"batches":summary,"remaining":summary[-1]["remaining"]}))


class Fixtures(unittest.TestCase):
    def test_id_count(self):
        self.assertEqual(len(seventh_ids()), 115)
        self.assertFalse(seventh_ids() & seventh["sixth_ids"]())

    def test_bounded_new_cohorts(self):
        roads = [{"roadId":f"r{i:03d}","pieces":[{"vertexIndex":0,
                  "startLonLat":[2,2],"endLonLat":[5,5],"insideCatalogQuery":True}]}
                 for i in range(116)]
        rows = list(cohorts(roads,{"r000"},(0,0,10,10),lambda x,y:(x,y)))
        self.assertEqual([len(x[1]) for x in rows],[100,15])
        ids = [r["roadId"] for x in rows for r in x[1]]
        self.assertEqual(len(set(ids)),115)
        self.assertNotIn("r000",ids)

    def test_pin_rejects_changed_counts_and_bytes(self):
        with self.assertRaisesRegex(ValueError, "count changed"):
            check_pin(1, b"changed", 70, 71)
        with self.assertRaises(ValueError):
            check_pin(1, b"changed", 71, 71)
        with self.assertRaisesRegex(ValueError, "index"):
            check_pin(2, b"changed", 71, 71)

    def test_incomplete_replay(self):
        for rows in ([], [{"remaining": 1}], [{"remaining": 0}, {"remaining": 0}]):
            with self.assertRaisesRegex(ValueError, "incomplete"):
                check_complete(rows)
        check_complete([{"remaining": 0}])

    def test_no_eligible(self):
        with self.assertRaisesRegex(ValueError,"No eligible"):
            list(cohorts([],set(),(0,0,10,10),lambda x,y:(x,y)))


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        unittest.main(argv=[sys.argv[0]])
    elif len(sys.argv) == 4:
        main(*map(Path,sys.argv[1:]))
    else:
        raise SystemExit("Expected ROADS PLAN OUTPUT or --test")
