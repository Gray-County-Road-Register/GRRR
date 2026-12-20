import copy
import importlib
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

from crop_calendar import pilot_months, window
from season import (counts, aggregate, compare, report, acquire, contrasts,
                    GROUP, YEARS, WINDOWS)

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, os.environ.get("PROGRESS_DIR", str(ROOT.parent)))
evidence = importlib.import_module("crop-progress-evidence")
frozen = json.loads((ROOT/"season-reference.json").read_text())
baseline = json.loads((ROOT/"baseline.json").read_text())


def groups():
    return {(y,m,i,0): 2 for y in YEARS for m in range(1,13) for i in (0,1)}


class SeasonTests(unittest.TestCase):
    def test_public_statistics_allowlist(self):
        row = {"attributes":dict(zip(GROUP, ["2019",7,1,0]), nreports=4)}
        self.assertEqual(counts({"features":[row]}, GROUP), {(2019,7,1,0):4})
        for rows in ([row,row], [{**row,"geometry":{}}],
                     [{"attributes":{**row["attributes"],"DRIVER_AGES":"x"}}],
                     [{"attributes":{**row["attributes"],"nreports":-1}}]):
            with self.assertRaises(ValueError):
                counts({"features":rows}, GROUP)

    def test_incomplete_and_changing_inventories(self):
        g = groups()
        years = {(y,):48 for y in YEARS}
        for annual, second in ((years,{}), ({(2016,):480},g)):
            with patch("season.query",return_value={"count":480}), \
                 patch("season.fetch_groups",side_effect=[annual,g,second]):
                with self.assertRaises(ValueError):
                    acquire()

    def test_unknown_values_and_absent_year_fail_closed(self):
        for k in [(2021,None,1,0),(2021,0,1,0),(2021,13,0,1),(2021,2,2,0),(2021,2,1,-1)]:
            with self.assertRaises(ValueError):
                aggregate({**groups(),k:1})
        with self.assertRaises(ValueError):
            aggregate({k:v for k,v in groups().items() if k[0]!=2019})

    def test_leap_years_partial_year_and_small_subgroup(self):
        output = report({**groups(), (2026,1,0,0):7})
        self.assertEqual(output["excludedByYear"], {2026:7})
        a,b = output["windows"]["jul-sep"].values()
        self.assertEqual([a["days"], b["days"]], [920,2733])
        self.assertEqual(a["counts"]["intersection"],60)
        self.assertIsNone(b["counts"]["localIntersection"])
        self.assertIsNone(output["terrainVisibility"])
        self.assertIsNone(output["trafficExposure"])

    def test_day_normalization_and_no_imputation(self):
        data,_ = aggregate(groups())
        for invalid in ([],[7,7],[13],list(range(1,13))):
            with self.assertRaises(ValueError):
                compare(data,invalid)
        months = WINDOWS["jul-sep"]
        out = contrasts(data,months,compare(data,months))
        self.assertEqual(out["intersection"]["higherYears"],0)
        self.assertAlmostEqual(out["intersection"]["reportRatio"],(60/920)/(180/2733),4)

    def test_reference_rollup_against_annual_release(self):
        s = frozen["summary"]
        ref = baseline["weekly"]
        self.assertEqual(s["inventory"],ref["inventory"]["total"])
        self.assertEqual(s["included"]+sum(s["excludedByYear"].values()),s["inventory"])
        self.assertEqual(s["excludedByYear"],{"2026":ref["years"][-1]["mapped"]})
        for key,pair in s["windows"].items():
            a,b = pair.values()
            self.assertEqual(a["days"]+b["days"],3653)
            self.assertEqual(a["counts"]["all"]+b["counts"]["all"],s["included"])
            self.assertEqual(set(WINDOWS),set(s["windows"]))
            for col,r in s["contrasts"][key].items():
                x,y = a["counts"][col],b["counts"][col]
                self.assertEqual(r["reportRatio"],round((x/a["days"])/(y/b["days"]),4))


class CropTimingTests(unittest.TestCase):
    def test_annual_coverage_with_calendar(self):
        rows = pilot_months(baseline["annual"],frozen["evidence"],evidence)
        matches = [r for r in rows if r["months"]]
        self.assertEqual([r["year"] for r in matches],[2024,2025])
        a,b = matches
        self.assertEqual(a["months"][7],dict(days=31,minProxyDays=11,maxProxyDays=17))
        self.assertEqual(a["months"][9],dict(days=30,minProxyDays=22,maxProxyDays=28))
        self.assertEqual(b["months"][9],dict(days=30,minProxyDays=28,maxProxyDays=30))
        self.assertGreater(b["cornFractionOfWindowCenters"],a["cornFractionOfWindowCenters"])
        self.assertIsNone(b["latestEndInclusive"])
        self.assertIsNone(b["parcelHeight"])
        self.assertFalse(b["crashExposureKnown"])
        self.assertIsNone(rows[-1]["months"])

    def test_missing_evidence_gap_decrease_and_mixed_district(self):
        for changes in (dict(status="not-reported",percent=None),dict(weekEnding="2024-07-07"),
                        dict(percent=85),dict(geography="US-KS")):
            seq = copy.deepcopy(frozen["evidence"])
            seq[0].update(changes)
            self.assertIsNone(window(seq,evidence,"corn","silking",2024)["months"])

    def test_no_field_inference_from_another_crop_or_missing_tile(self):
        self.assertIsNone(window(frozen["evidence"],evidence,"sorghum","headed",2024)["months"])
        row = dict(baseline["annual"][-2],completeWindows=23)
        self.assertIsNone(pilot_months([row],frozen["evidence"],evidence)[0]["months"])


if __name__ == "__main__":
    unittest.main()
