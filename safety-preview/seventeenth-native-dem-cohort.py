"""Acquire seventeenth native DEM once for disjoint raw support only."""
import json
import runpy
import sys
import tempfile
import unittest
from pathlib import Path

import rasterio
from pyproj import Transformer, network

ROOT = Path(__file__).resolve().parent
sixteenth = runpy.run_path(str(ROOT / "sixteenth-native-dem-cohort.py"))
fifteenth = sixteenth["fifteenth"]
fourteenth = fifteenth["fourteenth"]
thirteenth, twelfth, eleventh, tenth, ninth, eighth, seventh, sixth, fifth, fourth, third, batch = (fourteenth[k] for k in ("thirteenth","twelfth","eleventh","tenth","ninth","eighth","seventh","sixth","fifth","fourth","third","batch"))
SOURCE = "63e7304bd34efa0476ae83e9"
URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x36y418_KS_StatewideFordGray_2018_A18.tif"
SIZE = 258249714
EXCLUDED_SHA = "ebdc8f2243bb69d325e50ab7c0813dd4bf67585aa22a68f8d9bab54a95984bcf"
# Pinned Rust replay artifact 17189722854; verified checkpoint delta.
SIXTEENTH_IDS = """141324772820 141324772822 1413247728372 1413247728553 1413247728554 1413247728556 1413247728557 1413247728992 14132477291303 14132477291304 14132477291305 14132477291307 14132477291308 14132477291309 14132477291311 14132477291312 14132477291313 14132477291370 14132477291371 14132477291372 14132477291373 14132477291432 14132477291440 14132477291582 14132477291585 14132477291586 14132477291588 14132477291589 14132477291590 14132477291591 14132477291592 14132477291744 14132477291745 14132477291748 14132477291749 14132477291750 14132477291751 14132477291752 14132477291753 14132477291754 14132477291757"""

def sixteenth_ids():
    raw = SIXTEENTH_IDS.split()
    ids = {"ng911:" + s for s in raw}
    if len(raw) != 41 or len(ids) != 41:
        raise ValueError("Frozen sixteenth cohort IDs changed")
    return ids

def exclusions(plan):
    prior, added = sixteenth["exclusions"](plan), sixteenth_ids()
    if len(prior) != 1388 or prior & added:
        raise ValueError("Overlapping prior cohort")
    ids = prior | added
    third["require_sha"](batch["canonical"](sorted(ids)), EXCLUDED_SHA, "all prior IDs")
    if len(ids) != 1429 or not ids <= {r["roadId"] for r in plan["segments"]}:
        raise ValueError("Prior cohort union changed")
    return ids

cohorts = fourteenth["cohorts"]

# Pinned from verified first-acquisition artifact 17192324104 (run 50221111767).
RASTER_SHA = "67a30dba5e35234b7b33c35439b49fed661abfc5d9803f9092ea6754e854b054"
PINS = ((40, 40, "21cf74a0b42ec161f14e5bb382aa75aa9d795bbaa381fc0c671967732a2b78fd"),)

def check_pin(index, selection, eligible, count):
    if not PINS:
        return
    if not 1 <= index <= len(PINS):
        raise ValueError("Unexpected seventeenth cohort index")
    expected_count, expected_eligible, digest = PINS[index - 1]
    if (count, eligible) != (expected_count, expected_eligible):
        raise ValueError("Pinned seventeenth cohort count changed")
    third["require_sha"](selection, digest, "seventeenth cohort selection")

def check_complete(summary):
    if not summary or summary[-1]["remaining"] != 0 or (PINS and len(summary) != len(PINS)):
        raise ValueError("Seventeenth cohort incomplete")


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
                    *[p[2] for p in eighth["PINS"]], *[p[2] for p in ninth["PINS"]], *[p[2] for p in tenth["PINS"]], *[p[2] for p in eleventh["PINS"]], *[p[2] for p in twelfth["PINS"]], *[p[2] for p in thirteenth["PINS"]], *[p[2] for p in fourteenth["PINS"]], *[p[2] for p in fifteenth["PINS"]], *[p[2] for p in sixteenth["PINS"]]]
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
                           "catalogCandidateCount":40, "asset":asset, "header":header,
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
        self.assertEqual(len(sixteenth_ids()), 41)
        self.assertFalse(sixteenth_ids() & sixteenth["fifteenth_ids"]())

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
        self.assertEqual(len(RASTER_SHA), 64)
        self.assertEqual(len(PINS), 1)
        self.assertEqual(PINS[0][:2], (40, 40))
        with self.assertRaisesRegex(ValueError, "Unexpected"):
            check_pin(2, b"candidate", 40, 40)
        with self.assertRaisesRegex(ValueError, "count changed"):
            check_pin(1, b"candidate", 39, 40)
        with self.assertRaises(ValueError):
            check_pin(1, b"candidate", 40, 40)
        with self.assertRaisesRegex(ValueError, "incomplete"):
            check_complete([{"remaining": 1}, {"remaining": 0}])

    def test_incomplete_acquisition(self):
        for rows in ([], [{"remaining": 1}]):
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
