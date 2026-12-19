import runpy
import unittest
from contextlib import ExitStack
from pathlib import Path

import numpy as np
from rasterio.io import MemoryFile
from rasterio.transform import from_origin

m = runpy.run_path(str(Path(__file__).with_name("terrain-road-profile-pilot.py")))


class ProfilePairTests(unittest.TestCase):
    def ds(self, s, data, x=0):
        a = np.asarray(data, dtype="float32")
        mf = s.enter_context(MemoryFile())
        ds = s.enter_context(mf.open(driver="GTiff", width=a.shape[1], height=a.shape[0],
            count=1, dtype="float32", crs="EPSG:26914",
            transform=from_origin(x, a.shape[0], 1, 1), nodata=-9999))
        ds.write(a, 1)
        return ds

    def test_single_source_support_never_mosaics(self):
        with ExitStack() as s:
            a = self.ds(s, [[1, 5, 3]])
            b = self.ds(s, [[-9999, -9999, -9999]])
            p = m["compare_profiles"](a, b, (.5, .5), (2.5, .5))
            self.assertEqual(p["supportGridM"], {"both":0, "a-only":2, "b-only":0, "neither":0})
            self.assertEqual(max(x["a"]["rawCellMaxZ"] for x in p["spans"]), 5)
            self.assertTrue(all(x["b"]["rawCellMaxZ"] is None for x in p["spans"]))
            self.assertFalse(p["mosaicCreated"])
            self.assertFalse(p["visibilityAssessmentAuthorized"])

    def test_complementary_missing_not_filled(self):
        with ExitStack() as s:
            a = self.ds(s, [[1, -9999]])
            b = self.ds(s, [[-9999, 2]])
            p = m["compare_profiles"](a, b, (.5, .5), (1.5, .5))
            self.assertEqual(p["supportGridM"]["neither"], 1)
            self.assertTrue(all(x["support"] == "neither" for x in p["spans"]))

    def test_offset_origin_refused(self):
        with ExitStack() as s:
            a = self.ds(s, [[1, 2]])
            b = self.ds(s, [[1, 2]], x=1)
            with self.assertRaises(ValueError):
                m["compare_profiles"](a,b,(.5,.5),(1.5,.5))

    def test_selection_pin(self):
        s = {"roadId":m["ROAD"], "vertexIndex":0, "interval":[0,1],
             "products":[{"sourceId":k} for k in m["PIN"]],
             "lonLatPoints":[m["ENDS"][0]]*8+[m["ENDS"][1]]}
        m["pin_selection"](s)
        s["lonLatPoints"][-1] = (-100,38)
        with self.assertRaises(ValueError):
            m["pin_selection"](s)

if __name__ == "__main__":
    unittest.main()
