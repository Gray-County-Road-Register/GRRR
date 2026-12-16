import copy
import runpy
import unittest
from pathlib import Path

m = runpy.run_path(str(Path(__file__).with_name("terrain-road-second-pair.py")))
prior = sorted(m["PRIOR"])


def fixture():
    ids = prior + ["a", "b", "c", "d"]
    products = [{"sourceId": k, "sizeInBytes": 100, "downloadURL": "https://example.invalid/" + k + ".tif",
                 "bounds": [0, 0, 2 if k == "d" else 1, 1]} for k in ids]
    def road(name, length, pair):
        return {"roadId": name, "pieces": [{"vertexIndex": 0, "startLonLat": [0, 0], "endLonLat": [length, 0],
                     "intervals": [{"start": 0, "end": 1, "sourceIds": pair}]}]}
    return {"countyFips": "20069", "status": "catalog-rectangle-candidates-only", "candidateProducts": products,
            "segments": [road("prior", 10, prior), road("mixed", 9, [prior[0], "d"]),
                         road("equal", 5, ["a", "b"]), road("unequal", 1, ["c", "d"])]}


class SelectionTests(unittest.TestCase):
    def test_unequal_disjoint_first(self):
        plan = fixture()
        original = copy.deepcopy(plan)
        derived, selected = m["eligible_plan"](plan)
        self.assertEqual(plan, original)
        self.assertEqual(selected["roadId"], "unequal")
        self.assertTrue(derived["selectionFilter"]["requireUnequalCatalogRectangles"])

    def test_equal_rectangles_fallback(self):
        plan = fixture()
        plan["segments"].pop()
        derived, selected = m["eligible_plan"](plan)
        self.assertEqual(selected["roadId"], "equal")
        self.assertFalse(derived["selectionFilter"]["requireUnequalCatalogRectangles"])

    def test_no_disjoint_pair_fails(self):
        plan = fixture()
        plan["segments"] = plan["segments"][:2]
        with self.assertRaisesRegex(ValueError, "No bounded disjoint pair"):
            m["eligible_plan"](plan)

    def test_oversized_pair_does_not_override_cap(self):
        plan = fixture()
        next(p for p in plan["candidateProducts"] if p["sourceId"] == "d")["sizeInBytes"] = 10**10
        _, selected = m["eligible_plan"](plan)
        self.assertEqual(selected["roadId"], "equal")


if __name__ == "__main__":
    unittest.main()
