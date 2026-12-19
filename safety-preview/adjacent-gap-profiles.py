"""Retain Rust raw pixel evidence for just the six unresolved #81 road segments.

The original #81 result kept coverage flags only. The ten part keys below
come from the pinned second cohort. Never replace the original unknowns.
"""
import json
import math
import os
from pathlib import Path
import runpy
import sys

import rasterio

ROOT = Path(__file__).resolve().parent
app = runpy.run_path(str(ROOT / "native-interval-support.py"))
require, canonical, sha = (app[k] for k in ("require", "canonical", "sha"))
gap = app["GAP"]
TARGET_SHA = "1bd170c3728ac08e5e5e4792861e9333bb61339a85711e6fe84e3128ec923000"


def targets_from_prior(raw):
    """Reproduce the compact target manifest from archived batch 2, offline."""
    require(sha(raw) == gap["PRIOR_RESULT_SHA256"], "Wrong prior result")
    prior = json.loads(raw)
    hashes = {(r["roadId"], p["vertexIndex"]): p["pieceSHA256"]
              for r in prior["roads"] for p in r["pieces"]}
    rows = []
    for rid, v, n, part in gap["targets"](prior):
        intervals = []
        for row in part["profile"]["intervals"]:
            if row["status"] == "unknown":
                if intervals and intervals[-1][1] == row["startM"]:
                    intervals[-1][1] = row["endM"]
                else:
                    intervals.append([row["startM"], row["endM"]])
        rows.append(dict(roadId=rid, vertexIndex=v, partIndex=n, endpoints=part["endpoints"],
                         lengthM=part["profile"]["lengthM"], unknown=intervals,
                         pieceSHA256=hashes[rid, v]))
    require(sha(canonical(rows)) == TARGET_SHA, "Prior interval inventory changed")
    return rows


def main(cache, out):
    require(os.environ.get("GRRR_TERRAIN_ENGINE") == "rust", "Rust required")
    from grrr_terrain import pixel_profile
    app["network"].set_network_enabled(False)
    app["check_file"](app["PINS"], app["PINS_SHA"])
    pin = json.loads(app["PINS"].read_bytes())[2]
    require(pin[0] == gap["SOURCE"] and pin[3] == gap["PINNED_SHA256"], "Wrong adjacent tile")
    targets = json.loads((ROOT / "adjacent-gap-targets.json").read_bytes())
    require(sha(canonical(targets)) == TARGET_SHA, "Unexpected targets")
    cache.mkdir(exist_ok=True)
    out.mkdir(exist_ok=False)
    for replay in (False, True):
        source = app["acquire"](cache, 2, pin, replay)
        rows = []
        with rasterio.open(cache / "02.tif") as ds:
            for target in (reversed(targets) if replay else targets):
                p = pixel_profile(ds, *target["endpoints"])
                runs = list(app["valid_runs"](p, target["lengthM"]))
                for a, b in target["unknown"]:
                    require(any(lo <= a < b <= hi for lo, hi in runs), "Prior gap still unsupported")
                rows.append(dict(target=target, profile=p))
        if replay:
            rows.reverse()
        result = dict(status="adjacent-raw-candidate-only", source=source, parts=rows,
                      targetsSHA256=TARGET_SHA, priorResultSHA256=gap["PRIOR_RESULT_SHA256"],
                      diagnosticArtifact=17048642751, originalProfilesReplaced=False,
                      candidateGridM=math.fsum(b-a for t in targets for a,b in t["unknown"]),
                      **app["FLAGS"])
        data = canonical(result)
        path = out / "adjacent.json"
        if not replay:
            path.write_bytes(data)
        else:
            require(data == path.read_bytes(), "Reverse replay mismatch")
            print("Replayed", len(rows), "parts", result["candidateGridM"], "grid m", sha(data))


if __name__ == "__main__":
    if sys.argv[1] == "--verify-prior":
        targets_from_prior(Path(sys.argv[2]).read_bytes())
    else:
        main(*map(Path, sys.argv[1:]))
