import unittest
from unittest.mock import Mock

import numpy as np

from rotation import (assignments, fraction, isolated, membership,
                      aggregate_design, pooled_bounds, rounded_bounds)
from rotation_counts import checked_cell, checked_response, parameters, summarize, contrast, stability
from season import YEARS


def window(year, corn, sorghum=0):
    return dict(centers=100, resolutionM=30 if year<2024 else 10, complete=True, unknown=0,
                classCounts={1:corn,4:sorghum,24:100-corn-sorghum})


class Cohort(unittest.TestCase):
    def test_excluded_nodes_still_count_against_spacing(self):
        nodes = [dict(id=i,grade="unverified",legs=[0]*3) for i in range(5)]
        nodes[0]["grade"]="conflicting_elevation_codes"
        nodes[3]["legs"]=[0]*5
        xy=np.array([[0,0],[700,0],[1401,0],[2102,0],[2802,0]])
        self.assertEqual(isolated(nodes,xy),[2])
        nodes[0]["id"]=2
        with self.assertRaises(ValueError):
            isolated(nodes,xy)

    def test_same_site_zeros_and_exact_threshold_both_orders(self):
        windows = {(y,i):window(y,0) for y in YEARS for i in [0,1]}
        windows[2016,0] = window(2016,5,10)
        windows[2017,1] = window(2017,0,15)
        windows[2024,0] = window(2024,14)
        pairs,missing=assignments([0,1],windows)
        self.assertEqual(missing,0)
        groups=membership(pairs)
        self.assertEqual(groups[2016],{"higher":[0],"lower":[1]})
        self.assertEqual(groups[2017],{"higher":[1],"lower":[0]})
        self.assertEqual(aggregate_design(pairs,missing,2)["byBlock"],[2,0,0,0,0])
        self.assertEqual(len(assignments([0,1],windows,codes=(1,))[0]),0)

    def test_missing_cells_are_not_assigned_and_no_resolution_change(self):
        windows={(y,0):window(y,0) for y in YEARS}
        windows[2016,0].update(complete=False,unknown=2)
        windows[2017,0]=window(2017,90)
        self.assertEqual(assignments([0],windows),([],1))
        windows[2024,0]["resolutionM"]=30
        with self.assertRaises(ValueError):
            assignments([0],windows)
        with self.assertRaises(ValueError):
            fraction(dict(window(2017,12),centers=90))

    def test_duplicate_site_year_and_cross_block_fail(self):
        a=(7,2016,2017,.4,.1)
        for pairs in ([a,a],[(7,2023,2024,.4,.1)],[(7,2017,2016,.1,.3)]):
            with self.assertRaises(ValueError):
                membership(pairs)

    def test_annual_envelope_rejects_partial_coverage(self):
        groups=membership([(0,2016,2017,.5,.1)])
        years=[dict(year=y,mapped=10,coverage="reported-completeness-unknown") for y in YEARS]
        counts=np.zeros((10,1,2),dtype=int)
        counts[0,0]=[2,3]
        counts[1,0]=[0,1]
        agg=pooled_bounds(rounded_bounds(groups,years,counts))
        self.assertEqual(agg,{"higher":[2,3],"lower":[0,1]})
        years[1]["coverage"]="partial"
        with self.assertRaises(ValueError):
            rounded_bounds(groups,years,counts)


class Counts(unittest.TestCase):
    def test_count_query_no_event_fields(self):
        q=parameters([[-100.5,37.7]],2023,True,True)
        self.assertEqual((q["returnCountOnly"],q["returnGeometry"]),("true","false"))
        self.assertNotIn("outFields",q)
        for key in ["ACC_YEAR = '2023'","EA_INTERSECTIONS = 1","ACC_MONTH_NUMBER IN (7,8,9)"]:
            self.assertIn(key,q["where"])
        for points in ([],[[37,-100]],[[-100,37.7],[-100,37.7]]):
            with self.assertRaises(ValueError):
                parameters(points,2023,False,False)

    def test_odd_response_fails(self):
        for payload in ({"count":-1},{"count":True},{"count":2,"features":[]},
                        {"count":1,"exceededTransferLimit":True},{"error":{}}):
            with self.assertRaises(ValueError):
                checked_response(payload)

    def test_outside_envelope_and_impossible_overlap(self):
        for results in ([4],[11],[9,10,3,1],[9,7,5,1],[9,2,3,3]):
            with self.assertRaises(ValueError):
                checked_cell([[1,1]],2024,(5,10),Mock(side_effect=results))
        self.assertEqual(checked_cell([],2024,(0,0),Mock()),(0,0,0,0))

    def test_block_check_includes_ties_and_suppression(self):
        sites={(y,s):1 for y in YEARS for s in ("higher","lower")}
        counts={k:(5,2,1,0) for k in sites}
        counts[2016,"lower"]=(9,4,1,0)
        pooled=summarize(counts,sites)
        self.assertFalse(stability(counts,sites,pooled)["summer"])
        counts[2018,"lower"]=(9,4,1,0)
        pooled=summarize(counts,sites)
        self.assertTrue(stability(counts,sites,pooled)["summer"])
        self.assertEqual(contrast(pooled)["summer"][0],.8333)
        self.assertEqual(contrast(pooled)["summerRelativeToOther"][0],.9444)
        pooled["lower"]["summer"]=None
        self.assertIsNone(stability(counts,sites,pooled)["summer"])
        self.assertIsNone(contrast(pooled)["summerRelativeToOther"])

    def test_balanced_zero_years_and_small_cell_suppression(self):
        sites={(y,s):1 for y in YEARS for s in ("higher","lower")}
        counts={k:(6,3,2,0) for k in sites}
        out=summarize(counts,sites)
        self.assertEqual(out["higher"]["summer"],30)
        self.assertIsNone(out["higher"]["intersectionSummer"])
        self.assertIsNone(out["lower"]["intersectionOther"])
        self.assertEqual(out["lower"]["otherSiteDays"],2733)
        sites[2016,"lower"]=0
        sites[2017,"lower"]=2
        with self.assertRaises(ValueError):
            summarize(counts,sites)


if __name__=="__main__":
    unittest.main()
