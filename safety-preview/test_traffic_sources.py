"""Network-free coverage, identity and disclosure checks."""
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import traffic_sources as intake
from traffic_analysis import monthly, crossing_summary, roadway, freight, guard, analyze, changes, BASELINE

class TrafficTests(unittest.TestCase):
    def test_change_detection(self):
        self.assertEqual(changes(BASELINE),[])
        self.assertEqual(changes({**BASELINE,'links':'a'}),['links'])
        with self.assertRaises(ValueError):
            changes({})

    def test_full_month_only(self):
        days=[dict(county_fips='20069',level='County',state_code='KS',
                   date=f'2020-02-{i:02}',trips=str(i)) for i in range(1,30)]
        self.assertEqual(monthly(days)[0]['meanDailyTrips'],15)
        self.assertIsNone(monthly(days[:28])[0]['meanDailyTrips'])
        days[5].pop('trips')
        self.assertIsNone(monthly(days)[0]['meanDailyTrips'])
        with self.assertRaises(ValueError):
            monthly(days+days[:1])
        days[0]['county_fips']='20055'
        with self.assertRaises(ValueError):
            monthly(days)

    def test_missing_month_is_unknown(self):
        days=[dict(county_fips='20069',level='County',state_code='KS',date=d,trips='0')
              for d in ('2019-12-31','2020-02-01')]
        self.assertEqual(monthly(days)[1],dict(month='2020-01',expectedDays=31,reportedDays=0,meanDailyTrips=None))

    def test_private_closed_and_undated(self):
        a=dict(crossingid='A',countycode='20069',statecode='20',crossingclosed='No',crossingtype='Public',
               crossingposition='At Grade',crossingpurpose='Highway',annualaveragedailytrafficcount='10')
        rows=[a,dict(a,crossingid='B',crossingclosed='Yes'),dict(a,crossingid='C',crossingtype='Private')]
        self.assertEqual(crossing_summary(rows)['undatedOrMissing'],1)
        with self.assertRaises(ValueError):
            crossing_summary([dict(a,crossingclosed='Unknown')])
        with self.assertRaises(ValueError):
            crossing_summary([a,a])

    def test_freight_categories_preserved(self):
        a=dict(orig_county_fips='20069',dest_ctfips='1015',year='2025',pair_moves='<1K',
               tt_percentile_25='3.0',tt_percentile_50='3.1',tt_percentile_75='9')
        b=dict(a,orig_county_fips='01015',dest_ctfips='20069')
        self.assertEqual(freight([a,b])['sampleMoveBands'],{'<1K':2})
        for bad in [dict(a,dest_ctfips='01015'),dict(a,tt_percentile_50='nan'),
                    dict(b,tt_percentile_25='10'),dict(b,dest_ctfips='20055')]:
            with self.assertRaises(ValueError):
                freight([a,bad])

    def test_unusable_road_events_fail(self):
        p=dict(EventID='x',RouteID='road',FromMeasure=0,ToMeasure=3,LRSFromDate=1735689600000,
               LRSToDate=None,LocError='NO ERROR',KDOTUseOnly=None,SpeedLimit=65,
               AADTCountYear=2025,AADTCount=64,CombinationTruck=None,SingleUnitTruck=0)
        def run(change,layer='AADT_NonState'):
            return roadway(layer,[{'properties':dict(p,**change)}])
        self.assertEqual(run({})['missing'],{'CombinationTruck':1,'SingleUnitTruck':0,'AADTCount':0})
        for change in [dict(LRSFromDate=4102444800000),dict(CombinationTruck=65),dict(AADTCount=None),
                       dict(KDOTUseOnly='Y'),dict(LRSToDate=1735689600000),dict(LocError='UNLOCATED')]:
            with self.assertRaises(ValueError):
                run(change)
        with self.assertRaises(ValueError):
            run(dict(SpeedLimit=999),'Speed_Limits')

    def test_guard_unknown_coverage(self):
        initial=dict(AADT_NonState=dict(records=67,countYears={'2025':67}),
                     AADT_Flow_Map=dict(records=33,countYears={'2025':33}),Speed_Limits=dict(records=34),
                     crossings=dict(inventory=62,openPublicHighwayAtGrade=42),
                     freight=dict(directedPairs=1336),daily=dict(completeMonths=62,usableDays=1922,
                     first='2019-01-01',last='2024-04-06'))
        guard(initial)
        for name,key,value in [('daily','completeMonths',0),('freight','directedPairs',1),
                               ('crossings','inventory',51),('Speed_Limits','records',500),
                               ('AADT_NonState','countYears',{'2026':67})]:
            new=deepcopy(initial)
            new[name][key]=value
            with self.assertRaises(ValueError):
                guard(new)

    def test_incomplete_stage(self):
        with TemporaryDirectory() as tmp:
            d=Path(tmp)
            (d/'manifest.json').write_bytes(intake.encode({'complete':False}))
            with self.assertRaises(ValueError):
                analyze(d,d/'roads')
            self.assertFalse((d/'analysis.json').exists())

    def test_no_partial_data(self):
        host,key,*_=intake.FEDERAL['daily']
        meta=dict(name='BTS',id=key,columns=[],license={'name':'Public Domain'})
        for rows,total in [([],0),([{}],2)]:
            with patch.object(intake,'fetch',side_effect=[meta,rows,[{'n':total}]]):
                with self.assertRaises(ValueError):
                    intake.federal('daily',{'requests':[]})

    def test_no_crash_microdata(self):
        select=intake.FEDERAL['rail_reports'][2]
        self.assertNotIn('latitude',select)
        self.assertIn('count(distinct reportkey)',select)
        self.assertIn('date_extract_y(date)',select)

if __name__=='__main__':
    unittest.main()
