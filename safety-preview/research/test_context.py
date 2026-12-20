import hashlib
import io
from pathlib import Path
import tempfile
import unittest
import zipfile

import numpy as np

from context import native_window, join_year, summarize, pooled_coverage
from pilot import arm_path
from stage import extract


def tile(x=0, value=1):
    return [np.array([x, 0, x+30, 30]), np.full((3,3), value, dtype=np.uint8),
            np.ones((3,3), dtype=bool)]


class ContextTests(unittest.TestCase):
    def test_native_centers_on_radius_and_tile_seam(self):
        row = native_window([tile(), tile(30, 4)], (25,15), 10, 10)
        self.assertEqual(row["classCounts"], {1: 4, 4: 1})
        self.assertTrue(row["complete"])

    def test_missing_tile_mask_background_and_cloud_are_unknown(self):
        a = tile()
        a[1][0,2] = 81
        a[1][1,1] = 0
        a[2][1,2] = False
        row = native_window([a], (25,15), 10, 10)
        self.assertEqual((row["unknown"], row["centers"], row["classCounts"]), (4,5,{1:1}))
        self.assertFalse(row["complete"])

    def test_no_interpolation_of_30m_class(self):
        t = ([0,0,90,90], tile()[1], tile()[2])
        row = native_window([t], (45,45), 30, 10)
        self.assertEqual(row["centers"], 1)
        self.assertEqual(row["resolutionM"], 30)

    def test_duplicate_or_misaligned_class_tiles_rejected(self):
        for b in [tile(), tile(29)]:
            with self.assertRaises(ValueError):
                native_window([tile(), b], (25,15), 10, 10)

    def test_do_not_fill_missing_years_or_export_join_keys(self):
        data = {"nodes":[{"id":"node-A"}]}
        summary = {"years":[{"year":2026, "mapped":7, "coverage":"partial"},
                            {"year":2027, "mapped":None, "coverage":"unavailable"}]}
        bounds = {"junction":np.zeros((2, 1, 2), dtype=int)}
        for i in (0,1):
            rows = join_year(summary, bounds, data, [0], i, [None], {"node-A":[]})
            self.assertIsNone(rows[0]["sightDistanceM"])
            result = summarize(rows)
            self.assertNotIn("node-A", str(result))
            self.assertEqual(result["missingCrashCoverage"], i)
            self.assertEqual(result["zeroPossibleNearby"], 1-i)
            self.assertIsNone(result["classCenterCountsWithOverlap"])

    def test_rotation_ignores_ties_gaps_different_sites_and_resolution_breaks(self):
        def row(year, hist, res=30, node="A"):
            return dict(year=year, node=node, nearbyBounds=[0, 0],
                        coverage="reported-completeness-unknown",
                        annualContext=dict(complete=True, classCounts=hist, resolutionM=res))
        rows = [row(2016,{1:2}), row(2017,{4:3}), row(2018,{4:1,1:1}),
                row(2019,{1:3}), row(2022,{4:2}), row(2023,{1:4}, node="B"),
                row(2023,{4:9}), row(2024,{1:1},10)]
        stats = pooled_coverage(rows)
        self.assertEqual(stats["tiedClassModes"], 1)
        self.assertEqual(stats["adjacentSameResolutionPairs"], 2)
        self.assertEqual(stats["changedModalLandCover"], 1)
        self.assertEqual(stats["excludedResolutionTransitions"], 1)
        with self.assertRaises(ValueError):
            pooled_coverage(rows+rows)

    def test_reverse_curve_duplicates_and_short_leg(self):
        vertices = np.array([[0.,0.], [0.,0.], [3.,0.], [3.,4.]])
        start = list(arm_path(vertices, "start", 5))
        end = list(arm_path(vertices, "end", 5))
        np.testing.assert_allclose(start[-1][1], [3,2])
        np.testing.assert_allclose(end[-1][1], [2,0])
        self.assertEqual(sum(np.linalg.norm(a-b) for a,b in arm_path(vertices, "end")), 7)

    def test_artifact_digest_and_names_before_use(self):
        with tempfile.TemporaryDirectory() as tmp:
            for filename in ("cdl-2025/manifest.json", "../outside.json"):
                buf = io.BytesIO()
                with zipfile.ZipFile(buf,"w") as archive:
                    archive.writestr(filename, "{}")
                data = buf.getvalue()
                pin = {"sha256": hashlib.sha256(data).hexdigest()}
                with self.assertRaises(ValueError):
                    extract(data+b"x", pin, Path(tmp))
                if filename.startswith("."):
                    with self.assertRaises(ValueError):
                        extract(data, pin, Path(tmp))
                else:
                    extract(data, pin, Path(tmp))
                    self.assertTrue((Path(tmp)/filename).is_file())


if __name__ == "__main__":
    unittest.main()
