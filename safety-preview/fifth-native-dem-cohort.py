"""Acquire next native DEM once; bounded disjoint raw support only."""
import json
import runpy
import sys
import tempfile
import unittest
from pathlib import Path

import rasterio
from pyproj import Transformer, network

ROOT = Path(__file__).resolve().parent
fourth = runpy.run_path(str(ROOT / "fourth-native-dem-cohort.py"))
third, batch = fourth["third"], fourth["batch"]
SOURCE = "63e73029d34efa0476ae83db"
URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x37y417_KS_StatewideFordGray_2018_A18.tif"
SIZE = 241832811
EXCLUDED_SHA = "8375d4fc6a39bb0f31292325c9442e55a062a10ed666d56e4233d78f7e7442dc"
# Frozen 337 new IDs from exact-head artifact 17078182842 (all four selections).
# Prefix compression is lossless; check the complete union against its byte hash.
RANGES = {
    "1413247728": "7,23,77-83,141-144,151-152,193-202,276-280,282-290,321,337-338,366-371,373-374,382-386,393-395,399-407,416-419,449,471-473,502-509,513-514,540-542,544-546,611-613,677,680-681,704,712-718,729-730,733,735-739,742,748-752,762,817,841,899,913-914,927-935,943-947,958-967,1027-1034,1056-1062",
    "1413247729": "1077-1078,1086-1087,1161-1169,1177-1189,1195-1200,1204,1225-1226,1246-1249,1255-1263,1275,1280-1296,1409,1417,1443,1458-1460,1472,1504-1508,1552-1553,1580,1609-1626,1634,1673-1693,1815-1816,1822-1826,1864,1868-1869,1871-1872,1874-1875,1884-1886,1890-1892,1894-1896,1900-1903,1909,1915,1920-1922,1925,1930",
}
OTHER = """
14134786621926 14134786621927 14134786621928 14134786621929
15137000591925 15137000591926 15137000591927 15137055031929
15137239611822 15439408461087 15439408461927 15439408461949
15439408461951 15439408461952 15439408461953 15439408461954
15439408461955 1543940846419
""".split()
MAX_BATCHES = 3
# Verified archive 17082626526; byte-level replay pins, not engineering approval.
RASTER_SHA = "cafdc4f50fcd670a2b71b35c0aeb9b5a011edb182d3977edc2e40a60f90f5775"
PINS = (
    (100, 238, "f25ac8ffc380e62dd5af3f327cbf385344f188d49091f6b69b92aeaea54258a7"),
    (100, 138, "d1953c9ceafddda1393ea53fe71776f2a618861fcede3aaf166fcf05227fab8a"),
    (38, 38, "032d09cae986dd90b866cd8e608e251f658997817a82f06f4ef977ae5c3384e2"),
)


def check_pin(index, selection, eligible, count):
    if not 1 <= index <= len(PINS):
        raise ValueError("Unexpected cohort index")
    expected_count, expected_eligible, digest = PINS[index - 1]
    if (count, eligible) != (expected_count, expected_eligible):
        raise ValueError("Pinned cohort count changed")
    third["require_sha"](selection, digest, "fifth cohort selection")


def check_complete(summary):
    if len(summary) != len(PINS) or summary[-1]["remaining"] != 0:
        raise ValueError("Pinned cohort replay incomplete")


def fourth_ids():
    raw = list(OTHER)
    for prefix, ranges in RANGES.items():
        for item in ranges.split(","):
            lo, _, hi = item.partition("-")
            raw.extend(prefix + str(i) for i in range(int(lo), int(hi or lo) + 1))
    ids = {"ng911:" + s for s in raw}
    if len(raw) != 337 or len(ids) != 337:
        raise ValueError("Frozen fourth cohort IDs changed")
    return ids


def exclusions(plan):
    prior = fourth["exclusions"](plan)
    added = fourth_ids()
    if len(prior) != 126 or prior & added:
        raise ValueError("Overlapping prior cohort")
    ids = prior | added
    third["require_sha"](batch["canonical"](sorted(ids)), EXCLUDED_SHA, "all prior IDs")
    if len(ids) != 463 or not ids <= {r["roadId"] for r in plan["segments"]}:
        raise ValueError("Prior cohort union changed")
    return ids


def cohorts(segments, excluded, bounds, transform):
    used = set(excluded)
    expected = None
    for i in range(1, MAX_BATCHES + 1):
        chosen, count = third["select"](segments, used, bounds, transform)
        if expected is not None and count != expected:
            raise ValueError("Eligible count changed unexpectedly")
        ids = {r["roadId"] for r in chosen}
        if not count:
            if i == 1:
                raise ValueError("No eligible new roads")
            break
        if not ids or len(ids) != len(chosen) or ids & used or len(ids) > count:
            raise ValueError("Invalid new cohort")
        yield i, chosen, count, sorted(used)
        used.update(ids)
        expected = count - len(ids)
        if expected == 0:
            break


def main(roads_path, plan_path, out):
    network.set_network_enabled(False)
    third["require_sha"](roads_path.read_bytes(), third["ROAD_SHA"], "road source")
    raw = plan_path.read_bytes()
    third["require_sha"](raw, third["PLAN_SHA"], "prior plan")
    plan = json.loads(raw)
    excluded = exclusions(plan)
    out.mkdir(exist_ok=False)
    prior_hashes = [batch["FIRST"][4], batch["SECOND"][4], third["SELECTION_SHA"],
                    fourth["SELECTION_SHA"], *[p[2] for p in fourth["CONTINUATION_PINS"]]]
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
                           "catalogCandidateCount":238, "asset":asset, "header":header,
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
        self.assertEqual(len(fourth_ids()),337)

    def test_disjoint_and_bounded(self):
        roads = [{"roadId":f"r{i:03d}","pieces":[{"vertexIndex":0,
                  "startLonLat":[2,2],"endLonLat":[5,5],"insideCatalogQuery":True}]}
                 for i in range(239)]
        rows = list(cohorts(roads,{"r000"},(0,0,10,10),lambda x,y:(x,y)))
        self.assertEqual([len(x[1]) for x in rows],[100,100,38])
        ids = [r["roadId"] for x in rows for r in x[1]]
        self.assertEqual(len(set(ids)),238)
        self.assertNotIn("r000",ids)
        self.assertEqual([len(x[3]) for x in rows],[1,101,201])

    def test_pin_rejects_changed_counts_and_bytes(self):
        with self.assertRaisesRegex(ValueError, "count changed"):
            check_pin(1, b"changed", 237, 100)
        with self.assertRaises(ValueError):
            check_pin(1, b"changed", 238, 100)
        with self.assertRaisesRegex(ValueError, "index"):
            check_pin(4, b"changed", 0, 0)

    def test_incomplete_replay(self):
        for rows in ([], [{"remaining": 0}], [{"remaining": 138}, {"remaining": 38}, {"remaining": 1}]):
            with self.assertRaisesRegex(ValueError, "incomplete"):
                check_complete(rows)
        check_complete([{"remaining": 138}, {"remaining": 38}, {"remaining": 0}])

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
