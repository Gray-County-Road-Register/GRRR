import importlib.util
import unittest
from contextlib import ExitStack
from pathlib import Path
import numpy as np
from rasterio.io import MemoryFile
from rasterio.transform import from_origin

spec = importlib.util.spec_from_file_location("mask_pilot", Path(__file__).with_name("terrain-road-mask-pilot.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class MaskTests(unittest.TestCase):
    def ds(self, stack, data, x=0):
        a = np.asarray(data, dtype="float32")
        mf = stack.enter_context(MemoryFile())
        d = stack.enter_context(mf.open(driver="GTiff", width=a.shape[1], height=a.shape[0], count=1,
            dtype="float32", crs="EPSG:26914", transform=from_origin(x, a.shape[0], 1, 1), nodata=-9999))
        d.write(a, 1)
        return d

    def test_aligned_overlap_masks_and_dedup(self):
        with ExitStack() as s:
            a = self.ds(s, [[1,2,3],[4,5,-9999],[7,8,9]])
            b = self.ds(s, [[2,3,4],[5,-9999,7],[8,9,10]], 1)
            r = m.compare(a,b,[(1.5,1.5),(1.5,1.5)])
            self.assertEqual(r["summary"]["cells"],9)
            self.assertEqual(r["summary"]["bothValid"],5)
            self.assertEqual(r["summary"]["oneValid"],3)
            self.assertEqual(r["summary"]["neitherValid"],1)
            self.assertEqual(r["summary"]["rawRMSE"],0)
            self.assertEqual(r["summary"]["maxAbsRawDifference"],0)

    def test_nonaligned_refuses_comparison(self):
        with ExitStack() as s:
            a = self.ds(s, [[1]])
            b = self.ds(s, [[1]], .25)
            self.assertEqual(m.compare(a,b,[(.5,.5)])["status"],"different-lattice-no-comparison")

    def test_no_support_is_not_zero_difference(self):
        with ExitStack() as s:
            a = self.ds(s, [[-9999]])
            b = self.ds(s, [[1]], 10)
            self.assertIsNone(m.compare(a,b,[(.5,.5)])["summary"]["rawRMSE"])

    def test_selection_is_independent_of_raster_values(self):
        p = lambda k: {"sourceId":k,"sizeInBytes":10,"downloadURL":"https://prd-tnm.s3.amazonaws.com/"+k+".tif"}
        plan = {"countyFips":"20069","status":"catalog-rectangle-candidates-only","candidateProducts":[p("b"),p("a")],
            "segments":[{"roadId":"ng911:x","pieces":[{"vertexIndex":0,"startLonLat":[-100,37],"endLonLat":[-100,38],
            "intervals":[{"sourceIds":["b","a"],"start":.2,"end":.8}]}]}]}
        selected = m.select(plan)
        self.assertEqual([x["sourceId"] for x in selected["products"]],["a","b"])
        self.assertEqual(len(selected["lonLatPoints"]),9)
        self.assertAlmostEqual(selected["lonLatPoints"][4][1],37.5)
        plan["candidateProducts"][0]["sizeInBytes"] = m.CAP+1
        with self.assertRaises(ValueError): m.select(plan)

if __name__ == "__main__":
    unittest.main()
