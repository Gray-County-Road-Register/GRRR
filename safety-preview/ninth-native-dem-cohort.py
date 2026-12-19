"""Acquire ninth native DEM once for disjoint raw support only."""
import json
import runpy
import sys
import tempfile
import unittest
from pathlib import Path

import rasterio
from pyproj import Transformer, network

ROOT = Path(__file__).resolve().parent
eighth = runpy.run_path(str(ROOT / "eighth-native-dem-cohort.py"))
seventh, sixth, fifth, fourth, third, batch = (eighth[k] for k in ("seventh", "sixth", "fifth", "fourth", "third", "batch"))
SOURCE = "63e73005d34efa0476ae83cb"
URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x38y417_KS_StatewideFordGray_2018_A18.tif"
SIZE = 245379953
EXCLUDED_SHA = "39fc6ab865effb4e142eba5797ebb1dc468ea245f92f7593e60cacbb222d8d3a"
# Exact-head replay archive 17113886193.
SUFFIXES = {
    "1413247728": "1053 1054 1055 174 208 209 212 257 259 260 261 381 387 481 482 483 484 485 486 65 66 67 68 71 72 73 74 75 76 781 782 783 806 807 823 824",
    "1413247729": "1150 1151 1152 1153 1154 1155 1156 1157 1158 1159 1209 1235 1238 1239 1240 1241 1242 1243 1503 1608 1632 1633 1635 1817 1818 1819 1820 1821 1847 1870 1879 1898 1899 1905",
    "1458313583": "3841"
}


def eighth_ids():
    raw = [prefix + s for prefix, suffixes in SUFFIXES.items() for s in suffixes.split()]
    ids = {"ng911:" + s for s in raw}
    if len(raw) != 71 or len(ids) != 71:
        raise ValueError("Frozen eighth cohort IDs changed")
    return ids


def exclusions(plan):
    prior, added = eighth["exclusions"](plan), eighth_ids()
    if len(prior) != 954 or prior & added:
        raise ValueError("Overlapping prior cohort")
    ids = prior | added
    third["require_sha"](batch["canonical"](sorted(ids)), EXCLUDED_SHA, "all prior IDs")
    if len(ids) != 1025 or not ids <= {r["roadId"] for r in plan["segments"]}:
        raise ValueError("Prior cohort union changed")
    return ids


cohorts = eighth["cohorts"]


# Verified acquisition archive 17121524462; pins authorize raw replay only.
RASTER_SHA = "e792a75013db4672944bfa3da3c4441778c68aa5e904583df1de628f3e7c9c5f"
PINS = (
    (66, 66, "2b00c15a7e5a318da312976b99775309c2acbd7275f47d101ba6382419167410"),
)


def check_pin(index, selection, eligible, count):
    if not 1 <= index <= len(PINS):
        raise ValueError("Unexpected ninth cohort index")
    expected_count, expected_eligible, digest = PINS[index - 1]
    if (count, eligible) != (expected_count, expected_eligible):
        raise ValueError("Pinned ninth cohort count changed")
    third["require_sha"](selection, digest, "ninth cohort selection")


def check_complete(summary):
    if len(summary) != len(PINS) or summary[-1]["remaining"] != 0:
        raise ValueError("Pinned ninth cohort replay incomplete")


def main(roads_path, plan_path, out):
    network.set_network_enabled(False)
    third["require_sha"](roads_path.read_bytes(), third["ROAD_SHA"], "road source")
    raw = plan_path.read_bytes()
    third["require_sha"](raw, third["PLAN_SHA"], "prior plan")
    plan = json.loads(raw)
    excluded = exclusions(plan)
    out.mkdir(exist_ok=False)
    prior_hashes = [batch["FIRST"][4], batch["SECOND"][4], third["SELECTION_SHA"],
                    fourth["SELECTION_SHA"], *[p[2] for p in fourth["CONTINUATION_PINS"]], *[p[2] for p in fifth["PINS"]], *[p[2] for p in sixth["PINS"]], *[p[2] for p in seventh["PINS"]],
                    *[p[2] for p in eighth["PINS"]]]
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
                           "catalogCandidateCount":66, "asset":asset, "header":header,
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
        self.assertEqual(len(eighth_ids()), 71)
        self.assertFalse(eighth_ids() & eighth["seventh_ids"]())

    def test_bounded_new_cohorts(self):
        roads = [{"roadId":f"r{i:03d}","pieces":[{"vertexIndex":0,
                  "startLonLat":[2,2],"endLonLat":[5,5],"insideCatalogQuery":True}]}
                 for i in range(116)]
        rows = list(cohorts(roads,{"r000"},(0,0,10,10),lambda x,y:(x,y)))
        self.assertEqual([len(x[1]) for x in rows],[100,15])
        ids = [r["roadId"] for x in rows for r in x[1]]
        self.assertEqual(len(set(ids)),115)
        self.assertNotIn("r000",ids)

    def test_no_duplicate_inputs(self):
        road = {"roadId":"r", "pieces":[]}
        with self.assertRaisesRegex(ValueError,"Duplicate"):
            list(cohorts([road,road],set(),(0,0,10,10),lambda x,y:(x,y)))

    def test_pin_rejects_changed_counts_and_bytes(self):
        with self.assertRaisesRegex(ValueError, "count changed"):
            check_pin(1, b"changed", 65, 66)
        with self.assertRaises(ValueError):
            check_pin(1, b"changed", 66, 66)
        with self.assertRaisesRegex(ValueError, "index"):
            check_pin(2, b"changed", 66, 66)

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
