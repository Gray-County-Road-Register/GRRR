"""Validate arithmetic offline and compare optional matched-run aggregates."""
import json
from pathlib import Path
import sys

from corners import HIGH, LOW, RADIUS, STATION, MAX_DEVIATION
from rotation import BLOCKS, CODES, YEARS, SPACING, RADIUS as BUFFER, MIN_CHANGE_PP
from rotation_counts import contrast, SIDES, MIN_REPORTS

ROOT = Path(__file__).resolve().parent


def check(ref, repeat=None, corners=None, followup=None):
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
    study = ref["cornerComparison"]
    sample = study["design"]
    info = sample["cornerSampling"]
    q = sample["primary"]
    outcomes = study["aggregate"]
    if (study["repeatCellsSHA256"]!=results["cellsSHA256"] or
            info["stationGridM"]!=STATION or info["radiusGridM"]!=RADIUS or
            info["maxAngleDeviation"]!=MAX_DEVIATION or
            sample["selectedSites"]+info["excludedSites"]!=design["selectedSites"] or
            info["totalDiscs"]<2*sample["selectedSites"] or
            q["eligiblePairs"]+q["missing"]+q["belowThreshold"]!=len(BLOCKS)*sample["selectedSites"] or
            sum(q["byBlock"])!=q["eligiblePairs"] or
            any(sample[k]!=design[k] for k in ("spacingM","radiusM","changePoints","years","cdlCodes")) or
            outcomes["yearGroupsVerified"]!=2*len(YEARS) or
            outcomes["ratiosApprox95"]!=contrast(outcomes["pooled"])):
        raise ValueError("Corner comparison changed")
    for side,row in outcomes["pooled"].items():
        lo,hi = study["roundedBounds"][side]
        if (row["siteYears"]!=q["eligiblePairs"] or
                row["summerSiteDays"]!=92*q["eligiblePairs"] or not lo<=row["annual"]<=hi or
                any(row[k] is not None and row[k]<MIN_REPORTS for k in
                    ("annual","summer","other","intersectionAnnual","intersectionSummer","intersectionOther"))):
            raise ValueError("Corner counts changed")
        for prefix in ("","intersection"):
            total,a,b = [row[prefix+k if prefix else k.lower()] for k in ("Annual","Summer","Other")]
            if (a is None)!=(b is None) or (a is not None and a+b!=total):
                raise ValueError("Corner split changed")
    for k,row in tab.items():
        stress = study["onePixelSensitivity"][k]
        if (any(stress[f]!=row[f] for f in ("corners","completePairs","missingPairs")) or
                not 0<=stress["cornersWithChange"]<=min(row["cornersWithChange"],stress["changedPairs"]) or
                stress["changedPairs"]>row["changedPairs"]):
            raise ValueError("One-pixel check changed")
    if repeat is None and corners is None and followup is None:
        return
    def stable(data):
        return {k:v for k,v in data.items() if k!="checkedAt"}
    pins = json.loads((ROOT/"inputs.json").read_text())
    years = {int(y):value["manifest"] for b in pins["archives"] for y,value in b["years"].items()}
    if (repeat["source"]!=ref["source"] or repeat["design"]!=design or
            repeat["roundedBounds"]!=ref["roundedBounds"] or
            stable(repeat["aggregate"])!=stable(results) or
            followup["source"]!=ref["source"] or followup["design"]!=sample or
            followup["roundedBounds"]!=study["roundedBounds"] or
            stable(followup["aggregate"])!=stable(outcomes) or
            any(r["rasterManifests"]!=[years[y] for y in YEARS] for r in (repeat,corners,followup))):
        raise ValueError("Live inputs or counts changed. Review before using a new reference.")
    if (corners["aggregate"]!=ref["corners"] or corners["terrain"]["pilot"]!=pins["dem"] or
            corners["terrain"]["datum"]["status"]!="blocked" or
            (corners["stationGridM"],corners["radiusGridM"],corners["angleDeviationDegrees"],
             corners["minHigh"],corners["maxLow"])!=(STATION,RADIUS,MAX_DEVIATION,HIGH,LOW) or
            corners["onePixelSensitivity"]!=study["onePixelSensitivity"] or
            corners["crashesJoined"] or corners["clearance"] is not None):
        raise ValueError("Terrain inputs, safeguards or corner results changed")


if __name__=="__main__":
    staging = Path(sys.argv[1])
    check(json.loads((ROOT/"rotation-reference.json").read_text()),
          json.loads((staging/"rotation-summary.json").read_text()),
          json.loads((staging/"corner-summary.json").read_text()),
          json.loads((staging/"corner-rotation-summary.json").read_text()))
    print("Matched frozen rotation and corner results")
