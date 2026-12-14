"""Validate arithmetic offline and compare optional matched-run aggregates."""
import json
from pathlib import Path
import sys

from corners import HIGH, LOW, RADIUS, STATION, MAX_DEVIATION
from rotation import BLOCKS, CODES, YEARS, SPACING, RADIUS as BUFFER, MIN_CHANGE_PP
from rotation_counts import contrast, SIDES, MIN_REPORTS

ROOT = Path(__file__).resolve().parent


def check(ref, repeat=None, corners=None):
    design = ref["design"]
    p = design["primary"]
    n = p["eligiblePairs"]
    results = ref["aggregate"]
    pooled = results["pooled"]
    if (tuple(design["years"])!=YEARS or tuple(design["cdlCodes"])!=CODES or
            (design["spacingM"],design["radiusM"],design["changePoints"])!=
            (SPACING,BUFFER,MIN_CHANGE_PP) or
            len(p["byBlock"])!=len(BLOCKS) or sum(p["byBlock"])!=n or
            n+p["missing"]+p["belowThreshold"]!=len(BLOCKS)*design["selectedSites"] or
            not 0<p["uniqueSites"]<=min(n,design["selectedSites"]) or
            results["suppressBelow"]!=MIN_REPORTS or results["yearGroupsVerified"]!=2*len(YEARS)):
        raise ValueError("Matched design changed")
    for side in SIDES:
        row = pooled[side]
        lo,hi = ref["roundedBounds"][side]
        if (row["siteYears"]!=n or row["summerSiteDays"]!=92*n or
                not 273*n<=row["otherSiteDays"]<=274*n or not lo<=row["annual"]<=hi or
                row["summer"]+row["other"]!=row["annual"] or
                not MIN_REPORTS<=row["intersectionAnnual"]<=row["annual"] or
                row["intersectionSummer"] is not None or row["intersectionOther"] is not None):
            raise ValueError("Counts or suppression changed")
    if (contrast(pooled)!=results["ratiosApprox95"] or
            results["cellsSHA256"]!=ref["firstRun"]["cellsSHA256"]):
        raise ValueError("Contrasts or source cells changed")
    tab = ref["corners"]["byProfile"]
    geom = ref["corners"]["geometry"]
    if (set(tab)!={"middleHigher","middleLower","other","unknown"} or
            sum(v["corners"] for v in tab.values())!=geom["armPairs"]-geom["excludedGeometry"] or
            any(v["completePairs"]+v["missingPairs"]!=v["corners"]*len(BLOCKS) or
                not 0<=v["cornersWithChange"]<=min(v["corners"],v["changedPairs"]) or
                v["changedPairs"]>v["completePairs"] for v in tab.values())):
        raise ValueError("Corner accounting changed")
    if repeat is None and corners is None:
        return
    def stable(data):
        return {k:v for k,v in data.items() if k!="checkedAt"}
    pins = json.loads((ROOT/"inputs.json").read_text())
    years = {int(y):value["manifest"] for b in pins["archives"] for y,value in b["years"].items()}
    if (repeat["source"]!=ref["source"] or repeat["design"]!=design or
            repeat["roundedBounds"]!=ref["roundedBounds"] or
            stable(repeat["aggregate"])!=stable(results) or
            any(r["rasterManifests"]!=[years[y] for y in YEARS] for r in (repeat,corners))):
        raise ValueError("Live inputs or counts changed. Review before using a new reference.")
    if (corners["aggregate"]!=ref["corners"] or corners["terrain"]["pilot"]!=pins["dem"] or
            corners["terrain"]["datum"]["status"]!="blocked" or
            (corners["stationGridM"],corners["radiusGridM"],corners["angleDeviationDegrees"],
             corners["minHigh"],corners["maxLow"])!=(STATION,RADIUS,MAX_DEVIATION,HIGH,LOW) or
            corners["crashesJoined"] or corners["clearance"] is not None):
        raise ValueError("Terrain inputs, safeguards or corner results changed")


if __name__=="__main__":
    staging = Path(sys.argv[1])
    check(json.loads((ROOT/"rotation-reference.json").read_text()),
          json.loads((staging/"rotation-summary.json").read_text()),
          json.loads((staging/"corner-summary.json").read_text()))
    print("Matched frozen rotation and corner results")
