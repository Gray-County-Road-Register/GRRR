"""Same-location comparisons of annual CDL composition and KDOT proximity counts.

Assign locations without consulting crash outcomes. Never publish a location
list, individual report, single-site result or obstruction classification.
"""
import hashlib
import json
from pathlib import Path
import sys

import numpy as np

from context import native_window, verified_tiles
from panel import get_inputs, analyze, project, operation
from pilot import configure_grid
from season import YEARS, MIN_REPORTS

BLOCKS = tuple(zip(YEARS[::2], YEARS[1::2]))
SPACING = 700  # grid metres, more than twice (250 m + 75 m)
RADIUS = 250
MIN_CHANGE_PP = 15
CODES = (1, 4)  # single-crop corn and sorghum


def isolated(nodes, xy):
    """Spacing is measured to ALL other candidates before exclusions."""
    if len(nodes) != len(xy) or xy.shape != (len(nodes), 2) or not np.isfinite(xy).all():
        raise ValueError("Missing or invalid projected locations")
    if len({n["id"] for n in nodes}) != len(nodes):
        raise ValueError("Duplicate node identity")
    return [i for i,n in enumerate(nodes)
            if n["grade"] == "unverified" and len(n["legs"]) in (3,4)
            and np.count_nonzero(np.linalg.norm(xy-xy[i],axis=1) <= SPACING) == 1]


def fraction(window, codes=CODES):
    if not window["complete"] or window["unknown"]:
        return None
    hist = window["classCounts"]
    total = window["centers"]
    if not total or sum(hist.values()) != total or any(n < 0 for n in hist.values()):
        raise ValueError("Invalid class histogram")
    return sum(hist.get(c,0) for c in codes)/total


def assignments(indices, windows, limit_pp=MIN_CHANGE_PP, codes=CODES):
    """One higher and one lower year per eligible site-pair. Retain zeros."""
    if len(indices) != len(set(indices)) or not 0 < limit_pp <= 100:
        raise ValueError("Duplicate location or invalid change")
    pairs = []
    missing = 0
    for a,b in BLOCKS:
        for i in indices:
            w1,w2 = windows[a,i], windows[b,i]
            if w1["resolutionM"] != w2["resolutionM"]:
                raise ValueError("Resolution boundary")
            x,y = fraction(w1,codes), fraction(w2,codes)
            if x is None or y is None:
                missing += 1
                continue
            if abs(x-y)*100 + 1e-10 >= limit_pp:
                high,low = (a,b) if x>y else (b,a)
                pairs.append((i,high,low,max(x,y),min(x,y)))
    return pairs, missing


def membership(pairs):
    groups = {year:{"higher":[], "lower":[]} for year in YEARS}
    used = set()
    for i,h,l,x,y in pairs:
        if (min(h,l),max(h,l)) not in BLOCKS or not 0 <= y < x <= 1:
            raise ValueError("Unpaired location or invalid fraction")
        for year,key in ((h,"higher"),(l,"lower")):
            if (year,i) in used:
                raise ValueError("Duplicate location-year")
            used.add((year,i))
            groups[year][key].append(i)
    return groups


def aggregate_design(pairs, missing, n):
    if not pairs:
        return {"eligiblePairs":0, "missing":missing, "belowThreshold":len(BLOCKS)*n-missing}
    return {"eligiblePairs":len(pairs), "uniqueSites":len({p[0] for p in pairs}),
            "missing":missing, "belowThreshold":len(BLOCKS)*n-len(pairs)-missing,
            "higherFirst":sum(h < l for _,h,l,_,_ in pairs),
            "meanHigherShare":round(sum(p[3] for p in pairs)/len(pairs),5),
            "meanLowerShare":round(sum(p[4] for p in pairs)/len(pairs),5),
            "byBlock":[sum(min(h,l)==a for _,h,l,_,_ in pairs) for a,_ in BLOCKS]}


def rounded_bounds(groups, years, counts):
    lookup = {r["year"]:i for i,r in enumerate(years)
              if r["coverage"] == "reported-completeness-unknown" and r["mapped"]}
    if not set(YEARS) <= lookup.keys():
        raise ValueError("A comparison year is missing or partial")
    out = {}
    for year,buckets in groups.items():
        for name,indices in buckets.items():
            low,high = counts[lookup[year], indices, :].sum(axis=0)
            out[year,name] = (int(low),int(high))
    return out


def run(staging, wp1, corner_sampler=None):
    if staging.resolve().is_relative_to(Path(__file__).resolve().parents[2]):
        raise ValueError("Keep rasters outside the checkout")
    sys.path.insert(0,str(wp1 / "safety-preview"))
    inputs = get_inputs()
    nodes = inputs["nodes"]
    tr,ks = operation(6468)
    xy = project(tr, [n["xy"] for n in nodes])
    selected = isolated(nodes,xy)
    if not 1 <= len(selected) < len(nodes):
        raise ValueError("Unsupported candidate cohort")
    grid = configure_grid(staging)
    tr,albers = operation(5070)
    if corner_sampler:
        selected, sample, geometry = corner_sampler(inputs,selected,tr)
    else:
        centers = project(tr, [nodes[i]["xy"] for i in selected])
    windows, sources = {}, []
    for year in YEARS:
        tiles, res, source = verified_tiles(staging, year)
        if res != (30 if year < 2024 else 10):
            raise ValueError("Unexpected resolution")
        sources.append(source["manifestSHA256"])
        if corner_sampler:
            for i in selected:
                windows[year,i] = sample(i,tiles,res)
        else:
            for i,center in zip(selected,centers,strict=True):
                windows[year,i] = native_window(tiles,center,res,RADIUS)
        del tiles
    pairs,missing = assignments(selected,windows)
    groups = membership(pairs)
    design = {"spacingM":SPACING,"radiusM":RADIUS,"changePoints":MIN_CHANGE_PP,
              "selectedSites":len(selected), "years":YEARS, "cdlCodes":CODES,
              "primary":aggregate_design(pairs,missing,len(selected))}
    if corner_sampler:
        design["cornerSampling"] = geometry
    if len(pairs)<MIN_REPORTS:
        raise ValueError("Insufficient matched windows")
    print("Matched design",json.dumps(design),flush=True)
    summary,bounds = analyze(inputs)
    if max(summary["baseBudgetRangeM"]) > 75 or summary["radiiGridM"]["junction"]!=RADIUS:
        raise ValueError("Recheck spacing and radius")
    annual = rounded_bounds(groups,summary["years"],bounds["junction"])
    print("Rounded bounds",json.dumps(pooled_bounds(annual)),flush=True)
    from rotation_counts import verify_counts
    results = verify_counts(nodes,groups,annual,inputs["release"])
    report = {"design":design,"source":inputs["source"],"rasterManifests":sources,
              "grid":grid,"projected":ks,"cropCRS":albers, "aggregate":results,
              "roundedBounds":pooled_bounds(annual),
              "terrainEffect":None,"cropHeight":None,"vehicleEntries":None,
              "fieldVerification":False,"riskEstimate":None}
    blob = json.dumps(report,indent=2,allow_nan=False)+"\n"
    target = "corner-rotation-summary.json" if corner_sampler else "rotation-summary.json"
    (staging/target).write_text(blob)
    print("Matched summary",json.dumps(results,allow_nan=False))
    print("Summary digest",hashlib.sha256(blob.encode()).hexdigest())


def pooled_bounds(annual):
    return {label:[sum(annual[y,label][k] for y in YEARS) for k in (0,1)]
            for label in ("higher","lower")}


if __name__ == "__main__":
    run(Path(sys.argv[1]),Path(sys.argv[2]))
