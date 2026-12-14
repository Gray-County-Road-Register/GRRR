"""Regional pilot context from existing county artifacts. Never infer crop height."""
from collections import Counter
import hashlib
import importlib
import json
from pathlib import Path
import sys

import numpy as np

from panel import operation, project, RADII
from stage import PINS


def native_window(tiles, center, resolution, radius):
    """Histogram of native pixel centres in a disc, including any missing support."""
    if not tiles or resolution not in (10, 30) or not 0 < radius <= 500:
        raise ValueError("Invalid crop context window")
    x, y = center
    ox, oy = tiles[0][0][:2]
    # Reconstruct the full disc independently of the available tile extents.
    n = int(np.ceil(radius / resolution)) + 1
    u, v = np.floor((np.array([x, y]) - [ox, oy]) / resolution)
    X = ox + (u + np.arange(-n, n+1) + .5) * resolution
    Y = oy + (v + np.arange(-n, n+1) + .5) * resolution
    rows, cols = np.nonzero((Y[:, None]-y)**2 + (X[None, :]-x)**2 <= radius**2)
    xx, yy = X[cols], Y[rows]
    values = np.full(len(rows), -1, dtype=int)
    visited = np.zeros(len(rows), dtype=bool)
    for (left, bottom, right, top), pixels, mask in tiles:
        if left > x+radius or right < x-radius or bottom > y+radius or top < y-radius:
            continue
        if ((left-ox) % resolution or (top-oy) % resolution or
                pixels.shape != ((top-bottom)/resolution, (right-left)/resolution) or
                mask.shape != pixels.shape):
            raise ValueError("Misaligned native tile")
        hits = (xx >= left) & (xx < right) & (yy >= bottom) & (yy < top)
        if visited[hits].any():
            raise ValueError("Overlapping raster windows")
        visited[hits] = True
        r = ((top-yy[hits])/resolution).astype(int)
        c = ((xx[hits]-left)/resolution).astype(int)
        values[hits] = np.where(mask[r,c], pixels[r,c].astype(int), -1)
    counts = Counter(map(int, values))
    missing = sum(counts.pop(code, 0) for code in (-1, 0, 81))
    return {"resolutionM": resolution, "centers": len(values), "unknown": missing,
            "classCounts": dict(sorted(counts.items())),
            "complete": bool(len(values) and not missing)}


def verified_tiles(staging, year):
    verify = importlib.import_module("cdl-county-verify")
    source = Path(verify.__file__).with_name("cdl-mirror-pins.json")
    batch, = [b for b in PINS["archives"] if str(year) in b["years"]]
    folder = staging / str(batch["run"])
    pin = batch["years"][str(year)]
    root = folder / f"cdl-{year}"
    manifest = root / "manifest.json"
    if hashlib.sha256(manifest.read_bytes()).hexdigest() != pin["manifest"]:
        raise ValueError("County manifest digest changed")
    report = verify.verify(root, verify.read_json(folder / "gray-cdl-plan.json"),
                           year, verify.read_json(source))
    data = verify.read_json(manifest)
    tiles = []
    for item in data["tiles"]:
        with np.load(root / item["file"], allow_pickle=False) as z:
            tiles.append((item["bounds"], z["pixels"], z["bufferMask"]))
    return tiles, data["source"]["nativeResolutionM"], {
        "year": year, "run": batch["run"], "artifact": pin["artifact"],
        "manifestSHA256": report["manifestSHA256"], "snapshot": report["snapshot"],
        "retrievedAt": data["retrievedAt"], "tilesVerified": len(tiles)}


def join_year(summary, bounds, inputs, selected, year_index, windows, terrain):
    """One row per candidate/year, never per crash. Returned only in local memory."""
    year = summary["years"][year_index]
    if len(selected) != len(windows):
        raise ValueError("Incomplete pilot")
    rows = []
    for i, window in zip(selected, windows, strict=True):
        node = inputs["nodes"][i]
        counts = bounds["junction"][year_index, i]
        rows.append({"node": node["id"], "year": year["year"], "coverage": year["coverage"],
                     "nearbyBounds": None if year["mapped"] is None else counts.tolist(),
                     "annualContext": window, "terrain": terrain[node["id"]],
                     "sightDistanceM": None, "cropHeightM": None, "season": None})
    return rows


def summarize(rows):
    """Share aggregate coverage only. No crash-by-crop table or junction identifiers."""
    complete = [r["annualContext"] for r in rows if r["annualContext"] and r["annualContext"]["complete"]]
    hist = sum((Counter(w["classCounts"]) for w in complete), Counter())
    counts = [r["nearbyBounds"] for r in rows if r["nearbyBounds"] is not None]
    return {"year": rows[0]["year"], "releaseCoverage": rows[0]["coverage"],
            "candidates": len(rows), "zeroPossibleNearby": sum(hi == 0 for _, hi in counts),
            "missingCrashCoverage": len(rows)-len(counts),
            "completeWindows": len(complete), "missingOrPartialWindows": len(rows)-len(complete),
            "resolutionM": complete[0]["resolutionM"] if complete else None,
            "classCenterCountsWithOverlap": dict(sorted(hist.items())) if complete else None}


def annual_context(staging, inputs, summary, bounds, selected, terrain):
    transform, provenance = operation(5070)
    centers = project(transform, [inputs["nodes"][i]["xy"] for i in selected])
    available = {int(y) for b in PINS["archives"] for y in b["years"]}
    evidence, annual = [], []
    for yi, row in enumerate(summary["years"]):
        if row["year"] in available:
            tiles, res, source = verified_tiles(staging, row["year"])
            windows = [native_window(tiles, xy, res, RADII["junction"]) for xy in centers]
            evidence.append(source)
            del tiles
        else:
            windows = [None] * len(selected)
        joined = join_year(summary, bounds, inputs, selected, yi, windows, terrain)
        annual.append(summarize(joined))
    return {"crs": provenance, "annual": annual, "source": evidence,
            "observedHeight": False, "independentUSDAEquivalence": False,
            "unit": "native pixel centers per candidate window, overlaps retained"}
