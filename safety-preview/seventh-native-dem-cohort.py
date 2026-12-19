"""Acquire seventh native DEM once; bounded disjoint raw support only."""
import json
import runpy
import sys
import tempfile
import unittest
from pathlib import Path

import rasterio
from pyproj import Transformer, network

ROOT = Path(__file__).resolve().parent
sixth = runpy.run_path(str(ROOT / "sixth-native-dem-cohort.py"))
fifth, fourth, third, batch = sixth["fifth"], sixth["fourth"], sixth["third"], sixth["batch"]
SOURCE = "63e73023d34efa0476ae83d7"
URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x37y419_KS_StatewideFordGray_2018_A18.tif"
SIZE = 261142307
EXCLUDED_SHA = "1092b41a197618564ee793a5d01999c2e58623e322e90c7fd03389e1a511283a"
# Exact-head replay archive 17093042716.
SUFFIXES = {
    "1409796605": "306 307 308 900 969",
    "1413247728": "1 1018 1035 1036 1037 2 263 264 3 328 356 4 445 446 469 470 474 475 498 499 500 501 510 511 516 523 641 727 734 811 861 862 863 864 865 866 892 893 894 895 896 897 898 904 905 906 907 908 948 949 950",
    "1413247729": "1111 1112 1193 1203 1205 1206 1250 1253 1254 1336 1337 1338 1339 1342 1343 1344 1345 1355 1356 1357 1358 1359 1360 1361 1362 1363 1364 1365 1366 1367 1368 1473 1479 1514 1644 1645 1646 1647 1648 1649 1650 1651 1652 1653 1654 1655 1656 1657 1658 1659 1660 1661 1662 1663 1664 1665 1666 1667 1668 1669 1696 1828 1836 1837 1838 1845 1846 1863 1878 1880 1881 1910 1914",
    "1505935100": "1923 1924",
    "1604607023": "3918 3919 3920 3921 3922 3923 3924",
}


def sixth_ids():
    raw = [prefix + s for prefix, suffixes in SUFFIXES.items() for s in suffixes.split()]
    ids = {"ng911:" + s for s in raw}
    if len(raw) != 138 or len(ids) != 138:
        raise ValueError("Frozen sixth cohort IDs changed")
    return ids


def exclusions(plan):
    prior, added = sixth["exclusions"](plan), sixth_ids()
    if len(prior) != 701 or prior & added:
        raise ValueError("Overlapping prior cohort")
    ids = prior | added
    third["require_sha"](batch["canonical"](sorted(ids)), EXCLUDED_SHA, "all prior IDs")
    if len(ids) != 839 or not ids <= {r["roadId"] for r in plan["segments"]}:
        raise ValueError("Prior cohort union changed")
    return ids


cohorts = sixth["cohorts"]


# Verified acquisition archive 17096843974; pins authorize raw replay only.
RASTER_SHA = "8dd4334c8155136b90ee27d2f5826a9aa066af131c6107e12ee365c829e672e9"
PINS = (
    (100, 115, "41a09f5287196c296e2ff27badeeff494f9a99f5dbaa82d73e70720671b79e9a"),
    (15, 15, "eeb937cdb1712e5a1daabf4d1285f4d9783291b68d053f19d2e3f07efdc7335b"),
)


def check_pin(index, selection, eligible, count):
    if not 1 <= index <= len(PINS):
        raise ValueError("Unexpected seventh cohort index")
    expected_count, expected_eligible, digest = PINS[index - 1]
    if (count, eligible) != (expected_count, expected_eligible):
        raise ValueError("Pinned seventh cohort count changed")
    third["require_sha"](selection, digest, "seventh cohort selection")


def check_complete(summary):
    if len(summary) != len(PINS) or summary[-1]["remaining"] != 0:
        raise ValueError("Pinned seventh cohort replay incomplete")


def main(roads_path, plan_path, out):
    network.set_network_enabled(False)
    third["require_sha"](roads_path.read_bytes(), third["ROAD_SHA"], "road source")
    raw = plan_path.read_bytes()
    third["require_sha"](raw, third["PLAN_SHA"], "prior plan")
    plan = json.loads(raw)
    excluded = exclusions(plan)
    out.mkdir(exist_ok=False)
    prior_hashes = [batch["FIRST"][4], batch["SECOND"][4], third["SELECTION_SHA"],
                    fourth["SELECTION_SHA"], *[p[2] for p in fourth["CONTINUATION_PINS"]], *[p[2] for p in fifth["PINS"]], *[p[2] for p in sixth["PINS"]]]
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
                           "catalogCandidateCount":115, "asset":asset, "header":header,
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
        self.assertEqual(len(sixth_ids()), 138)
        self.assertFalse(sixth_ids() & sixth["fifth_ids"]())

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
            check_pin(1, b"changed", 114, 100)
        with self.assertRaises(ValueError):
            check_pin(1, b"changed", 115, 100)
        with self.assertRaisesRegex(ValueError, "index"):
            check_pin(3, b"changed", 0, 0)

    def test_incomplete_replay(self):
        for rows in ([], [{"remaining": 0}], [{"remaining": 15}, {"remaining": 1}]):
            with self.assertRaisesRegex(ValueError, "incomplete"):
                check_complete(rows)
        check_complete([{"remaining": 15}, {"remaining": 0}])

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
