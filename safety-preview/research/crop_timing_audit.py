"""Offline coverage of the matched comparisons and fixed calendar windows."""
from datetime import date, timedelta
import importlib
import json
from pathlib import Path
import sys

from check_rotation import check
from crop_calendar import TABLES
from late_harvest import LATE, calculate
from rotation import BLOCKS, CODES
from season import WINDOWS, YEARS
from stage import ROOT


def overlap(row):
    """Bound intersection and both set differences for nested date spans."""
    year = row["year"]
    first, latest, through, last = (date.fromisoformat(row[k]) for k in
                                    ("earliestStart", "latestStart", "through", "lastPossible"))
    if (year not in YEARS or first.year != year or last.year != year or
            not first <= latest <= through <= last or
            row["minDays"] != (through - latest).days + 1 or
            row["maxDays"] != (last - first).days + 1 or
            row["harvestGapDays"] != (last - through).days + 1 or
            row["observedPlantHeight"] is not None or row["observedObstructionDays"] is not None):
        raise ValueError("Inconsistent regional corn timing")

    jan = date(year, 1, 1)
    days = {jan + timedelta(days=i) for i in range((date(year + 1, 1, 1) - jan).days)}
    core = {d for d in days if latest <= d <= through}
    possible = {d for d in days if first <= d <= last}
    result = {}
    for name, months in WINDOWS.items():
        selected = {d for d in days if d.month in months}
        result[name] = {
            "calendarDays": len(selected),
            "overlapDays": [len(selected & core), len(selected & possible)],
            "proxyDaysOutsideCalendar": [len(core - selected), len(possible - selected)],
            "calendarDaysOutsideProxy": [len(selected - possible), len(selected - core)],
        }
    return result


def coverage(design, corn_years):
    """Count paired years with district timing, irrespective of local composition."""
    counts = design["primary"]["byBlock"]
    total = design["primary"]["eligiblePairs"]
    if (tuple(design["years"]) != YEARS or tuple(design["cdlCodes"]) != CODES or
            CODES != (1, 4) or len(counts) != len(BLOCKS) or type(total) is not int or
            any(type(n) is not int or not 0 <= n <= design["selectedSites"] for n in counts) or
            sum(counts) != total):
        raise ValueError("Unexpected rotation design or block counts")
    paired = sum(n for (a, b), n in zip(BLOCKS, counts, strict=True)
                 if a in corn_years and b in corn_years)
    return {"eligiblePairs": total, "bothYearsWithRegionalCornTiming": paired,
            "missingOneOrBothCornCalendars": total - paired}


def check_series(rows):
    """Require the nine reviewed Southwest corn observations used for this audit."""
    if len(rows) != len(TABLES + LATE):
        raise ValueError("Review changed district series before extending the audit")
    for row, (week, label, values) in zip(rows, TABLES + LATE, strict=True):
        expected = (week, "US-KS-ASD-30", "corn", label.split()[1].lower(), "reported", values[2])
        actual = tuple(row[k] for k in ("weekEnding", "geography", "crop", "stage", "status", "percent"))
        if actual != expected:
            raise ValueError("District evidence differs from reviewed corn series")


def audit():
    # Recompute bounds using the same reviewed rows and evidence validator as
    # late_harvest.py. Live USDA and KDOT downloads remain opt-in elsewhere.
    regional = calculate(importlib.import_module("crop-progress-pilot"))
    base = json.loads((ROOT / "season-reference.json").read_text())["evidence"]
    check_series(base + regional["observation"])
    rotations = json.loads((ROOT / "rotation-reference.json").read_text())
    check(rotations)
    bounds = regional["bounds"]
    years = {row["year"] for row in bounds}
    if len(years) != len(bounds):
        raise ValueError("Duplicate regional year")
    return {
        "district": "US-KS-ASD-30",
        "regionalCornTimingYears": sorted(years),
        "missingCornTimingYears": sorted(set(YEARS) - years),
        "cropsWithoutTimingInInputs": ["sorghum"],
        "circles": coverage(rotations["design"], years),
        "corners": coverage(rotations["cornerComparison"]["design"], years),
        "cornWindows": {str(row["year"]): overlap(row) for row in bounds},
        "observedCropHeight": None, "observedObstructionDays": None, "crashExposure": None,
    }


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Use crop_timing_audit.py WP1_CHECKOUT")
    sys.path.insert(0, str(Path(sys.argv[1]) / "safety-preview"))
    print(json.dumps(audit(), indent=2, allow_nan=False))
