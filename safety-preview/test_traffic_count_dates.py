"""Network-free tests for reported date vs independently evidenced measurement."""
import unittest
from datetime import datetime, timezone

from traffic_count_dates import reported_count_dates
from traffic_analysis import roadway

NOW=datetime(2026,12,20,17,30,tzinfo=timezone.utc)
STATE="AADT_Flow_Map"
LOCAL="AADT_NonState"


def epoch(y,m,d,h=0):
    return int(datetime(y,m,d,h,tzinfo=timezone.utc).timestamp()*1000)


def props(i,raw,year=2025):
    return dict(EventID=str(i),AADTCountYear=year,AADTCountDate=raw)


class CountDateTests(unittest.TestCase):
    def test_pilot_layers(self):
        for layer,n,h in ((STATE,33,0),(LOCAL,67,6)):
            rows=[props(i,epoch(2025,1,1,h)) for i in range(n)]
            p=reported_count_dates(layer,rows,NOW)
            self.assertEqual(p["reportedUtcDates"],{"2025-01-01":n})
            self.assertEqual(p["reportedUtcTimes"],{f"{h:02}:00:00":n})
            self.assertEqual(p["statusCounts"]["nominalYearDateCandidate"],n)
            self.assertEqual(p["reportedYearRelation"]["earlierYear"],0)
            self.assertEqual(p["physicalCountDates"],dict(verifiedDates={},verified=0,unknown=n))
            self.assertEqual(sum(p["statusCounts"].values()),n)

    def test_unknown_and_mismatches(self):
        rows=[props(i,v) for i,v in enumerate([
            None,"1735689600000",True,1.25,10**30,epoch(2027,1,1),
            epoch(2025,1,1,6),epoch(2025,7,2),epoch(2024,12,31),
            epoch(2026,1,1),epoch(2025,1,1)])]
        p=reported_count_dates(STATE,rows,NOW)
        self.assertEqual(p["statusCounts"],dict(missing=1,invalid=4,future=1,
                             nominalYearDateCandidate=1,ambiguous=4))
        self.assertEqual(p["reportedYearRelation"],dict(sameYear=3,earlierYear=1,laterYear=1))
        self.assertEqual(sum(p["reportedUtcDates"].values()),5)
        self.assertEqual(p["physicalCountDates"]["unknown"],11)
        self.assertEqual(sum(p["statusCounts"].values()),len(rows))
        self.assertEqual(rows[-1]["AADTCountDate"],epoch(2025,1,1))

    def test_evidence_fixture_only(self):
        a=props(1,epoch(2025,1,1))
        a.update(physicalCountDate="2024-08-09",verified=True,evidenceRef="untrusted")
        self.assertEqual(reported_count_dates(STATE,[a],NOW)["physicalCountDates"]["verified"],0)
        reviewed=dict(layer=STATE,eventId="1",estimateYear=2025,verified=True,
                      evidenceRef="fixture:reviewed-counter-log",physicalCountDate="2024-08-09")
        p=reported_count_dates(STATE,[a],NOW,verified_evidence={"1":reviewed})
        self.assertEqual(p["physicalCountDates"],dict(verifiedDates={"2024-08-09":1},verified=1,unknown=0))
        for change in [dict(layer=LOCAL),dict(eventId="2"),dict(estimateYear=2024),
                       dict(verified=False),dict(evidenceRef=" "),dict(physicalCountDate="2027-01-01"),
                       dict(physicalCountDate="2024-W01-1")]:
            with self.assertRaises(ValueError):
                reported_count_dates(STATE,[a],NOW,verified_evidence={"1":dict(reviewed,**change)})
        with self.assertRaises(ValueError):
            reported_count_dates(STATE,[a],NOW,verified_evidence={"2":reviewed})

    def test_roadway_compatibility_and_metadata(self):
        a=dict(props(1,epoch(2025,1,1)),RouteID="road",FromMeasure=0,ToMeasure=3,
               LRSFromDate=epoch(2025,1,1),LRSToDate=None,LocError="NO ERROR",
               KDOTUseOnly=None,AADTCount=64,CombinationTruck=None,SingleUnitTruck=0)
        ref=dict(dateFieldsTimeReference=None,datesInUnknownTimezone=True)
        s=roadway(STATE,[dict(properties=a)],ref,NOW)
        self.assertEqual(s["countYears"],{"2025":1})
        self.assertEqual(s["estimateYears"],s["countYears"])
        self.assertEqual(s["countDateProvenance"]["sourceTimeReference"],ref)
        self.assertEqual(s["countDateProvenance"]["physicalCountDates"]["unknown"],1)
        a.pop("AADTCountDate")
        self.assertEqual(roadway(STATE,[dict(properties=a)],as_of=NOW)
                         ["countDateProvenance"]["statusCounts"]["missing"],1)

if __name__=="__main__":
    unittest.main()
