import unittest
import numpy as np

from corner_rotation import group_windows, sample_geometry
from rotation import fraction
from corners import switch, station, cross_corner, identify, shape, paired
from season import YEARS
from test_rotation import window


def profile(heights):
    return dict(lengthM=len(heights),intervals=[
        dict(startM=i,endM=i+1,rawCellMinZ=h,rawCellMaxZ=h,status="raw-pixels")
        for i,h in enumerate(heights)])


class XY:
    def transform(self,x,y,errcheck):
        return x,y


class Corners(unittest.TestCase):
    def test_station_walks_from_correct_end_and_excludes_short_parts(self):
        self.assertIsNone(station(np.array([[0,0],[0,149]]),"end"))
        line=np.array([[0,0],[80,0],[80,80]])
        np.testing.assert_allclose(station(line,"start"),[80,70])
        np.testing.assert_allclose(station(line,"end"),[10,0])
        self.assertFalse(cross_corner(np.zeros(2),np.array([150,0]),station(line,"start")))

    def test_tee_has_two_corners_and_skips_opposite_pair(self):
        legs = [dict(id=i,part=0,end="start") for i in range(3)]
        coords = [[150,0],[0,150],[-150,0]]
        inputs = dict(nodes=[dict(xy=[0,0],grade="unverified",legs=legs)],
                      segments=[dict(id=i,parts=[[[0,0],p]]) for i,p in enumerate(coords)])
        pts,kinds,stats=identify(inputs,[0],XY(),XY(),lambda a,b:profile([0,1,1,0]))
        np.testing.assert_allclose(pts,[[75,75],[-75,75]])
        self.assertEqual(kinds,["middleHigher"]*2)
        self.assertEqual(stats["excludedGeometry"],1)
        sites,_,meta=sample_geometry(inputs,[0],XY())
        self.assertEqual((sites,meta["totalDiscs"]),([0],2))
        coords[2][0]=-130
        self.assertEqual(sample_geometry(inputs,[0],XY())[0],[])

    def test_uncertainty_and_complete_sampling(self):
        self.assertTrue(switch(window(2020,50),window(2021,10)))
        self.assertFalse(switch(window(2020,50),window(2021,10),True))
        self.assertTrue(switch(window(2021,9),window(2020,51),True))
        a,b = window(2016,0),window(2016,75)
        self.assertEqual(fraction(group_windows([a,b],30)),.375)
        a["complete"]=False
        self.assertIsNone(fraction(group_windows([a,b],30)))
        with self.assertRaises(ValueError):
            group_windows([a],30)
        with self.assertRaises(ValueError):
            group_windows([a,b],10)

    def test_pixel_extrema_gaps_and_unknowns(self):
        p=profile([4,2,2,3])
        self.assertEqual(shape(p),"middleLower")
        p["intervals"][1]["rawCellMaxZ"]=3
        self.assertEqual(shape(p),"other")
        p["intervals"][1]["status"]="unknown"
        self.assertEqual(shape(p),"unknown")
        self.assertEqual(shape(profile([1,3,2,1])),"middleHigher")
        self.assertEqual(shape(profile([1,1,1,1])),"other")
        p=profile([0,1,1,0])
        del p["intervals"][2]
        self.assertEqual(shape(p),"unknown")

    def test_switches_count_distinct_corners_and_complete_pairs(self):
        windows={(y,i):window(y,10 if y%2 else 50) for y in YEARS for i in (0,1)}
        windows[2016,0]["unknown"]=1
        windows[2024,0]=window(2024,49)
        windows[2021,1]=window(2021,11)
        tab=paired(["other","unknown"],windows)
        self.assertEqual(tab["other"],dict(corners=1,cornersWithChange=1,changedPairs=3,
                                           completePairs=4,missingPairs=1))
        self.assertEqual(tab["unknown"]["changedPairs"],4)
        self.assertEqual(tab["middleHigher"]["corners"],0)
        windows[2024,0]["resolutionM"]=30
        with self.assertRaises(ValueError):
            paired(["other","unknown"],windows)
