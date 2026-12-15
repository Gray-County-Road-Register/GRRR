"""Descriptive comparison of standard minus original values, with fixed H0/H1 support."""

import json

import numpy as np


def _metrics(delta):
    return {
        "mean": float(delta.mean()),
        "median": float(np.median(delta)),
        "rmse": float(np.sqrt(np.mean(delta**2))),
        "p95Absolute": float(np.percentile(abs(delta), 95, method="linear")),
        "maxAbsolute": float(abs(delta).max()),
    }


def _read(window):
    def array(key, shape=(128, 128)):
        z = np.ma.asarray(window[key], dtype=np.float64).filled(np.nan)
        if z.shape != shape:
            raise ValueError(f"Incorrect {key} dimensions")
        return np.where((z == -999999) | ~np.isfinite(z), np.nan, z)

    a, h0, h1 = map(array, ("standard", "h0", "h1"))
    z = array("halo", (130, 130))
    if not np.array_equal(a, z[1:-1, 1:-1], equal_nan=True):
        raise ValueError("Standard gradient patch is misregistered")
    x, y, e, n = map(array, ("x", "y", "e", "n"))
    if not all(np.isfinite(g).all() for g in (x, y, e, n)):
        raise ValueError("Missing coordinate")
    xx = x[0, 0] + np.arange(128)
    yy = y[0, 0] - np.arange(128)
    if np.max(abs(x - xx)) > 1e-8 or np.max(abs(y - yy[:, None])) > 1e-8:
        raise ValueError("Expected north-up, 1 m standard grid")
    valid0, valid1 = np.isfinite(a) & np.isfinite(h0), np.isfinite(a) & np.isfinite(h1)
    common = valid0 & valid1
    supplied = np.ma.asarray(window["common"])
    if (
        not common.any()
        or supplied.dtype.kind != "b"
        or np.ma.getmaskarray(supplied).any()
        or not np.array_equal(supplied, common)
    ):
        raise ValueError("Empty or inconsistent common support")

    # Cores with incomplete 3x3 context can still contribute to overall
    # inter-product differences. They cannot be assigned to a terrain stratum.
    context = np.lib.stride_tricks.sliding_window_view(np.isfinite(z), (3, 3)).all(axis=(-1, -2))
    left, right, up, down = z[1:-1, :-2], z[1:-1, 2:], z[:-2, 1:-1], z[2:, 1:-1]
    east, north = (right - left) / 2, (up - down) / 2
    relief = a - (left + right + up + down) / 4
    return (float(x[0, 0]), float(y[0, 0])), {
        "H0": (a - h0)[common],
        "H1": (a - h1)[common],
        "shift": np.hypot(e - x, n - y)[common],
        "valid0": valid0.ravel(),
        "valid1": valid1.ravel(),
        "context": context[common],
        "east": east[common],
        "north": north[common],
        "relief": relief[common],
    }


def _describe(v):
    def paired(mask):
        if not mask.any():
            return {"common": 0, "H0": None, "H1": None}
        return {"common": int(mask.sum()), "H0": _metrics(v["H0"][mask]), "H1": _metrics(v["H1"][mask])}

    support = v["context"]
    e, n, r = v["east"], v["north"], v["relief"]
    ew = abs(e) >= abs(n)
    orientation = {
        "risingEast": ew & (e > 0),
        "risingWest": ew & (e < 0),
        "risingNorth": ~ew & (n > 0),
        "risingSouth": ~ew & (n < 0),
        "level": (e == 0) & (n == 0),
    }
    curvature = {"above": r > 0, "below": r < 0, "equal": r == 0}
    strata = {
        key: {label: paired(support & mask) for label, mask in groups.items()}
        for key, groups in (("orientation", orientation), ("curvature", curvature))
    }
    gradient = {"complete": int(support.sum()), "missing": int((~support).sum())}
    for key, arr in [
        ("medianEastSlope", e),
        ("medianNorthSlope", n),
        ("medianSlope", np.hypot(e, n)),
        ("medianLocalRelief", r),
    ]:
        gradient[key] = float(np.median(arr[support])) if support.any() else None
    return {
        "targetPixels": int(v["valid0"].size),
        "supportH0": int(v["valid0"].sum()),
        "supportH1": int(v["valid1"].sum()),
        "common": int(v["H0"].size),
        "H0": _metrics(v["H0"]),
        "H1": _metrics(v["H1"]),
        "horizontalShiftMin": float(v["shift"].min()),
        "horizontalShiftMax": float(v["shift"].max()),
        "gradient": gradient,
        "strata": strata,
    }


def summarize(windows):
    """Each distinct standard-grid footprint must occur once, even if it fills several roles."""
    if not windows:
        raise ValueError("No terrain windows")
    origins, data = [], []
    by_name = {}
    for name, window in windows.items():
        (x, y), record = _read(window)
        if any(abs(x - i) < 128 - 1e-8 and abs(y - j) < 128 - 1e-8 for i, j in origins):
            raise ValueError("Overlapping standard-grid windows")
        origins.append((x, y))
        data.append(record)
        by_name[name] = _describe(record)
    pooled = _describe({key: np.concatenate([v[key] for v in data]) for key in data[0]})
    means = {
        h: {k: float(np.mean([w[h][k] for w in by_name.values()])) for k in pooled[h]}
        for h in ("H0", "H1")
    }
    result = {
        "windows": by_name,
        "uniqueWindows": len(data),
        "pooled": pooled,
        "equalWindowMeans": means,
        "methods": {
            "difference": "Standard minus original at the same common standard pixel centers. No offsets.",
            "pooled": "Each common pixel counted once across distinct windows.",
            "equalWindowMeans": "Arithmetic means of each per-window statistic, including RMSE.",
            "orientation": "Dominant uphill standard-grid centered derivative. East-west wins absolute ties.",
            "curvature": "Local relief above, below or equal to four axial neighbors' mean at 1 m.",
            "strata": "Separate partitions of common cells with full 3x3 standard context. Do not combine.",
        },
    }
    json.dumps(result, allow_nan=False)
    return result
