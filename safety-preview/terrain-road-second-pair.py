"""Second, disjoint standard DEM pair; bounded raw mask diagnostic only."""
import hashlib
import json
import runpy
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
mask = runpy.run_path(str(ROOT / "terrain-road-mask-pilot.py"))
PRIOR = frozenset(("63e73019d34efa0476ae83d3", "649286b4d34ef77fcb0061e5"))


def eligible_plan(plan):
    """Prefer unequal catalog rectangles, never rank on raster values."""
    if plan.get("countyFips") != "20069" or plan.get("status") != "catalog-rectangle-candidates-only":
        raise ValueError("Wrong plan")
    products = {p["sourceId"]: p for p in plan["candidateProducts"]}
    if len(products) != len(plan["candidateProducts"]):
        raise ValueError("Duplicate source ID")
    for unequal in (True, False):
        segments = []
        for road in plan["segments"]:
            pieces = []
            for piece in road["pieces"]:
                intervals = []
                for interval in piece["intervals"]:
                    ids = interval["sourceIds"]
                    if len(ids) != 2 or len(set(ids)) != 2 or PRIOR.intersection(ids):
                        continue
                    if unequal and products[ids[0]]["bounds"] == products[ids[1]]["bounds"]:
                        continue
                    intervals.append(interval)
                if intervals:
                    pieces.append({**piece, "intervals": intervals})
            if pieces:
                segments.append({"roadId": road["roadId"], "pieces": pieces})
        derived = {"countyFips": plan["countyFips"], "status": plan["status"],
                   "candidateProducts": plan["candidateProducts"], "segments": segments,
                   "selectionFilter": {"excludedSourceIds": sorted(PRIOR),
                                       "requireUnequalCatalogRectangles": unequal,
                                       "notACoverageInventory": True}}
        try:
            selected = mask["select"](derived)
        except ValueError as exc:
            if str(exc) != "No bounded two-product candidate":
                raise
            continue
        return derived, selected
    raise ValueError("No bounded disjoint pair; no acquisition")


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main(plan_path, out):
    original = json.loads(plan_path.read_bytes())
    derived, chosen = eligible_plan(original)
    out.mkdir(exist_ok=False)
    filtered = out / "filtered-plan.json"
    filtered.write_text(json.dumps(derived, sort_keys=True, indent=2, allow_nan=False))
    manifest = {"originalPlanSHA256": digest(plan_path), "filteredPlanSHA256": digest(filtered),
                "selectionFilter": derived["selectionFilter"], "frozenSelection": chosen,
                "ranking": "unequal rectangles first, then existing angular-extent ranking; disjoint from first pair",
                "acquisitionCapBytes": 2 * mask["CAP"], "visibilityAssessmentAuthorized": False}
    path = out / "manifest.json"
    path.write_text(json.dumps(manifest, sort_keys=True, indent=2, allow_nan=False))
    mask["main"](filtered, out / "diagnostic")
    selection = out / "diagnostic" / "selection.json"
    if json.loads(selection.read_text()) != chosen:
        raise ValueError("Selection changed")
    result_path = out / "diagnostic" / "result.json"
    result = json.loads(result_path.read_text())
    if result["sourcePlanSHA256"] != digest(filtered) or result["selectionSHA256"] != digest(selection):
        raise ValueError("Evidence hash mismatch")
    rows = result["cells"]
    counts = {"both": 0, "a-only": 0, "b-only": 0, "neither": 0}
    for row in rows:
        flags = tuple(row[k]["status"] == "valid" for k in ("a", "b"))
        counts[{(True, True): "both", (True, False): "a-only",
                (False, True): "b-only", (False, False): "neither"}[flags]] += 1
    manifest.update({"resultSHA256": digest(result_path), "selectionSHA256": digest(selection),
                     "diagnosticStatus": result["status"],
                     "supportCellCounts": counts if rows else None,
                     "summary": result.get("summary"),
                     "actualSeamEstablished": False, "countywideCoverageVerified": False})
    path.write_text(json.dumps(manifest, sort_keys=True, indent=2, allow_nan=False))
    print(json.dumps({k: manifest[k] for k in ("diagnosticStatus", "supportCellCounts", "summary")}, indent=2))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
