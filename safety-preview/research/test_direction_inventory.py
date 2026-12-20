import json
import unittest

from direction_inventory import inventory, junctions, report
from panel import ROOT


class Grid:
    def transform(self, x, y, errcheck):
        return x, y


def tee():
    # Arm 0 travels north toward the junction from the south. The target
    # to the west is on the left. Arm 2 uses the second part in reverse.
    return {
        "segments": [
            {"id": 0, "parts": [[[0, 0], [0, 0], [0, -200]]]},
            {"id": 1, "parts": [[[0, 0], [-200, 0]]]},
            {"id": 2, "parts": [[[5, 0], [6, 0]], [[200, 0], [0, 0]]]},
        ],
        "nodes": [{"id": "T", "xy": [0, 0], "grade": "unverified",
                   "legs": [{"id": 0, "part": 0, "end": "start"},
                            {"id": 1, "part": 0, "end": "start"},
                            {"id": 2, "part": 1, "end": "end"}]}],
    }


class DirectionInventoryTests(unittest.TestCase):
    def test_driver_side_is_inbound_and_reciprocal(self):
        data = tee()
        _, arms, pairs = next(junctions(data, Grid()))
        s, w, e = arms
        self.assertEqual(pairs[s, w], ("left",) * 3)
        self.assertEqual(pairs[w, s], ("right",) * 3)
        self.assertEqual(pairs[s, e], ("right",) * 3)
        self.assertEqual(pairs[e, w], ("geometryExcluded",) * 3)
        result = inventory(data, Grid())
        self.assertEqual((result["stablePairs"], result["nodesEveryObserver"]), (4, 1))
        data["nodes"][0]["legs"].reverse()
        self.assertEqual(result, inventory(data, Grid()))

    def test_short_part_counts_exact_station_but_does_not_extend(self):
        data = tee()
        data["segments"][2]["parts"][1][0] = [150, 0]
        result = inventory(data, Grid())
        self.assertEqual([r["armsReaching"] for r in result["stations"]], [3, 3, 2])
        self.assertEqual(result["stations"][2]["orderedPairs"]["shortPart"], 4)
        self.assertEqual((result["stablePairs"], result["representedObservers"]), (2, 2))
        self.assertEqual(result["nodesEveryObserver"], 0)

    def test_middle_station_can_change_the_result(self):
        data = tee()
        # The chord at 150 m dips under 90% of the walked distance.
        data["segments"][0]["parts"][0] = [[0, 0], [0, -125], [24, -132], [24, -200]]
        result = inventory(data, Grid())
        self.assertEqual([r["orderedPairs"]["left"] for r in result["stations"]], [2, 0, 2])
        self.assertEqual(result["stablePairs"], 0)

    def test_grade_conflict_and_complex_junction_are_counted_separately(self):
        data = tee()
        data["nodes"][0]["grade"] = "conflicting_elevation_codes"
        result = inventory(data, Grid())
        self.assertEqual(result["stations"][0]["orderedPairs"]["gradeConflict"], 6)
        self.assertEqual(result["stablePairs"], 0)
        data = tee()
        for i in (3, 4):
            data["segments"].append({"id": i, "parts": [[[0, 0], [i, 190]]]})
            data["nodes"][0]["legs"].append({"id": i, "part": 0, "end": "start"})
        result = inventory(data, Grid())
        self.assertEqual(result["stations"][0]["orderedPairs"]["complexJunction"], 20)
        self.assertEqual(result["representedNodes"], 0)

    def test_bad_identity_and_endpoint_do_not_reach_pair_counts(self):
        for update in ({"id": 1}, {"part": -1}, {"part": False}, {"end": "end"},
                       {"id": 30}, {"end": "north"}):
            with self.subTest(update=update), self.assertRaises(ValueError):
                data = tee()
                data["nodes"][0]["legs"][0].update(update)
                inventory(data, Grid())
        for point in ([0, 0], [0, float("nan")]):
            with self.assertRaises(ValueError):
                data = tee()
                data["segments"][0]["parts"][0][-1] = point
                inventory(data, Grid())

    def test_current_network_and_frozen_road_revision(self):
        current = report()
        self.assertTrue(current["candidateOnly"])
        self.assertFalse(current["crashesJoined"])
        for key in ("verifiedMovements", "fieldControl", "terrain", "sightDistance"):
            self.assertIsNone(current[key])
        frozen = json.loads((ROOT / "direction-inventory-reference.json").read_text())
        self.assertEqual(current["crs"]["target"], 6468)
        inv = current["inventory"]
        self.assertEqual(inv["nodes"], sum(inv["nodesByArmCount"].values()))
        for row in inv["stations"]:
            self.assertEqual(sum(row["orderedPairs"].values()), inv["orderedPairs"])
            self.assertLessEqual(inv["stablePairs"], row["orderedPairs"]["left"] * 2)
        if current["source"]["roadsSHA256"] == frozen["source"]["roadsSHA256"]:
            self.assertEqual(json.loads(json.dumps(inv)), frozen["inventory"])


if __name__ == "__main__":
    unittest.main()
