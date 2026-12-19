"""Frozen-plan preflight and gap fixtures. No network or raster acquisitions."""
import math
from pathlib import Path
import runpy
import sys
import unittest

app = runpy.run_path(str(Path(__file__).with_name("native-interval-support.py")))
plan, binary = map(Path, sys.argv[1:])


class IntervalTests(unittest.TestCase):
    def test_selection(self):
        roads, pins, _ = app["select"](Path("data/gray-roads.geojson"), plan)
        lengths = [q["lengthGridM"] for r in roads for q in r["pieces"]]
        self.assertEqual(len(roads), 222)
        self.assertAlmostEqual(math.fsum(lengths), 449282.76773554, places=4)
        self.assertEqual(sum(pin[2] for pin in pins), 7966263095)
        self.assertEqual(sum(len(q["tiles"]) for r in roads for q in r["pieces"]), 1792)

    def test_overlaps_and_gaps(self):
        road = dict(roadId="fixture", pieces=[dict(vertexIndex=0, lengthGridM=7, tiles=[0, 1])])
        for runs in (["0:0:4","1:2:5"], ["1:2:5","0:0:4"]):
            row, = app["support"](binary, [road], [["7", *runs]])
            self.assertEqual(row["pieces"][0]["spans"], [[0,2,1],[2,4,3],[4,5,2],[5,7,0]])
            self.assertEqual((row["knownGridM"], row["unknownGridM"]), (5, 2))
        with self.assertRaises(ValueError):
            app["support"](binary, [road], [["7","2:0:7"]])

    def test_mask_and_small_gap(self):
        p = dict(lengthM=2, intervals=[
            dict(startM=0, endM=1, status="unknown", rawCellMinZ=None, rawCellMaxZ=None),
            dict(startM=1, endM=2, status="raw-pixels", rawCellMinZ=0, rawCellMaxZ=1)])
        self.assertEqual(list(app["valid_runs"](p, 2)), [(1,2)])
        p["intervals"][1]["startM"] += 1e-10
        with self.assertRaises(ValueError):
            list(app["valid_runs"](p, 2))


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0]])
