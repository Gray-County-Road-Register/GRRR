"""Acquire eighteenth native DEM once for disjoint raw support only."""
import json
import runpy
import sys
import tempfile
import unittest
from pathlib import Path

import rasterio
from pyproj import Transformer, network

ROOT = Path(__file__).resolve().parent
seventeenth = runpy.run_path(str(ROOT / "seventeenth-native-dem-cohort.py"))
sixteenth = seventeenth["sixteenth"]
fifteenth = sixteenth["fifteenth"]
fourteenth = fifteenth["fourteenth"]
thirteenth, twelfth, eleventh, tenth, ninth, eighth, seventh, sixth, fifth, fourth, third, batch = (fourteenth[k] for k in ("thirteenth","twelfth","eleventh","tenth","ninth","eighth","seventh","sixth","fifth","fourth","third","batch"))
SOURCE = "63e7303fd34efa0476ae83e5"
URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x36y420_KS_StatewideFordGray_2018_A18.tif"
SIZE = 244409768
EXCLUDED_SHA = "2729d069ab152390a5ae3f9686c98a4aa09ab10fbfd39cd5eef2d4023bf72766"
# Pinned Rust replay artifact 17196872203; verified checkpoint delta.
SEVENTEENTH_IDS = """14132477281021 1413247728223 1413247728224 1413247728227 1413247728228 1413247728229 1413247728230 1413247728231 1413247728235 1413247728236 1413247728239 1413247728240 1413247728241 1413247728242 1413247728243 1413247728244 1413247728301 141324772837 1413247728411 1413247728412 1413247728413 1413247728592 1413247728593 1413247728678 1413247728683 1413247728684 1413247728686 1413247728829 1413247728860 1413247728915 1413247728916 14132477291544 14132477291597 14132477291708 14132477291709 14132477291717 14132477291724 14132477291746 14132477291771 14132477291860"""

def seventeenth_ids():
    raw = SEVENTEENTH_IDS.split()
    ids = {"ng911:" + s for s in raw}
    if len(raw) != 40 or len(ids) != 40:
        raise ValueError("Frozen seventeenth cohort IDs changed")
    return ids

def exclusions(plan):
    prior, added = seventeenth["exclusions"](plan), seventeenth_ids()
    if len(prior) != 1429 or prior & added:
        raise ValueError("Overlapping prior cohort")
    ids = prior | added
    third["require_sha"](batch["canonical"](sorted(ids)), EXCLUDED_SHA, "all prior IDs")
    if len(ids) != 1469 or not ids <= {r["roadId"] for r in plan["segments"]}:
        raise ValueError("Prior cohort union changed")
    return ids

cohorts = fourteenth["cohorts"]

# Pinned from verified first-acquisition artifact 17199059064 (run 50236375224).
RASTER_SHA = "dc8d75a5c6147530cf1d6d5b6ba671d3ec36a738da7d5b34416412f96f0653ee"
PINS = ((39, 39, "42ab8dc2beb40ae485474c711ba392bd3de60f2f6011ab8a6a383456b9cb3f63"),)

def check_pin(index, selection, eligible, count):
    if not PINS:
        return
    if not 1 <= index <= len(PINS):
        raise ValueError("Unexpected eighteenth cohort index")
    expected_count, expected_eligible, digest = PINS[index - 1]
    if (count, eligible) != (expected_count, expected_eligible):
        raise ValueError("Pinned eighteenth cohort count changed")
    third["require_sha"](selection, digest, "eighteenth cohort selection")

def check_complete(summary):
    if not summary or summary[-1]["remaining"] != 0 or (PINS and len(summary) != len(PINS)):
        raise ValueError("Eighteenth cohort incomplete")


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
                    *[p[2] for p in eighth["PINS"]], *[p[2] for p in ninth["PINS"]], *[p[2] for p in tenth["PINS"]], *[p[2] for p in eleventh["PINS"]], *[p[2] for p in twelfth["PINS"]], *[p[2] for p in thirteenth["PINS"]], *[p[2] for p in fourteenth["PINS"]], *[p[2] for p in fifteenth["PINS"]], *[p[2] for p in sixteenth["PINS"]], *[p[2] for p in seventeenth["PINS"]]]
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
                           "catalogCandidateCount":39, "asset":asset, "header":header,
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
        self.assertEqual(len(seventeenth_ids()), 40)
        self.assertFalse(seventeenth_ids() & seventeenth["sixteenth_ids"]())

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
        self.assertEqual(PINS[0][:2], (39, 39))
        with self.assertRaisesRegex(ValueError, "Unexpected"):
            check_pin(2, b"candidate", 39, 39)
        with self.assertRaisesRegex(ValueError, "count changed"):
            check_pin(1, b"candidate", 38, 39)
        with self.assertRaises(ValueError):
            check_pin(1, b"candidate", 39, 39)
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
