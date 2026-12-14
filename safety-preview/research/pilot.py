"""One-tile exploratory profile pilot. Aggregate evidence only, no clearance release."""
from collections import Counter
import hashlib
import importlib
import json
from pathlib import Path
import sys

import numpy as np

from context import annual_context
from panel import analyze, get_inputs, operation, project
from stage import PINS


def arm_path(vertices, end, limit=250):
    """Walk one directed part from its junction end. Never extend a short leg."""
    if end not in ("start", "end") or not np.isfinite(vertices).all() or limit <= 0:
        raise ValueError("Invalid approach")
    line = vertices if end == "start" else vertices[::-1]
    remaining = limit
    for a, b in zip(line, line[1:]):
        distance = np.linalg.norm(b-a)
        if distance == 0:
            continue
        if distance >= remaining:
            yield a, a + (b-a) * remaining / distance
            return
        yield a, b
        remaining -= distance


def configure_grid(staging):
    from pyproj import datadir, network
    from urllib.request import build_opener
    stage = importlib.import_module("stage-nadcon")
    network.set_network_enabled(False)
    url = "https://cdn.proj.org/us_noaa_kshpgn.tif"
    path = staging / "us_noaa_kshpgn.tif"
    if not path.exists():
        with build_opener(stage.NoRedirect()).open(url, timeout=30) as r:
            data = r.read(6570)
    else:
        data = path.read_bytes()
    sha = hashlib.sha256(data).hexdigest()
    if len(data) != 6569 or sha != "3432226d84cb4a4d50ef845c7421383114d17e8c7cc8d1fe10956b8a793b535b":
        raise ValueError("Kansas grid mismatch")
    if not path.exists():
        path.write_bytes(data)
    datadir.append_data_dir(str(staging))
    return {"url": url, "sha256": sha}


def raw_context(staging, inputs):
    import rasterio
    src = importlib.import_module("terrain-pilot")
    profile = importlib.import_module("terrain-profile")
    datum = importlib.import_module("spatial-reference")
    pin = PINS["dem"]
    path = staging / "tile.tif"
    if not path.exists():
        src.fetch_asset(pin["url"], path, pin["bytes"])
    with path.open("rb") as stream:
        if (path.stat().st_size != pin["bytes"] or
                hashlib.file_digest(stream, "sha256").hexdigest() != pin["sha256"]):
            raise ValueError("Pilot DEM digest mismatch")
    segments = {s["id"]: s for s in inputs["segments"]}
    with rasterio.open(path) as ds:
        native = ds.crs.to_epsg()
        if native != pin["nativeEPSG"]:
            raise ValueError("Unexpected embedded DEM CRS")
        _, gate = datum.evaluate_manifest({"nativeHorizontalEPSG": native,
                    "documentedHorizontalEPSG": pin["reportedEPSG"],
                    "containsElevations": True}, 0.25)
        if gate["status"] != "blocked":
            raise ValueError("Pilot requires explicit re-review of datum gates")
        # Only a diagnostic under the embedded geotag hypothesis. Do not override
        # the tile CRS, assign vertical units, or pass raw elevations to a LOS test.
        tr, op = operation(native)
        xy = project(tr, [n["xy"] for n in inputs["nodes"]])
        left, bottom, right, top = ds.bounds
        selected = [i for i, (x, y) in enumerate(xy)
                    if left+300 <= x <= right-300 and bottom+300 <= y <= top-300
                    and inputs["nodes"][i]["grade"] != "conflicting_elevation_codes"]
        if not 1 <= len(selected) <= 100:
            raise ValueError("Empty or oversized pilot")
        profiles, counts = {}, Counter()
        for i in selected:
            node = inputs["nodes"][i]
            arms = []
            for leg in node["legs"]:
                part = segments[leg["id"]]["parts"][leg["part"]]
                vertices = project(tr, part)
                start = vertices[0 if leg["end"] == "start" else -1]
                if np.linalg.norm(start-xy[i]) > .02:
                    raise ValueError("Candidate and segment endpoint disagree")
                length, intervals = 0., []
                for a, b in arm_path(vertices, leg["end"]):
                    section = profile.pixel_profile(ds, a, b)
                    intervals.extend(section["intervals"])
                    length += section["lengthM"]
                if not intervals:
                    raise ValueError("Empty approach")
                valid = all(r["status"] == "raw-pixels" for r in intervals)
                status = "unknown" if not valid else "short" if length < 249.99999 else "covered"
                counts[status] += 1
                counts["intervals"] += len(intervals)
                arms.append({"segment": leg["id"], "end": leg["end"], "part": leg["part"],
                             "status": status, "gridM": length,
                             "minRaw": min(r["rawCellMinZ"] for r in intervals) if valid else None,
                             "maxRaw": max(r["rawCellMaxZ"] for r in intervals) if valid else None})
            profiles[node["id"]] = arms
    return selected, profiles, {"pilot": pin, "rawProfileCRS": op, "datum": gate,
                                "candidates": len(selected), "approaches": dict(counts),
                                "groundDistanceKnown": False, "sightDistance": None,
                                "verticalUnits": None, "historicalApplicability": None}


def main(staging, wp1):
    if staging.resolve().is_relative_to(Path(__file__).resolve().parents[2]):
        raise ValueError("Keep raster staging outside the checkout")
    sys.path.insert(0, str(wp1 / "safety-preview"))
    inputs = get_inputs()
    summary, bounds = analyze(inputs)
    grid = configure_grid(staging)
    selected, profiles, terrain = raw_context(staging, inputs)
    print("Terrain coverage", json.dumps(terrain, allow_nan=False), flush=True)
    crops = annual_context(staging, inputs, summary, bounds, selected, profiles)
    print("Paired coverage", json.dumps(crops["pairedCoverage"]))
    report = {"weekly": summary, "terrain": terrain, "cdl": crops,
              "wp1": PINS["wp1"], "grid": grid, "status": "coverage-only"}
    target = staging / "pilot-summary.json"
    target.write_text(json.dumps(report, indent=2, allow_nan=False)+"\n")
    for row in crops["annual"]:
        print("Coverage", json.dumps(row, allow_nan=False))
    print("Coverage summary SHA256", hashlib.sha256(target.read_bytes()).hexdigest())


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
