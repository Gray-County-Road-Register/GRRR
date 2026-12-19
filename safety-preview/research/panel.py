"""Descriptive proximity bounds for the approved rounded release. No event attribution."""
from collections import Counter
from itertools import product
from pathlib import Path
import json
import subprocess

import numpy as np

ROOT = Path(__file__).resolve().parent
RADII = {"junction": 250, "segment": 100}  # existing map scales, grid metres
LABELS = ("singleInside", "singleBoundary", "multiple", "outside")


def get_inputs():
    return json.loads(subprocess.check_output(["node", str(ROOT / "prepare.mjs")]))


def operation(target):
    from pyproj import CRS, network, __version__, proj_version_str
    from pyproj.transformer import TransformerGroup, AreaOfInterest
    network.set_network_enabled(False)
    group = TransformerGroup("EPSG:4326", CRS.from_epsg(target), always_xy=True,
                             area_of_interest=AreaOfInterest(-101, 37.3, -99.9, 38.1),
                             allow_ballpark=False, allow_superseded=False)
    if not group.transformers or not group.best_available:
        raise ValueError(f"Missing best regional operation to {target}")
    transform = group.transformers[0]
    if not 0 <= transform.accuracy <= 5:
        raise ValueError("Unknown or excessive nominal regional operation accuracy")
    return transform, {"source": 4326, "target": target, "order": "longitude,latitude",
                       "nominalAccuracyM": transform.accuracy, "definition": transform.definition,
                       "proj": proj_version_str, "pyproj": __version__,
                       "gridFiles": [g.short_name for op in transform.operations for g in op.grids],
                       "coordinateEpoch": None, "groundScaleApplied": False}


def project(transform, coords):
    p = np.asarray(coords, dtype=float)
    if p.ndim != 2 or p.shape[1] < 2 or not len(p) or not np.isfinite(p[:, :2]).all():
        raise ValueError("Invalid XY array")
    result = np.column_stack(transform.transform(p[:, 0], p[:, 1], errcheck=True))
    if not np.isfinite(result).all():
        raise ValueError("Projection failed")
    return result


def uncertainty(transform, lonlat):
    # Public rounding produces a rectangular cell. Enclose its four projected
    # corners, round outward and add a nominal operation allowance per layer.
    # NOT an accuracy guarantee for crash reporting or older road geometry.
    xy = project(transform, lonlat)
    farthest = np.maximum.reduce([
        np.linalg.norm(project(transform, lonlat + d) - xy, axis=1)
        for d in product((-.0005, .0005), repeat=2)
    ])
    return xy, np.ceil(farthest) + 2 * transform.accuracy


def lines_index(segments, transform):
    starts, ends, owners = [], [], []
    for i, segment in enumerate(segments):
        for line in segment["parts"]:
            xy = project(transform, line)
            valid = np.any(xy[1:] != xy[:-1], axis=1)
            starts.extend(xy[:-1][valid])
            ends.extend(xy[1:][valid])
            owners.extend([i] * int(valid.sum()))
    if len(set(owners)) != len(segments):
        raise ValueError("Degenerate road")
    a = np.asarray(starts)
    vectors = np.asarray(ends) - a
    norm2 = np.einsum("ij,ij->i", vectors, vectors)
    first = np.r_[0, np.flatnonzero(np.diff(owners)) + 1]

    def distances(point):
        d = point - a
        t = np.clip(np.einsum("ij,ij->i", d, vectors) / norm2, 0, 1)
        residual = d - t[:, None] * vectors
        # A multipart segment can contribute only once for each report.
        return np.sqrt(np.minimum.reduceat(np.einsum("ij,ij->i", residual, residual), first))
    return distances


def classify(distances, radius, budget):
    """Per-feature intervals and mutually exclusive event accounting."""
    if (not np.isfinite([radius, budget]).all() or radius <= 0 or budget < 0
            or not np.isfinite(distances).all() or np.any(distances < 0)):
        raise ValueError("Invalid distance or uncertainty")
    possible = np.flatnonzero(distances <= radius + budget)
    inside = np.flatnonzero(distances + budget <= radius)
    label = ("outside" if not len(possible) else "multiple" if len(possible) > 1
             else "singleInside" if len(inside) else "singleBoundary")
    return label, inside, possible


def annual_rows(release):
    counts = Counter(row["year"] for row in release["crashes"])
    current = int(release["asOf"][:4])
    return [{"year": year, "mapped": counts.get(year),
             "coverage": "unavailable" if year not in counts else
                         "partial" if year == current else "reported-completeness-unknown"}
            for year in range(min(counts), current + 1)]


def analyze(inputs):
    release = inputs["release"]
    nodes, segments = inputs["nodes"], inputs["segments"]
    transform, crs = operation(6468)
    node_xy = project(transform, [n["xy"] for n in nodes])
    segment_distances = lines_index(segments, transform)
    reports = release["crashes"]
    points, budgets = uncertainty(transform, np.array([[r["lng"], r["lat"]] for r in reports]))
    years = annual_rows(release)
    index = {row["year"]: i for i, row in enumerate(years)}
    # Only observed years can have a zero. The caller excludes unavailable rows.
    bounds = {k: np.zeros((len(years), n, 2), dtype=np.int32)
              for k, n in (("junction", len(nodes)), ("segment", len(segments)))}
    scenarios = {str(delta): {kind: dict.fromkeys(LABELS, 0) for kind in RADII}
                 for delta in (0, 50)}
    for r, point, budget in zip(reports, points, budgets, strict=True):
        y = index[r["year"]]
        distances = {"junction": np.linalg.norm(node_xy-point, axis=1),
                     "segment": segment_distances(point)}
        for kind, d in distances.items():
            for extra, totals in scenarios.items():
                label, inside, possible = classify(d, RADII[kind], budget + int(extra))
                totals[kind][label] += 1
                if extra == "0":
                    bounds[kind][y, inside, 0] += 1
                    bounds[kind][y, possible, 1] += 1
    for totals in scenarios.values():
        if any(sum(c.values()) != len(reports) for c in totals.values()):
            raise ValueError("Lost or double counted a report")
    for yi, row in enumerate(years):
        if row["mapped"] is not None:
            lo, hi = bounds["junction"][yi].T
            row["junctions"] = {"zeroPossible": int((hi == 0).sum()),
                                "boundaryOnly": int(((hi > 0) & (lo == 0)).sum()),
                                "oneOrMoreInside": int((lo > 0).sum())}
    summary = {"schema": 1, "source": inputs["source"], "crs": crs, "radiiGridM": RADII,
               "baseBudgetRangeM": [float(budgets.min()), float(budgets.max())],
               "additionalUncertaintyM": scenarios, "years": years,
               "inventory": {"nodes": len(nodes), "segments": len(segments),
                             "total": release["total"], "mapped": len(reports),
                             "outside": release["outside"], "missing": release["missing"]},
               "severity": dict(sorted(Counter(r["severity"] for r in reports).items())),
               "qualifications": {"seasonKnown": False, "trafficExposureKnown": False,
                                  "verifiedJunctions": False, "engineeringValidated": False,
                                  "sourcePositionAccuracyKnown": False, "causalEstimate": None}}
    return summary, bounds


if __name__ == "__main__":
    print(json.dumps(analyze(get_inputs())[0], indent=2, allow_nan=False))
