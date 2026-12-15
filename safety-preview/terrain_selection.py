"""Choose 128 m terrain strata from the unadjusted standard grid, before residuals.

No original elevations, report locations, traffic or crash data are inputs.
The ridge statistic is a terrain curvature proxy, never a road classification.
"""

from math import isfinite

import numpy as np
from rasterio.windows import Window

SIZE = 128
BORDER = 5
HALF_SPAN = 25
AXES = ("east", "north")


def scores(patch, row=0, col=0):
    """One 128x128 core with a one-pixel halo on all sides, on a 1 m grid.

    Coordinates of a positive ridge maximum are absolute standard raster indices.
    The tie order is row, column, then east-west before north-south. Each axis
    uses every center with both of its endpoints inside the same core.
    """
    z = np.ma.asarray(patch, dtype=np.float64).filled(np.nan)
    if z.shape != (SIZE + 2, SIZE + 2):
        raise ValueError("A complete 130 by 130 standard-grid patch is required")
    if not np.isfinite(z).all() or (z == -999999).any():
        return None
    de = (z[1:-1, 2:] - z[1:-1, :-2]) * 0.5
    dn = (z[:-2, 1:-1] - z[2:, 1:-1]) * 0.5  # increasing rows run south
    core = z[1:-1, 1:-1]
    d = HALF_SPAN
    rises = np.full((SIZE, SIZE, 2), -np.inf)
    rises[:, d:-d, 0] = core[:, d:-d] - 0.5 * (core[:, : -2 * d] + core[:, 2 * d :])
    rises[d:-d, :, 1] = core[d:-d, :] - 0.5 * (core[: -2 * d, :] + core[2 * d :, :])
    # C order sorts by center row, center column, then axis.
    i, j, axis = map(int, np.unravel_index(rises.argmax(), rises.shape))
    rise = float(rises[i, j, axis])
    return {
        "medianSlope": float(np.median(np.hypot(de, dn))),
        "medianEastSlope": float(np.median(de)),
        "medianNorthSlope": float(np.median(dn)),
        "ridgeScore": rise if rise > 0 else None,
        "ridgeAxis": AXES[axis] if rise > 0 else None,
        "ridgeRow": int(row + i) if rise > 0 else None,
        "ridgeCol": int(col + j) if rise > 0 else None,
    }


def _check_bounds(bounds):
    left, bottom, right, top = bounds
    if not (all(map(isfinite, bounds)) and left < right and bottom < top):
        raise ValueError("Invalid terrain extent")


def _overlaps(a, b):
    # Touching edges alone do not share any area.
    return a[0] < b[2] and a[2] > b[0] and a[1] < b[3] and a[3] > b[1]


def _fits(box, tile):
    return (
        box[0] >= tile[0] + BORDER
        and box[1] >= tile[1] + BORDER
        and box[2] <= tile[2] - BORDER
        and box[3] <= tile[3] - BORDER
    )


def _grid_offsets():
    """Every standard sample center and 1 m perimeter nodes."""
    v = np.arange(SIZE + 1, dtype=float)
    y, x = np.indices((SIZE, SIZE), dtype=float)
    x = np.concatenate((x.ravel() + 0.5, v, v, v * 0, v * 0 + SIZE))
    y = np.concatenate((y.ravel() + 0.5, v * 0, v * 0 + SIZE, v, v))
    return x, y


_DX, _DY = _grid_offsets()


def _transformed_bounds(box, op):
    # The native 5 m buffer is separate from the 1 m standard gradient halo.
    left, _, _, top = box
    e, n = op.transform(left + _DX, top - _DY, errcheck=True)
    if not np.isfinite(e).all() or not np.isfinite(n).all():
        raise ValueError("Nonfinite grid transform")
    return tuple(map(float, (np.min(e), np.min(n), np.max(e), np.max(n))))


def _winners(candidates):
    if not candidates:
        raise ValueError("No eligible standard-grid windows")
    low = min(candidates, key=lambda v: (v["medianSlope"], v["row"], v["col"]))
    high = min(candidates, key=lambda v: (-v["medianSlope"], v["row"], v["col"]))
    ridge = min(
        (v for v in candidates if v["ridgeScore"] is not None),
        key=lambda v: (-v["ridgeScore"], v["ridgeRow"], v["ridgeCol"], AXES.index(v["ridgeAxis"])),
        default=None,
    )
    return {"lowSlope": low, "highSlope": high, "ridge": ridge}


def select_windows(dataset, native_bounds, excluded, op):
    """Scan all complete anchored cores and retain every eligible candidate.

    dataset is the already verified standard tile. Native coverage means an
    unambiguous footprint for H0 and H1. Native pixel validity is assessed
    after selection. If two roles share a window, count the window only once.
    """
    grid = dataset.transform
    if (grid.a, grid.b, grid.d, grid.e) != (1, 0, 0, -1):
        raise ValueError("Expected north-up 1 m standard grid")
    if not native_bounds or len(native_bounds) > 4:
        raise ValueError("Expected one to four verified native tiles")
    excluded = list(excluded)
    for extent in [*native_bounds.values(), *excluded]:
        _check_bounds(extent)
    counts = {
        "completeCores": 0,
        "excludedOverlap": 0,
        "missingHalo": 0,
        "noUniqueH0Tile": 0,
        "outsideH1Margin": 0,
        "incompleteGradient": 0,
        "eligible": 0,
    }
    candidates = []
    for row in range(0, dataset.height - SIZE + 1, SIZE):
        for col in range(0, dataset.width - SIZE + 1, SIZE):
            counts["completeCores"] += 1
            box = tuple(map(float, dataset.window_bounds(Window(col, row, SIZE, SIZE))))
            if any(_overlaps(box, previous) for previous in excluded):
                counts["excludedOverlap"] += 1
                continue
            if not row or not col or row + SIZE >= dataset.height or col + SIZE >= dataset.width:
                counts["missingHalo"] += 1
                continue
            keys = [key for key, tile in native_bounds.items() if _fits(box, tile)]
            if len(keys) != 1:
                counts["noUniqueH0Tile"] += 1
                continue
            key = keys[0]
            h1 = _transformed_bounds(box, op)
            if [k for k, t in native_bounds.items() if _fits(h1, t)] != keys:
                counts["outsideH1Margin"] += 1
                continue
            patch = dataset.read(1, window=Window(col - 1, row - 1, SIZE + 2, SIZE + 2), masked=True)
            metrics = scores(patch, row, col)
            if metrics is None:
                counts["incompleteGradient"] += 1
                continue
            candidates.append(
                dict(row=row, col=col, key=key, bounds=list(box), h1Bounds=list(h1), **metrics)
            )
            counts["eligible"] += 1
    selected = _winners(candidates)
    unique = {(v["row"], v["col"]) for v in selected.values() if v is not None}
    return {
        "counts": counts,
        "candidates": candidates,
        "selected": selected,
        "uniqueSelectedWindows": len(unique),
        "excludedBounds": [list(b) for b in excluded],
        "nativeBorderM": BORDER,
        "stridePixels": SIZE,
        "ridgeHalfSpanM": HALF_SPAN,
        "axisTieOrder": list(AXES),
        "ridgeType": "terrain curvature proxy",
    }
