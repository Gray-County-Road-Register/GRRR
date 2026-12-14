"""Repeat proximity analysis with crop pixels from interior corner samples only."""
from collections import Counter
from itertools import combinations
from pathlib import Path
import sys

import numpy as np

from context import native_window
from corners import station, cross_corner, STATION, MAX_DEVIATION, RADIUS
from panel import project
from rotation import run


def group_windows(windows,res):
    """Pool all eligible native centres at a single site. No corner outcomes."""
    if len(windows)<2 or any(w["resolutionM"]!=res for w in windows):
        raise ValueError("Incomplete or inconsistent site geometry")
    hist = Counter()
    for w in windows:
        hist.update(w["classCounts"])
    return {"complete":all(w["complete"] for w in windows),"resolutionM":res,
            "centers":sum(w["centers"] for w in windows),
            "unknown":sum(w["unknown"] for w in windows),"classCounts":dict(hist)}


def sample_geometry(inputs,selected,tr):
    """Fix support before evaluating crops or counts, using only the crop grid."""
    segments = {s["id"]:s for s in inputs["segments"]}
    discs = {}
    for i in selected:
        node = inputs["nodes"][i]
        origin = project(tr,[node["xy"]])[0]
        pts = [station(project(tr,segments[leg["id"]]["parts"][leg["part"]]),leg["end"])
               for leg in node["legs"]]
        centers = [(a+b)/2 for a,b in combinations(pts,2) if cross_corner(origin,a,b)]
        if len(centers)<2 or any(np.linalg.norm(a-b)<=2*RADIUS for a,b in combinations(centers,2)):
            continue
        discs[i] = centers

    def sample(i,tiles,res):
        return group_windows([native_window(tiles,c,res,RADIUS) for c in discs[i]],res)

    return list(discs),sample,{"stationGridM":STATION,"radiusGridM":RADIUS,
                              "maxAngleDeviation":MAX_DEVIATION,
                              "excludedSites":len(selected)-len(discs),
                              "totalDiscs":sum(map(len,discs.values()))}


if __name__=="__main__":
    run(Path(sys.argv[1]),Path(sys.argv[2]),sample_geometry)
