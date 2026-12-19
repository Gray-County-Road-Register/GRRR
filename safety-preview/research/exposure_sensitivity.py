"""How much unmeasured seasonal traffic would put each report ratio at one?"""
import calendar
import json
from math import exp, sqrt
from pathlib import Path

from rotation import BLOCKS
from season import MIN_REPORTS, WINDOWS, YEARS

ROOT = Path(__file__).resolve().parent
# Illustrative scenarios only. The ratio is daily exposure in county analyses,
# and a ratio of two seasonal exposure ratios in matched crop analyses.
FACTORS = (0.80, 0.90, 1.00, 1.05, 1.10, 1.20)


def summarize(cells, reference):
    """Window vs remainder, optionally divided by a second such comparison."""
    if len(cells) not in (2, 4):
        raise ValueError("Expected one or two pairs of periods")
    for n, days in cells:
        if type(n) is not int or n < MIN_REPORTS or type(days) is not int or days <= 0:
            raise ValueError("Missing, invalid or suppressed comparison")
    rates = [n / days for n, days in cells]
    ratio = rates[0] / rates[1]
    if len(rates) == 4:
        ratio /= rates[2] / rates[3]
    # Reproduce the existing report's independent Poisson approximation.
    margin = 1.96 * sqrt(sum(1 / n for n, _ in cells))
    estimates = [ratio, ratio * exp(-margin), ratio * exp(margin)]
    if [round(x, 4) for x in estimates] != reference:
        raise ValueError("Report ratio or interval differs from frozen analysis")
    return {
        "equalRateExposureFactor": round(ratio, 4),
        "hypothetical": [
            {"assumedExposureFactor": f, "ratio": round(ratio / f, 4),
             "conditionalApprox95": [round(x / f, 4) for x in estimates[1:]]}
            for f in FACTORS
        ],
    }


def county(summary):
    if (summary["startYear"], summary["endYear"]) != (YEARS[0], YEARS[-1]):
        raise ValueError("Unexpected comparison years")
    result = {}
    total_days = sum(365 + calendar.isleap(y) for y in YEARS)
    for name, months in WINDOWS.items():
        sides = summary["windows"][name]
        days = sum(calendar.monthrange(y, m)[1] for y in YEARS for m in months)
        cells = [(sides[k]["counts"]["intersection"], sides[k]["days"])
                 for k in ("window", "remainder")]
        if [d for _, d in cells] != [days, total_days - days]:
            raise ValueError("Incomplete calendar window")
        ref = summary["contrasts"][name]["intersection"]
        result[name] = summarize(cells, [ref["reportRatio"], *ref["approxPoisson95"]])
    return result


def paired(sample):
    design = sample["design"]
    aggregate = sample["aggregate"]
    if design["years"] != list(YEARS) or aggregate["suppressBelow"] != MIN_REPORTS:
        raise ValueError("Unexpected years or pooling rule")
    pairs = design["primary"]["eligiblePairs"]
    blocks = design["primary"]["byBlock"]
    if (len(blocks) != len(BLOCKS) or any(type(n) is not int or n < 0 for n in blocks)
            or sum(blocks) != pairs):
        raise ValueError("Incomplete two-year comparison counts")
    # Each matched site contributes both years, irrespective of cover order.
    expected_other = sum(n * (2 * (365 - 92) + calendar.isleap(a) + calendar.isleap(b))
                         for n, (a, b) in zip(blocks, BLOCKS, strict=True))
    cells = []
    for cover in ("higher", "lower"):
        side = aggregate["pooled"][cover]
        if (type(pairs) is not int or pairs <= 0 or side["siteYears"] != pairs
                or side["summerSiteDays"] != pairs * 92
                or type(side["otherSiteDays"]) is not int
                or not 273 * pairs <= side["otherSiteDays"] <= 274 * pairs):
            raise ValueError("Inconsistent site-day denominators")
        for period in ("summer", "other"):
            cells.append((side[period], side[period + "SiteDays"]))
    if cells[1][1] + cells[3][1] != expected_other:
        raise ValueError("Non-summer site-day total differs from paired calendar")
    # Comparing each cover group's summer vs remainder is algebraically
    # equivalent to comparing higher vs lower in summer and then remainder.
    return summarize(cells, aggregate["ratiosApprox95"]["summerRelativeToOther"])


def report():
    season = json.loads((ROOT / "season-reference.json").read_text(encoding="utf-8"))
    rotation = json.loads((ROOT / "rotation-reference.json").read_text(encoding="utf-8"))
    corner = rotation["cornerComparison"]
    return {
        "period": [YEARS[0], YEARS[-1]],
        "sourceRuns": [season["run"], rotation["run"], corner["run"]],
        "measuredTrafficExposure": None,
        "observedPerVehicleRisk": None,
        "countyIntersectionScenarios": county(season["summary"]),
        "pairedRotationScenarios": {
            "broad": paired(rotation), "corner": paired(corner),
        },
    }


if __name__ == "__main__":
    print(json.dumps(report(), allow_nan=False, indent=2))
