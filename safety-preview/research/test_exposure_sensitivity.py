import json
from math import exp, sqrt
import unittest

from exposure_sensitivity import ROOT, county, paired, report, summarize


class ExposureTests(unittest.TestCase):
    def test_offline_replay(self):
        out = report()
        self.assertIsNone(out["measuredTrafficExposure"])
        self.assertIsNone(out["observedPerVehicleRisk"])
        windows = out["countyIntersectionScenarios"]
        self.assertEqual({k: v["equalRateExposureFactor"] for k, v in windows.items()},
                         {"jul-sep": 1.192, "aug-sep": 1.1426,
                          "jul-oct": 1.2403, "jun-aug": 1.329})
        rows = windows["jul-sep"]["hypothetical"]
        case = next(r for r in rows if r["assumedExposureFactor"] == 1.2)
        self.assertEqual(case["ratio"], round((63 / (920 * 1.2)) / (157 / 2733), 4))
        self.assertEqual(case["conditionalApprox95"], [0.7416, 1.3306])

    def test_distinct_rotation_samples_and_confidence_limits(self):
        pairs = report()["pairedRotationScenarios"]
        for key, expected in (("broad", 1.0413), ("corner", 0.853)):
            rows = pairs[key]["hypothetical"]
            self.assertEqual(next(r["ratio"] for r in rows
                                  if r["assumedExposureFactor"] == 1), expected)
            self.assertTrue(all(a["ratio"] > b["ratio"] for a, b in zip(rows, rows[1:])))
            self.assertTrue(all(r["conditionalApprox95"][0] < 1 <
                                r["conditionalApprox95"][1] for r in rows))
        self.assertEqual(next(r["ratio"] for r in pairs["broad"]["hypothetical"]
                              if r["assumedExposureFactor"] == 1.05), 0.9917)

    def test_equal_seasonal_changes_cancel_even_at_unequal_volumes(self):
        # Twofold change in both groups leaves their ratio of ratios at one.
        cells = [(80, 100), (40, 100), (40, 100), (20, 100)]
        margin = 1.96 * sqrt(1/80 + 1/40 + 1/40 + 1/20)
        result = summarize(cells, [1, round(exp(-margin), 4), round(exp(margin), 4)])
        self.assertEqual(result["equalRateExposureFactor"], 1)

    def test_small_or_missing_cells_never_reconstructed(self):
        for bad in (None, True, 0, 9, 10.0):
            with self.assertRaisesRegex(ValueError, "suppressed"):
                summarize([(bad, 10), (20, 10)], [])
        ref = json.loads((ROOT / "rotation-reference.json").read_text())
        ref["aggregate"]["pooled"]["higher"]["summer"] = None
        with self.assertRaisesRegex(ValueError, "suppressed"):
            paired(ref)

    def test_one_leap_day_cannot_disappear_into_rounding(self):
        ref = json.loads((ROOT / "rotation-reference.json").read_text())
        for sample in [ref, ref["cornerComparison"]]:
            sample["aggregate"]["pooled"]["higher"]["otherSiteDays"] += 1
            with self.assertRaisesRegex(ValueError, "site-day"):
                paired(sample)

    def test_inconsistent_denominators_and_estimate_rejected(self):
        s = json.loads((ROOT / "season-reference.json").read_text())["summary"]
        s["windows"]["jul-sep"]["remainder"]["days"] -= 1
        with self.assertRaisesRegex(ValueError, "calendar"):
            county(s)
        ref = json.loads((ROOT / "rotation-reference.json").read_text())
        ref["aggregate"]["pooled"]["lower"]["summerSiteDays"] -= 1
        with self.assertRaisesRegex(ValueError, "site-day"):
            paired(ref)
        with self.assertRaisesRegex(ValueError, "differs"):
            summarize([(20, 100), (20, 100)], [1, 1, 1])


if __name__ == "__main__":
    unittest.main()
