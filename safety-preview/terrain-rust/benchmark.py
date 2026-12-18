"""Time the same retained geometry through the GRRR Python and Rust adapters."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import runpy
from statistics import median
import sys
from time import perf_counter

import numpy
import rasterio

import grrr_terrain as rust
from prepare import canonical

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ["GRRR_TERRAIN_ENGINE"] = "python"
batch = runpy.run_path(str(ROOT / "pinned-tile-road-batch.py"))
python_profile = batch["adapter"]["pixel_profile"]


def terrain(plan, tiles, profile):
    batch["adapter"]["pixel_profile"] = profile
    processing = encoding = 0.
    for b in plan["batches"]:
        t = perf_counter()
        with rasterio.open(tiles / b["tile"]) as ds:
            rows = [batch["piece_profile"](ds, a, z) for a, z, _ in b["pieces"]]
        processing += perf_counter() - t
        t = perf_counter()
        for i, (p, (_, _, expected)) in enumerate(zip(rows, b["pieces"], strict=True)):
            if hashlib.sha256(canonical(p)).hexdigest() != expected:
                raise ValueError(f"Retained profile mismatch on {b['tile']}, piece {i}")
        del rows
        encoding += perf_counter() - t
    return {"profiles": processing, "profilesWithJsonAndHash": processing + encoding}


def corridor(tiles, profile, native):
    import relative_corridor as rc
    model = runpy.run_path(str(ROOT / "relative_profile.py"))
    if native:
        model["evaluate"].__globals__.update(Chord=rust.Chord, relative_rows=rust.relative_rows)
    raw = []
    with rasterio.open(tiles / rc.URL.split("/")[-1]) as ds:
        for i in rc.OFFSETS:
            p = profile(ds, *rc.endpoints(i))
            obj = rc.single_profile(p, i)
            if obj["sourceAIntervalsSHA256"] != (rc.ZERO_SHA256 if not i else model["OFFSET_DIGESTS"][i]):
                raise ValueError("D Road source mismatch")
            obj["assets"] = [{"sourceId": rc.SOURCE, "asset": {"sha256": model["TIFF"]}}]
            raw.append(obj)
    t = perf_counter()
    reports = [model["evaluate"](p, target=target) for p in raw for target in (2., 3.5)]
    elapsed = perf_counter() - t
    return elapsed, reports


def main(plan_path, tiles, rounds):
    raw = plan_path.read_bytes()
    plan = json.loads(raw)
    for name, a in plan["tiles"].items():
        if Path(name).name != name or (tiles / name).stat().st_size != a["bytes"]:
            raise ValueError("Invalid tile name or size")
        with (tiles / name).open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != a["sha256"]:
                raise ValueError(f"Changed tile {name}")
    bs = plan["batches"]
    counts = {k: sum(b[k] for b in bs) for k in ("roads", "parts", "intervals", "unknown", "gridM", "unknownM")}
    counts.update(tiles=len(plan["tiles"]), batches=len(bs))
    print(counts, flush=True)
    samples = {"python": [], "rust": []}
    ref = None
    for r in range(rounds):
        for name in (("python", "rust") if r % 2 == 0 else ("rust", "python")):
            profile = python_profile if name == "python" else rust.pixel_profile
            times = terrain(plan, tiles, profile)
            times["dRoadModel"], reports = corridor(tiles, profile, name == "rust")
            if ref is None:
                ref = reports
            elif reports != ref:
                raise ValueError("Relative profiles or ray outputs changed")
            samples[name].append(times)
            print(name, times, flush=True)
    summary = {}
    for k in times:
        py, rs = (median(t[k] for t in samples[n]) for n in ("python", "rust"))
        summary[k] = dict(pythonSeconds=py, rustSeconds=rs, speedup=py / rs)
    return dict(selectionSHA256=hashlib.sha256(raw).hexdigest(), counts=counts,
                mismatchedProfiles=0, dRoadRays=sum(len(x["rays"]) for x in ref),
                dRoadReportDifferences=0, samplesSeconds=samples, median=summary,
                python=platform.python_version(), rasterio=rasterio.__version__,
                numpy=numpy.__version__, gdal=rasterio.__gdal_version__)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument("tiles", type=Path)
    parser.add_argument("--rounds", type=int, default=2)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.rounds < 1:
        parser.error("Expected at least one round")
    result = main(args.plan, args.tiles, args.rounds)
    args.output.write_text(json.dumps(result, indent=2, allow_nan=False) + "\n")
    print(result["median"])
