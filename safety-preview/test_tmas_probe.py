import unittest
from tmas_probe import classify
try:
    from shapely.geometry import box
    import pyproj
except ImportError:
    box=None


@unittest.skipIf(box is None,'Run geospatial checks with the workflow dependencies')
class StationTests(unittest.TestCase):
    def test_boundary_and_outside(self):
        poly=box(-100.6,37.5,-100.3,38)
        def row(n,x):
            return dict(properties={'OBJECTID':n,'Station_Id':str(n),'state':'KS'},
                        geometry={'type':'Point','coordinates':[x,37.8]})
        items=[row(1,-100.4),row(2,-100.3),row(3,-100.2)]
        out=classify(items,poly)
        self.assertEqual([x['position'] for x in out],['inside-or-on-boundary']*2+['outside'])
        self.assertGreater(out[-1]['distanceToCountyGridM'],0)
        with self.assertRaises(ValueError):
            classify(items+items[:1],poly)
        with self.assertRaises(ValueError):
            classify([row(4,100.4)],poly)
