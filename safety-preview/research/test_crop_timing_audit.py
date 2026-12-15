import json
import os
import sys
import unittest
from datetime import date, timedelta

from crop_timing_audit import ROOT, audit, check_series, coverage, overlap
from season import WINDOWS

sys.path.insert(0, os.environ.get("PROGRESS_DIR", str(ROOT.parent)))
BOUNDS = json.loads((ROOT / "district-late-reference.json").read_text())["bounds"]
DESIGN = json.loads((ROOT / "rotation-reference.json").read_text())["design"]


class CropTimingAuditTests(unittest.TestCase):
    def test_actual_block_coverage(self):
        result = audit()
        self.assertEqual(result["regionalCornTimingYears"], [2024, 2025])
        self.assertEqual(result["missingCornTimingYears"], list(range(2016, 2024)))
        self.assertEqual(result["cropsWithoutTimingInInputs"], ["sorghum"])
        for sample, n, matched in (("circles", 1391, 277), ("corners", 1527, 298)):
            self.assertEqual(result[sample], {
                "eligiblePairs": n, "bothYearsWithRegionalCornTiming": matched,
                "missingOneOrBothCornCalendars": n - matched})
        for k in ("observedCropHeight", "observedObstructionDays", "crashExposure"):
            self.assertIsNone(result[k])

    def test_other_district_or_crop_requires_separate_review(self):
        rows = json.loads((ROOT / "season-reference.json").read_text())["evidence"]
        extra = json.loads((ROOT / "district-late-reference.json").read_text())["observation"]
        for edit in (dict(crop="sorghum"), dict(geography="US-KS"), dict(percent=96)):
            with self.assertRaises(ValueError):
                check_series(rows + [dict(extra[0], **edit)])
        with self.assertRaises(ValueError):
            check_series(rows)

    def test_one_year_never_completes_a_pair(self):
        for years, n in ((set(), 0), ({2023, 2024}, 0), ({2016, 2017, 2025}, 290)):
            self.assertEqual(coverage(DESIGN, years)["bothYearsWithRegionalCornTiming"], n)

    def test_reject_misaligned_years_and_bad_counts(self):
        for counts in ([1391], [290, 276, 270, 278, 278], [290, 276, 270, -1, 556],
                       [290, 276, 270, 278, 277.0]):
            with self.assertRaises(ValueError):
                coverage(dict(DESIGN, primary=dict(DESIGN["primary"], byBlock=counts)), set())
        with self.assertRaises(ValueError):
            coverage(dict(DESIGN, years=DESIGN["years"][::-1]), set())

    def test_bounds_match_every_feasible_crossing_date(self):
        # Independent brute force over 49 start/end choices in 2024 and 392 in 2025.
        for row in BOUNDS:
            first, latest, through, last = (date.fromisoformat(row[k]) for k in
                ("earliestStart", "latestStart", "through", "lastPossible"))
            observed = overlap(row)
            for label, months in WINDOWS.items():
                counts = []
                for i in range((latest - first).days + 1):
                    for j in range((last - through).days + 1):
                        a, b = first + timedelta(days=i), through + timedelta(days=j)
                        n = (b - a).days + 1
                        inside = sum((a + timedelta(days=d)).month in months for d in range(n))
                        counts.append((inside, n - inside, observed[label]["calendarDays"] - inside))
                for k, values in zip(("overlapDays", "proxyDaysOutsideCalendar",
                                      "calendarDaysOutsideProxy"), zip(*counts), strict=True):
                    self.assertEqual(observed[label][k], [min(values), max(values)])

    def test_late_harvest_gap_and_calendar_edges(self):
        a, b = map(overlap, BOUNDS)
        self.assertEqual(a["jul-sep"]["overlapDays"], [64, 76])
        self.assertEqual(a["jul-sep"]["proxyDaysOutsideCalendar"], [0, 0])
        self.assertEqual(b["jul-sep"]["overlapDays"], [64, 72])
        self.assertEqual(b["jul-sep"]["proxyDaysOutsideCalendar"], [0, 53])
        self.assertEqual(b["jul-oct"]["proxyDaysOutsideCalendar"], [0, 22])

    def test_invalid_window_or_field_inference_rejected(self):
        for edit in (dict(lastPossible="2026-01-01"), dict(earliestStart="2025-09-01"),
                     dict(minDays=1), dict(harvestGapDays=7), dict(observedPlantHeight=0),
                     dict(observedObstructionDays=14)):
            with self.assertRaises(ValueError):
                overlap(dict(BOUNDS[-1], **edit))
