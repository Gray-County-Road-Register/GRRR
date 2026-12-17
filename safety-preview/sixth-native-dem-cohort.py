"""Acquire sixth native DEM once; bounded disjoint raw support only."""
import json
import runpy
import sys
import tempfile
import unittest
from pathlib import Path

import rasterio
from pyproj import Transformer, network

ROOT = Path(__file__).resolve().parent
fifth = runpy.run_path(str(ROOT / "fifth-native-dem-cohort.py"))
fourth, third, batch = fifth["fourth"], fifth["third"], fifth["batch"]
SOURCE = "63e7307fd34efa0476ae83fd"
URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x35y416_KS_StatewideFordGray_2018_A18.tif"
SIZE = 239795602
EXCLUDED_SHA = "ce3b5a8f71577c6c5b72acd7bf88c2acf23e22dfe5f4b4a87abae597ae86b8a2"
# IDs from checksum-verified exact-head replay archive 17086635287.
SUFFIXES = {
    "1413247728": "100 101 1023 1065 1066 1070 153 154 155 156 157 158 159 160 161 162 163 164 181 182 183 184 186 187 1931 1932 1933 1935 245 246 262 322 323 324 325 326 327 329 330 331 344 388 389 390 391 392 426 427 433 434 435 436 437 438 439 440 441 476 477 478 479 480 50 51 517 518 519 52 520 521 522 524 525 53 531 532 533 534 535 536 54 55 575 588 590 595 597 598 599 600 617 618 619 634 636 637 654 655 656 659 660 676 711 772 773 812 813 814 910 911 924 925 926 939 942 97 98 99",
    "1413247729": "1160 1210 1211 1212 1213 1214 1215 1216 1217 1218 1219 1220 1221 1222 1223 1224 1229 1230 1231 1232 1233 1234 1244 1245 1297 1298 1320 1321 1322 1323 1324 1325 1326 1327 1328 1329 1330 1331 1332 1346 1347 1348 1369 1374 1375 1376 1377 1379 1380 1381 1382 1383 1384 1445 1447 1448 1449 1450 1451 1452 1453 1454 1461 1462 1463 1464 1465 1466 1467 1468 1469 1470 1471 1474 1509 1510 1536 1558 1627 1628 1732 1829 1830 1831 1832 1848 1849 1850 1851 1852 1853 1854 1855 1865 1911 1912 1916 1917 1923 1924 1934",
}
OTHER = """15222465261931 15439385301915 15439385301932 15439385301933 15439385301935 15439385301936 15439385301937 15439385301938 15439385301939 15439385301940 15439385301941 15439385301943 15439385301944 15439385301945 15439385301946 15476775221956 15562240231957 15562240231959 1556224023246""".split()


def fifth_ids():
    raw = OTHER + [prefix + s for prefix, suffixes in SUFFIXES.items() for s in suffixes.split()]
    ids = {"ng911:" + s for s in raw}
    if len(raw) != 238 or len(ids) != 238:
        raise ValueError("Frozen fifth cohort IDs changed")
    return ids


def exclusions(plan):
    prior, added = fifth["exclusions"](plan), fifth_ids()
    if len(prior) != 463 or prior & added:
        raise ValueError("Overlapping prior cohort")
    ids = prior | added
    third["require_sha"](batch["canonical"](sorted(ids)), EXCLUDED_SHA, "all prior IDs")
    if len(ids) != 701 or not ids <= {r["roadId"] for r in plan["segments"]}:
        raise ValueError("Prior cohort union changed")
    return ids


cohorts = fifth["cohorts"]

# Verified exact-head archive 17090905054; pins authorize raw replay only.
RASTER_SHA = "abc2465ef18bf1ce255efda4c3579d4ed0854129a4e0b5f7fa01e8b8f2cfe075"
PINS = (
    (100, 138, "7e041505a40deca10264b4279cbc0360c22a9270d9d1abb4a7770008da8555c4"),
    (38, 38, "69407d53eef1b22c7595f94484d26c3aceb061c39e6c7b409816021b0e13b3e2"),
)


def check_pin(index, selection, eligible, count):
    if not 1 <= index <= len(PINS):
        raise ValueError("Unexpected sixth cohort index")
    expected_count, expected_eligible, digest = PINS[index - 1]
    if (count, eligible) != (expected_count, expected_eligible):
        raise ValueError("Pinned sixth cohort count changed")
    third["require_sha"](selection, digest, "sixth cohort selection")


def check_complete(summary):
    if len(summary) != len(PINS) or summary[-1]["remaining"] != 0:
        raise ValueError("Pinned sixth cohort replay incomplete")


def main(roads_path, plan_path, out):
    network.set_network_enabled(False)
    third["require_sha"](roads_path.read_bytes(), third["ROAD_SHA"], "road source")
    raw = plan_path.read_bytes()
    third["require_sha"](raw, third["PLAN_SHA"], "prior plan")
    plan = json.loads(raw)
    excluded = exclusions(plan)
    out.mkdir(exist_ok=False)
    prior_hashes = [batch["FIRST"][4], batch["SECOND"][4], third["SELECTION_SHA"],
                    fourth["SELECTION_SHA"], *[p[2] for p in fourth["CONTINUATION_PINS"]], *[p[2] for p in fifth["PINS"]]]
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
                           "catalogCandidateCount":138, "asset":asset, "header":header,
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
        self.assertEqual(len(fifth_ids()),238)
        self.assertFalse(fifth_ids() & fifth["fourth_ids"]())

    def test_bounded_new_cohorts(self):
        roads = [{"roadId":f"r{i:03d}","pieces":[{"vertexIndex":0,
                  "startLonLat":[2,2],"endLonLat":[5,5],"insideCatalogQuery":True}]}
                 for i in range(139)]
        rows = list(cohorts(roads,{"r000"},(0,0,10,10),lambda x,y:(x,y)))
        self.assertEqual([len(x[1]) for x in rows],[100,38])
        ids = [r["roadId"] for x in rows for r in x[1]]
        self.assertEqual(len(set(ids)),138)
        self.assertNotIn("r000",ids)

    def test_pin_rejects_changed_counts_and_bytes(self):
        with self.assertRaisesRegex(ValueError, "count changed"):
            check_pin(1, b"changed", 137, 100)
        with self.assertRaises(ValueError):
            check_pin(1, b"changed", 138, 100)
        with self.assertRaisesRegex(ValueError, "index"):
            check_pin(3, b"changed", 0, 0)

    def test_incomplete_replay(self):
        for rows in ([], [{"remaining": 0}], [{"remaining": 38}, {"remaining": 1}]):
            with self.assertRaisesRegex(ValueError, "incomplete"):
                check_complete(rows)
        check_complete([{"remaining": 38}, {"remaining": 0}])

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
