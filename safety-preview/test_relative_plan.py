"""Offline fixtures for the metadata-only FordGray road inventory."""
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest

from relative_plan import BASE, PROJECT, build, run


def fixture(*pieces):
    products = [dict(sourceId=key, title=f"USGS 1 Meter 14 {tile} {PROJECT}",
                     downloadURL=f"{BASE}USGS_1M_14_{tile}_{PROJECT}.tif",
                     format="GeoTIFF", sizeInBytes=100)
                for key, tile in (("a", "x37y421"), ("b", "x38y421"))]
    products.append(dict(sourceId="z", title="Other edition", downloadURL="https://example.org/other.tif"))
    catalog = dict(schemaVersion=1, countyFips="20069", catalogStatus="candidate-inventory-only",
                   products=products, total=3)
    lines = []
    for i, parts in enumerate(pieces):
        intervals = [dict(start=k/len(parts), end=(k+1)/len(parts), sourceIds=list(keys))
                     for k, keys in enumerate(parts)]
        lines.append(dict(vertexIndex=i, startLonLat=[i, 0], endLonLat=[i+1, 0], insideCatalogQuery=True,
                          intervals=intervals, touches=[]))
    plan = dict(schemaVersion=1, countyFips="20069", status="catalog-rectangle-candidates-only",
                candidateProducts=deepcopy(products), segments=[dict(roadId="ng911:1", pieces=lines)],
                summary=dict(roads=1, linePieces=len(lines), catalogProducts=3, roadCandidateProducts=3))
    return plan, catalog


class RelativePlanTests(unittest.TestCase):
    def test_entire_candidate_is_intersection_across_all_pieces(self):
        for segments, state, whole in [
            ((["az"],), "single", ["a"]),
            ((["a", "ab"], ["ab"]), "single-with-alternatives", ["a"]),
            ((["azb"], ["ab"]), "multiple-whole", ["a", "b"]),
            ((["a"], ["b"]), "split-required", []),
            ((["a", "ab", "b"],), "split-required", []),
            ((["a", "z", "b"],), "unknown", []),
        ]:
            with self.subTest(state=state, inputs=segments):
                result = build(*fixture(*segments))
                road = result["segments"][0]
                self.assertEqual((road["status"], road["wholeCandidateIds"]), (state, whole))
                self.assertEqual(result["summary"]["roadCategories"][state], 1)
                self.assertEqual(result["summary"]["selectedDeclaredBytes"], 200)
                self.assertEqual(result["excludedSourceIds"], ["z"])
                self.assertFalse(result["rasterCoverageVerified"])
                self.assertFalse(result["relativeAccuracyVerified"])

    def test_corner_cannot_cover_a_missing_interval(self):
        plan, catalog = fixture(["az", "z"])
        plan["segments"][0]["pieces"][0]["touches"] = [dict(t=.5, sourceId="b")]
        result = build(plan, catalog)
        self.assertEqual(result["summary"]["roadsWithGap"], 1)
        self.assertEqual(result["summary"]["roadsWithOverlap"], 0)
        self.assertEqual(result["sources"][0]["partialRoadIds"], ["ng911:1"])
        self.assertEqual(result["sources"][1]["touchOnlyRoadIds"], ["ng911:1"])
        self.assertFalse(result["sources"][1]["pieceCount"])

    def test_outside_query_stays_unknown(self):
        plan, catalog = fixture(["a"])
        plan["segments"][0]["pieces"][0]["insideCatalogQuery"] = False
        result = build(plan, catalog)
        self.assertEqual(result["segments"][0]["status"], "unknown")
        self.assertEqual(result["summary"]["roadsWithWholeCandidate"], 0)
        self.assertEqual(result["summary"]["roadsOutsideQuery"], 1)

    def test_integrity(self):
        for changes in ({"start": .1}, {"end": .4}, {"end": float("nan")},
                        {"sourceIds": ["a", "a"]}, {"sourceIds": ["missing"]}):
            plan, catalog = fixture(["a", "b"])
            plan["segments"][0]["pieces"][0]["intervals"][0].update(changes)
            with self.assertRaises(ValueError):
                build(plan, catalog)
        plan, catalog = fixture(["a"])
        plan["candidateProducts"][0]["title"] = "wrong"
        with self.assertRaises(ValueError):
            build(plan, catalog)
        catalog["products"][0]["title"] = "wrong"
        with self.assertRaises(ValueError):
            build(plan, catalog)

    def test_input_files_bound_to_hashes(self):
        plan, catalog = fixture(["az"])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "road-terrain-plan.json"
            c = path.with_name("catalog.json")
            roads = path.with_name("roads.geojson")
            roads.write_bytes(b"road-fixture")
            c.write_bytes(json.dumps(catalog).encode())
            plan["sourceHashes"] = dict(catalogSha256=sha256(c.read_bytes()).hexdigest(),
                                        roadsSha256=sha256(roads.read_bytes()).hexdigest())
            path.write_bytes(json.dumps(plan).encode())
            self.assertEqual(run(path)["sourceHashes"]["planSha256"], sha256(path.read_bytes()).hexdigest())
            self.assertTrue(run(path, roads_path=roads)["registryHashRechecked"])
            roads.write_bytes(b"mutated")
            with self.assertRaises(ValueError):
                run(path, roads_path=roads)
            c.write_bytes(c.read_bytes()+b" ")
            with self.assertRaises(ValueError):
                run(path)


if __name__ == "__main__":
    unittest.main()
