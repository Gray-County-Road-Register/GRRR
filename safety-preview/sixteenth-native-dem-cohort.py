"""Acquire sixteenth native DEM once for disjoint raw support only."""
import json
import runpy
import sys
import tempfile
import unittest
from pathlib import Path

import rasterio
from pyproj import Transformer, network

ROOT = Path(__file__).resolve().parent
fifteenth = runpy.run_path(str(ROOT / "fifteenth-native-dem-cohort.py"))
fourteenth = fifteenth["fourteenth"]
thirteenth, twelfth, eleventh, tenth, ninth, eighth, seventh, sixth, fifth, fourth, third, batch = (fourteenth[k] for k in ("thirteenth","twelfth","eleventh","tenth","ninth","eighth","seventh","sixth","fifth","fourth","third","batch"))
SOURCE = "63e73020d34efa0476ae83d5"
URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x37y420_KS_StatewideFordGray_2018_A18.tif"
SIZE = 235553760
EXCLUDED_SHA = "f40ffee706a33d0f224701b89cdf7db129b6d401353a12ccce339373634b7cd8"
# Pinned Rust replay artifact 17185558431: ZIP and selection verified.
FIFTEENTH_IDS = """140979660513 1409796605972 1409796605973 1409796605974 1409796605975 1413247728213 1413247728214 1413247728215 1413247728217 1413247728226 1413247728576 1413247728577 1413247728578 1413247728579 1413247728580 1413247728581 1413247728582 1413247728583 1413247728584 1413247728586 141324772864 141324772869 141324772870 14132477291098 14132477291099 14132477291100 14132477291101 14132477291102 14132477291126 14132477291340 14132477291341 14132477291476 14132477291477 14132477291478 14132477291480 14132477291518 14132477291778 14132477291779 14132477291780 14132477291781 14132477291782 14132477291783"""

def fifteenth_ids():
    raw = FIFTEENTH_IDS.split()
    ids = {"ng911:" + s for s in raw}
    if len(raw) != 42 or len(ids) != 42:
        raise ValueError("Frozen fifteenth cohort IDs changed")
    return ids

def exclusions(plan):
    prior, added = fifteenth["exclusions"](plan), fifteenth_ids()
    if len(prior) != 1346 or prior & added:
        raise ValueError("Overlapping prior cohort")
    ids = prior | added
    third["require_sha"](batch["canonical"](sorted(ids)), EXCLUDED_SHA, "all prior IDs")
    if len(ids) != 1388 or not ids <= {r["roadId"] for r in plan["segments"]}:
        raise ValueError("Prior cohort union changed")
    return ids

cohorts = fourteenth["cohorts"]

# Verified first-acquisition artifact 17186435489, run 50205671466.
RASTER_SHA = "fee3629059ec23314afc55d3ac8363865b6f1a5e4c5591a7065a2371f74f3447"
PINS = ((41, 41, "923c1a1e57db6dbe96f1af8e1e7b33d82adf94ffece4bd6c6721361dc4618017"),)

def check_pin(index, selection, eligible, count):
    if not PINS:
        return
    if not 1 <= index <= len(PINS):
        raise ValueError("Unexpected sixteenth cohort index")
    expected_count, expected_eligible, digest = PINS[index - 1]
    if (count, eligible) != (expected_count, expected_eligible):
        raise ValueError("Pinned sixteenth cohort count changed")
    third["require_sha"](selection, digest, "sixteenth cohort selection")

def check_complete(summary):
    if not summary or summary[-1]["remaining"] != 0 or (PINS and len(summary) != len(PINS)):
        raise ValueError("Sixteenth cohort incomplete")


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
                    *[p[2] for p in eighth["PINS"]], *[p[2] for p in ninth["PINS"]], *[p[2] for p in tenth["PINS"]], *[p[2] for p in eleventh["PINS"]], *[p[2] for p in twelfth["PINS"]], *[p[2] for p in thirteenth["PINS"]], *[p[2] for p in fourteenth["PINS"]], *[p[2] for p in fifteenth["PINS"]]]
    summary = []
    with tempfile.TemporaryDirectory() as temp:
        tile = Path(temp) / "native.tif"
        asset = batch["mask"]["pilot"]["fetch_asset"](URL, tile, batch["mask"]["CAP"])
        if RASTER_SHA is not None and asset["sha256"] != RASTER_SHA:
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
                receipt = {"status":"checksum-pinned-raw-candidate" if PINS and RASTER_SHA else "first-acquisition-raw-candidate", "sourceId":SOURCE,
                           "catalogSHA256":fourth["CATALOG_SHA"], "catalogArtifactId":16985495335,
                           "catalogCandidateCount":41, "asset":asset, "header":header,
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
                          "selectionIndependentlyPinned":False,"selectionChecksumPinned":bool(PINS),
                          "rasterChecksumPinned":RASTER_SHA is not None}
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
        self.assertEqual(len(fifteenth_ids()), 42)
        self.assertFalse(fifteenth_ids() & fifteenth["fourteenth_ids"]())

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

    def test_acquisition_pins(self):
        self.assertEqual(RASTER_SHA, "fee3629059ec23314afc55d3ac8363865b6f1a5e4c5591a7065a2371f74f3447")
        self.assertEqual(PINS, ((41, 41, "923c1a1e57db6dbe96f1af8e1e7b33d82adf94ffece4bd6c6721361dc4618017"),))
        with self.assertRaisesRegex(ValueError, "count changed"):
            check_pin(1, b"candidate", 40, 41)
        with self.assertRaisesRegex(ValueError, "count changed"):
            check_pin(1, b"candidate", 41, 40)
        with self.assertRaises(ValueError):
            check_pin(1, b"candidate", 41, 41)
        for index in (0, 2):
            with self.assertRaisesRegex(ValueError, "Unexpected"):
                check_pin(index, b"candidate", 41, 41)

    def test_incomplete_acquisition(self):
        for rows in ([], [{"remaining": 1}]):
            with self.assertRaisesRegex(ValueError, "incomplete"):
                check_complete(rows)
        check_complete([{"remaining": 0}])
        with self.assertRaisesRegex(ValueError, "incomplete"):
            check_complete([{"remaining": 0}, {"remaining": 0}])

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
