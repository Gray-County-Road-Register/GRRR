"""Acquire thirty-fifth native DEM once for disjoint raw support only."""
import json
import runpy
import sys
import tempfile
import unittest
from pathlib import Path

import rasterio
from pyproj import Transformer, network

ROOT = Path(__file__).resolve().parent
thirty_fourth = runpy.run_path(str(ROOT / "thirty-fourth-native-dem-cohort.py"))
thirty_third = thirty_fourth["thirty_third"]
thirty_second = thirty_third["thirty_second"]
thirty_first = thirty_second["thirty_first"]
thirtieth = thirty_first["thirtieth"]
twenty_ninth = thirtieth["twenty_ninth"]
twenty_eighth = thirtieth["twenty_eighth"]
twenty_seventh = thirtieth["twenty_seventh"]
twenty_sixth = thirtieth["twenty_sixth"]
twenty_fifth = thirtieth["twenty_fifth"]
twenty_fourth = thirtieth["twenty_fourth"]
twenty_third = thirtieth["twenty_third"]
twenty_second = thirtieth["twenty_second"]
twenty_first = thirtieth["twenty_first"]
twentieth = thirtieth["twentieth"]
nineteenth = thirtieth["nineteenth"]
eighteenth = thirtieth["eighteenth"]
seventeenth = thirtieth["seventeenth"]
sixteenth = thirtieth["sixteenth"]
fifteenth = thirtieth["fifteenth"]
fourteenth = thirtieth["fourteenth"]
thirteenth, twelfth, eleventh, tenth, ninth, eighth, seventh, sixth, fifth, fourth, third, batch = (thirtieth[k] for k in ("thirteenth","twelfth","eleventh","tenth","ninth","eighth","seventh","sixth","fifth","fourth","third","batch"))
SOURCE = "63e72fdbd34efa0476ae83b3"
URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x39y421_KS_StatewideFordGray_2018_A18.tif"
SIZE = 127356242
EXCLUDED_SHA = "a94b8506f1fb70e4c30242350d15960dd763d7c2cc116d55052af5d1ccb89c95"
# Pinned Rust replay artifact 17299382376; verified checkpoint delta.
THIRTY_FOURTH_IDS = """141324772843 14132477291546 14132477291548"""

def thirty_fourth_ids():
    raw = THIRTY_FOURTH_IDS.split()
    ids = {"ng911:" + s for s in raw}
    if len(raw) != 3 or len(ids) != 3:
        raise ValueError("Frozen thirty-fourth cohort IDs changed")
    return ids

def exclusions(plan):
    prior, added = thirty_fourth["exclusions"](plan), thirty_fourth_ids()
    if len(prior) != 1757 or prior & added:
        raise ValueError("Overlapping prior cohort")
    ids = prior | added
    third["require_sha"](batch["canonical"](sorted(ids)), EXCLUDED_SHA, "all prior IDs")
    if len(ids) != 1760 or not ids <= {r["roadId"] for r in plan["segments"]}:
        raise ValueError("Prior cohort union changed")
    return ids

cohorts = fourteenth["cohorts"]

# Original Rust acquisition artifact 17302191039; replay required.
RASTER_SHA = "33e5d02385c2a4a4e47ac3284fd8a452a117e95fddfb8f7c96e21a19439c9a14"
PINS = ((3, 3, "2ca32851bf2890eada3eb92cddd0c4c9a1b675294eb00992f221dcbe654ef99a"),)

def check_pin(index, selection, eligible, count):
    if not PINS:
        return
    if not 1 <= index <= len(PINS):
        raise ValueError("Unexpected thirty-fifth cohort index")
    expected_count, expected_eligible, digest = PINS[index - 1]
    if (count, eligible) != (expected_count, expected_eligible):
        raise ValueError("Pinned thirty-fifth cohort count changed")
    third["require_sha"](selection, digest, "thirty-fifth cohort selection")

def check_complete(summary):
    if not summary or summary[-1]["remaining"] != 0 or (PINS and len(summary) != len(PINS)):
        raise ValueError("Thirty-fifth cohort incomplete")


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
                    *[p[2] for p in eighth["PINS"]], *[p[2] for p in ninth["PINS"]], *[p[2] for p in tenth["PINS"]], *[p[2] for p in eleventh["PINS"]], *[p[2] for p in twelfth["PINS"]], *[p[2] for p in thirteenth["PINS"]], *[p[2] for p in fourteenth["PINS"]], *[p[2] for p in fifteenth["PINS"]], *[p[2] for p in sixteenth["PINS"]], *[p[2] for p in seventeenth["PINS"]], *[p[2] for p in eighteenth["PINS"]], *[p[2] for p in nineteenth["PINS"]], *[p[2] for p in twentieth["PINS"]], *[p[2] for p in twenty_first["PINS"]], *[p[2] for p in twenty_second["PINS"]], *[p[2] for p in twenty_third["PINS"]], *[p[2] for p in twenty_fourth["PINS"]], *[p[2] for p in twenty_fifth["PINS"]], *[p[2] for p in twenty_sixth["PINS"]], *[p[2] for p in twenty_seventh["PINS"]], *[p[2] for p in twenty_eighth["PINS"]], *[p[2] for p in twenty_ninth["PINS"]], *[p[2] for p in thirtieth["PINS"]], *[p[2] for p in thirty_first["PINS"]], *[p[2] for p in thirty_second["PINS"]], *[p[2] for p in thirty_third["PINS"]], *[p[2] for p in thirty_fourth["PINS"]]]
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
                           "catalogCandidateCount":3, "asset":asset, "header":header,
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
        self.assertEqual(len(thirty_fourth_ids()), 3)
        self.assertFalse(thirty_fourth_ids() & thirty_fourth["thirty_third_ids"]())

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
        self.assertEqual(PINS[0][:2], (3, 3))
        with self.assertRaises(ValueError):
            check_pin(1, b"candidate", 3, 3)
        with self.assertRaisesRegex(ValueError, "count changed"):
            check_pin(1, b"candidate", 2, 3)
        with self.assertRaisesRegex(ValueError, "index"):
            check_pin(2, b"candidate", 3, 3)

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
