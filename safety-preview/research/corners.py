"""One-tile corner diagnostics. Never join a crash to a corner or infer clearance."""
from collections import Counter
import hashlib
import importlib
from itertools import combinations
import json
from pathlib import Path
import sys

import numpy as np

from context import native_window, verified_tiles
from panel import get_inputs, operation, project
from pilot import arm_path, configure_grid, raw_context
from rotation import BLOCKS, CODES, fraction
from season import YEARS

STATION = 150
RADIUS = 50
MAX_DEVIATION = 20
LOW, HIGH = .10,.50


def station(line, end, distance=STATION):
    parts = list(arm_path(line,end,distance))
    if sum(np.linalg.norm(b-a) for a,b in parts) < distance-1e-6:
        return None
    return parts[-1][1]


def cross_corner(center, a, b, distance=STATION):
    """Require two near-perpendicular offsets and reject folded arms."""
    if a is None or b is None:
        return False
    x,y = a-center,b-center
    d,e = np.linalg.norm(x),np.linalg.norm(y)
    return bool(min(d,e)>=.9*distance and
                abs(np.dot(x,y)) <= np.sin(np.deg2rad(MAX_DEVIATION))*d*e)


def shape(profile):
    """Compare pixel order only. No interpretation of raw vertical units."""
    rows = profile["intervals"]
    length = profile["lengthM"]
    if not rows or not np.isfinite(length) or length<=0:
        return "unknown"
    last = 0.
    mid = []
    for r in rows:
        a,b = r["startM"],r["endM"]
        if a != last or not a<b<=length or r["status"]!="raw-pixels":
            return "unknown"
        lo,hi = r["rawCellMinZ"],r["rawCellMaxZ"]
        if lo is None or hi is None or not np.isfinite([lo,hi]).all() or lo>hi:
            return "unknown"
        if a<.75*length and b>.25*length:
            mid.append((lo,hi))
        last = b
    if last!=length or not mid:
        return "unknown"
    ends = rows[0],rows[-1]
    if min(x for x,_ in mid)>max(r["rawCellMaxZ"] for r in ends):
        return "middleHigher"
    if max(x for _,x in mid)<min(r["rawCellMinZ"] for r in ends):
        return "middleLower"
    return "other"


def identify(inputs, selected, dem, crops, read_profile, keys=None, distance=STATION):
    if distance not in (125,150,175):
        raise ValueError("Distance outside pilot stations")
    segments = {s["id"]:s for s in inputs["segments"]}
    points,kinds,seen = [],[],set()
    audit = Counter()
    for i in selected:
        node = inputs["nodes"][i]
        if len(node["legs"]) not in (3,4) or node["grade"]!="unverified":
            continue
        audit["eligibleNodes"]+=1
        arms = []
        for leg in node["legs"]:
            part = segments[leg["id"]]["parts"][leg["part"]]
            arms.append([station(project(tr,part),leg["end"],distance) for tr in (dem,crops)])
        origins = [project(tr,[node["xy"]])[0] for tr in (dem,crops)]
        for j,k in combinations(range(len(arms)),2):
            a,b = arms[j],arms[k]
            audit["armPairs"]+=1
            if not all(cross_corner(origins[m],a[m],b[m],distance) for m in range(2)):
                audit["excludedGeometry"]+=1
                continue
            # Independently station identical leg IDs in each native grid.
            # Never reproject or resample DEM values onto the crop lattice.
            points.append((a[1]+b[1])/2)
            kinds.append(shape(read_profile(a[0],b[0])))
            if keys is not None:
                keys.append((i,j,k))
            seen.add(i)
    if not points:
        raise ValueError("No eligible corners")
    return points,kinds,{**audit,"representedNodes":len(seen)}


def switch(w,v,stress=False):
    if w["resolutionM"]!=v["resolutionM"]:
        raise ValueError("Resolution boundary")
    a,b = fraction(w),fraction(v)
    if a is None or b is None:
        return None
    if a>b:
        a,b,w,v = b,a,v,w
    # Must still meet both thresholds if one pixel in either year changes
    # away from the observed contrast. The test leaves the disc fixed.
    delta = int(stress)
    return (a+delta/w["centers"]<=LOW+1e-12 and
            b-delta/v["centers"]>=HIGH-1e-12)


def paired(kinds, windows, stress=False):
    by_kind = {}
    for kind in ("middleHigher","middleLower","other","unknown"):
        ids = [i for i,k in enumerate(kinds) if k==kind]
        switched = set()
        count = missing = 0
        for i in ids:
            for y,z in BLOCKS:
                w,v = windows[y,i],windows[z,i]
                change = switch(w,v,stress)
                if change is None:
                    missing+=1
                elif change:
                    switched.add(i)
                    count+=1
        by_kind[kind] = {"corners":len(ids),"cornersWithChange":len(switched),
                         "changedPairs":count,"missingPairs":missing,
                         "completePairs":len(ids)*len(BLOCKS)-missing}
    if sum(r["corners"] for r in by_kind.values())!=len(kinds):
        raise ValueError("Unexpected terrain category")
    return by_kind


def run(staging, wp1):
    if staging.resolve().is_relative_to(Path(__file__).resolve().parents[2]):
        raise ValueError("Keep rasters outside the checkout")
    import rasterio
    sys.path.insert(0,str(wp1/"safety-preview"))
    grid = configure_grid(staging)
    inputs = get_inputs()
    selected,_,terrain = raw_context(staging,inputs)
    dem,_ = operation(terrain["pilot"]["nativeEPSG"])
    crops,crs = operation(5070)
    profile = importlib.import_module("terrain-profile").pixel_profile
    with rasterio.open(staging/"tile.tif") as ds:
        points,kinds,audit = identify(inputs,selected,dem,crops,lambda a,b:profile(ds,a,b))
    windows,sources = {},[]
    for year in YEARS:
        tiles,res,source = verified_tiles(staging,year)
        if res != (30 if year<2024 else 10):
            raise ValueError("Unexpected resolution")
        sources.append(source["manifestSHA256"])
        for i,p in enumerate(points):
            windows[year,i] = native_window(tiles,p,res,RADIUS)
        del tiles
    stats = {"geometry":audit,"byProfile":paired(kinds,windows)}
    stress = paired(kinds,windows,stress=True)
    report = {"onePixelSensitivity":stress,"terrain":terrain,"aggregate":stats,"grid":grid,"cropCRS":crs,
              "rasterManifests":sources,"stationGridM":STATION,"radiusGridM":RADIUS,
              "angleDeviationDegrees":MAX_DEVIATION,"minChordFraction":.9,
              "cdlCodes":CODES,"maxLow":LOW,"minHigh":HIGH,"crashesJoined":False,
              "clearance":None,"cropHeight":None,"terrainEffect":None}
    blob = json.dumps(report,indent=2,allow_nan=False)+"\n"
    (staging/"corner-summary.json").write_text(blob)
    print("Corner summary",json.dumps(stats,allow_nan=False))
    print("Pixel sensitivity",json.dumps(stress,allow_nan=False))
    print("Corner digest",hashlib.sha256(blob.encode()).hexdigest())


if __name__=="__main__":
    run(Path(sys.argv[1]),Path(sys.argv[2]))
