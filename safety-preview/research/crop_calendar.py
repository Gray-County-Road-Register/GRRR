"""Southwest Kansas regional stage windows. No parcel heights or crash attribution."""
import calendar
from datetime import date, timedelta
from hashlib import sha256
import importlib
from io import BytesIO
import json
from pathlib import Path
import sys
from urllib.request import Request, build_opener

# Reviewed USDA rows in NW WC SW NC C SC NE EC SE STATE order. Compare the
# entire row on readback so a valid-looking number in a shifted column fails.
TABLES = (
    ("2024-07-14","Corn Silking",[7,58,47,67,77,75,87,94,95,59]),
    ("2024-07-21","Corn Silking",[43,84,65,76,85,89,95,96,96,76]),
    ("2024-09-22","Corn Harvested",[20,27,40,31,55,62,33,59,89,41]),
    ("2024-09-29","Corn Harvested",[36,34,57,39,70,69,53,72,94,53]),
    ("2025-07-20","Corn Silking",[5,88,38,65,86,82,92,83,94,61]),
    ("2025-07-27","Corn Silking",[48,91,67,73,89,90,96,87,95,77]),
    ("2025-09-21","Corn Harvested",[13,20,14,19,21,32,17,12,45,20]),
    ("2025-09-28","Corn Harvested",[22,25,17,33,33,46,27,20,58,29]),
)
BASE = ("https://data.nass.usda.gov/sites/default/files/Statistics_by_State/"
        "Kansas/Publications/Crop_Progress_and_Condition/")


def fetch_evidence(pilot, tables=TABLES):
    from pypdf import PdfReader
    evidence = pilot.load_evidence()
    rows = []
    for week, label, expected in tables:
        end = date.fromisoformat(week)
        pub = end + timedelta(days=1)
        url = f"{BASE}{end.year}/KS-weekly{pub:%m%d}.pdf"
        with build_opener(pilot.NoRedirect()).open(Request(url, headers={
                "User-Agent":"GRRR public-data verification"}), timeout=25) as r:
            raw = r.read(pilot.MAX_BYTES+1)
            if r.status != 200 or not raw.startswith(b"%PDF-") or len(raw)>pilot.MAX_BYTES:
                raise ValueError("Unexpected PDF response for "+week)
        pdf = PdfReader(BytesIO(raw), strict=True)
        if len(pdf.pages) != 2:
            raise ValueError("Unexpected report length for "+week)
        first, second = [p.extract_text(extraction_mode="layout") for p in pdf.pages]
        week_label = f"{end:%B} {end.day}, {end.year}"
        if (week_label not in second or week_label not in first or
                f"{pub:%B} {pub.day}, {pub.year}" not in first or
                "KANSAS CROP PROGRESS AND CONDITION" not in first):
            raise ValueError("Report date or title mismatch "+week)
        values = pilot.table_rows(second,{label:expected})[label]
        rows.append(evidence.validate(dict(cropYear=end.year, weekEnding=week,
            publicationDate=pub.isoformat(), crop="corn", stage=label.split()[1].lower(),
            geography="US-KS-ASD-30", status="reported", percent=values[2],
            sourceUrl=url, sourceSHA256=sha256(raw).hexdigest(),
            sourceLocator=f"page 2, Crop Progress by District, {label}, SW")))
    return rows


def window(rows, evidence, crop, start_stage, year):
    """Dates A and B are regional 50% thresholds. Count proxy days in [A,B).
    If both harvest samples are below 50%, keep the right edge open.
    Never interpolate a count within a month or assume a crop obstructs a ray.
    """
    relevant = [r for r in rows if r["cropYear"] == year and r["crop"] == crop
                and r["geography"] == "US-KS-ASD-30"]
    stages = [[r for r in relevant if r["stage"] == stage]
              for stage in (start_stage, "harvested")]
    missing = {"year":year, "status":"insufficient-regional-evidence", "months":None}
    if any(len(seq)<2 for seq in stages):
        return missing
    a,b = (evidence.threshold_bracket(seq,50) for seq in stages)
    if a["status"] != "regional-observation-bracket" or a["intervalDays"] != 7:
        return missing
    earliest = date.fromisoformat(a["lowerExclusive"]) + timedelta(days=1)
    latest = date.fromisoformat(a["upperInclusive"])
    if b["status"] == "regional-observation-bracket" and b["intervalDays"] == 7:
        last_in = date.fromisoformat(b["lowerExclusive"])
        last_possible = date.fromisoformat(b["upperInclusive"]) - timedelta(days=1)
    elif b["status"] == "unresolved" and all(r["status"]=="reported" and
                                             r["percent"]<50 for r in stages[1]):
        last_in = max(date.fromisoformat(r["weekEnding"]) for r in stages[1])
        last_possible = None
    else:
        return missing
    if latest > last_in or earliest.year != year:
        return missing
    months = {}
    for m in range(1,13):
        count = calendar.monthrange(year,m)[1]
        days = [date(year,m,d) for d in range(1,count+1)]
        known = sum(latest <= d <= last_in for d in days)
        possible = sum(earliest <= d and (last_possible is None or d <= last_possible)
                       for d in days)
        months[m] = {"days":count,"minProxyDays":known,"maxProxyDays":possible}
    return {"year":year, "crop":crop, "startStage":start_stage, "threshold":50,
            "status":"bounded" if last_possible else "harvest-right-censored",
            "earliestStart":earliest.isoformat(),"latestStart":latest.isoformat(),
            "through":last_in.isoformat(),
            "latestEndInclusive":last_possible.isoformat() if last_possible else None,
            "months":months, "parcelHeight":None, "fieldDate":None}


def pilot_months(annual, observations, evidence):
    """Pair regional timing with the year's annual pilot composition by crop year.
    Counts describe pooled native-class support, never individual crash exposure.
    """
    result = []
    for row in annual:
        year = row["year"]
        bounds = window(observations, evidence, "corn", "silking", year)
        hist = row["classCenterCountsWithOverlap"]
        complete = row["completeWindows"] == row["candidates"] and bool(hist)
        if not complete or not bounds["months"]:
            result.append({"year":year, "status":"missing-crop-or-stage", "months":None})
            continue
        # The live raster loop has integer keys. Archived JSON has string keys.
        corn = hist.get(1, hist.get("1",0))
        result.append({**bounds, "nativeResolutionM":row["resolutionM"],
                       "cornFractionOfWindowCenters":round(corn / sum(hist.values()),6),
                       "crashExposureKnown":False})
    return result


if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    if len(sys.argv) not in (2,3) or (len(sys.argv)==3 and sys.argv[2]!="--live"):
        raise SystemExit("Use crop_calendar.py WP1_CHECKOUT [--live]")
    sys.path.insert(0, str(Path(sys.argv[1]) / "safety-preview"))
    pilot = importlib.import_module("crop-progress-pilot")
    reference = json.loads((root/"season-reference.json").read_text())
    observations = reference["evidence"]
    if len(sys.argv)==3:
        if fetch_evidence(pilot) != observations:
            raise ValueError("Regional observation or source digest changed. Review before updating.")
    annual = json.loads((root/"baseline.json").read_text())["annual"]
    for row in pilot_months(annual, observations, pilot.load_evidence()):
        print("Regional bounds",json.dumps(row))
