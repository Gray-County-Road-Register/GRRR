"""WP3. Only combine coverage intervals. Keep all native Z profiles separate."""
import hashlib
import itertools
import json
import math
import os
from pathlib import Path
import runpy
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.error import URLError

import rasterio
from pyproj import Transformer, network

ROOT = Path(__file__).resolve().parent
BASE = runpy.run_path(str(ROOT / "thirty-fifth-native-dem-cohort.py"))
BATCH, THIRD = BASE["batch"], BASE["third"]
GAP = THIRD["gap"]
canonical, sha = BATCH["canonical"], BATCH["sha"]
PINS = ROOT / "native-interval-pins.json"
PINS_SHA = "dcf7a0feb9dcd1d82a04e89e5c47f044cade1ca8bd769e7aea5b342e30ce3f3e"
PRIOR_SHA = "bf62cd3f69dfb60d3f96a5b9f98ba9bcd455bade5bf8d8ec99479c0a5f37f9c9"
TARGET_SHA = "9bfe79fabbd54e44592a2b0277f0bff0bbb6ad277fc80f2936173f44c4c43ec6"
PROJECT = "KS_StatewideFordGray_2018_A18"
PREFIX = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/"
FLAGS = dict(roadGeometryVerified=False, verticalDatumVerified=False,
             gridToGroundApplied=False, continuousTerrainVerified=False,
             countywideCoverageVerified=False, visibilityAssessmentAuthorized=False,
             mosaicAuthorized=False, seamVerified=False)


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def check_file(path, digest):
    with path.open("rb") as f:
        require(hashlib.file_digest(f, "sha256").hexdigest() == digest, path.name)


def intersects(a, b):
    return a[0] <= b[2] and b[0] <= a[2] and a[1] <= b[3] and b[1] <= a[3]


def select(roads, plan_path):
    check_file(roads, THIRD["ROAD_SHA"])
    check_file(plan_path, THIRD["PLAN_SHA"])
    check_file(PINS, PINS_SHA)
    pins = json.loads(PINS.read_bytes())
    require(len(pins) == len({p[0] for p in pins}) == len({p[1] for p in pins}) == 35,
            "Duplicate or missing native pin")
    plan = json.loads(plan_path.read_bytes())
    old = BASE["exclusions"](plan)
    done = old | {"ng911:1413247728320", "ng911:14132477291604", "ng911:14132477291605"}
    require(len(done) == 1763 and sha(canonical(sorted(done))) == PRIOR_SHA, "Prior IDs")
    by_id = {s["roadId"]: s for s in plan["segments"]}
    require(len(by_id) == len(plan["segments"]) == 1985 and done <= by_id.keys(), "Plan IDs")
    todo = sorted(by_id.keys() - done)
    require(len(todo) == 222 and sha(canonical(todo)) == TARGET_SHA, "Target IDs")
    op = Transformer.from_crs("EPSG:4326", "EPSG:26914", always_xy=True, allow_ballpark=False)
    result = []
    for rid in todo:
        pieces = []
        for q in by_id[rid]["pieces"]:
            require(q["insideCatalogQuery"] and q["vertexIndex"] == len(pieces), "Source piece")
            a, b = (op.transform(*q[k], errcheck=True) for k in ("startLonLat", "endLonLat"))
            length = math.dist(a, b)
            require(0 < length <= 2000, "Unexpected chord length")
            # Conservative bounding box. Only the actual traversal supplies support.
            box = (*map(min, a, b), *map(max, a, b))
            tiles = [i for i, pin in enumerate(pins) if intersects(box, pin[4])]
            pieces.append({k: q[k] for k in ("startLonLat", "endLonLat", "vertexIndex")} |
                          dict(startXY=a, endXY=b, lengthGridM=length, tiles=tiles))
        require(pieces, "Empty road")
        result.append(dict(roadId=rid, pieces=pieces))
    require(sum(len(r["pieces"]) for r in result) == 1554, "Piece inventory")
    require({i for r in result for q in r["pieces"] for i in q["tiles"]} == set(range(35)),
            "Unexpected required tile set")
    return result, pins, dict(description=op.description, accuracyM=op.accuracy)


def acquire(cache, i, pin, replay):
    source, key, size, digest, bounds = pin
    url = f"{PREFIX}{PROJECT}/TIFF/USGS_1M_14_{key}_{PROJECT}.tif"
    path = cache / f"{i:02}.tif"
    receipt = path.with_suffix(".json")
    if not replay and not path.exists():
        for attempt in range(3):
            temp = path.with_suffix(f".{attempt}.part")
            try:
                asset = BATCH["mask"]["pilot"]["fetch_asset"](url, temp, BATCH["mask"]["CAP"])
                break
            except (URLError, TimeoutError, ConnectionError):
                temp.unlink(missing_ok=True)
                if attempt == 2:
                    raise
                time.sleep(2 ** attempt)
        require(asset["sha256"] == digest and asset["bytes"] == size, "Changed raster")
        receipt.write_bytes(canonical(asset))
        temp.rename(path)
    asset = json.loads(receipt.read_bytes())
    require((asset["url"], asset["bytes"], asset["sha256"]) == (url, size, digest)
            and path.stat().st_size == size, "Asset receipt")
    check_file(path, digest)
    with rasterio.open(path) as ds:
        header = BATCH["mask"]["header"](ds)
        require(header["bounds"] == bounds and header["shape"] == [10012, 10012],
                "Actual native extent differs from receipt")
    print("Checked", key, flush=True)
    return dict(sourceId=source, asset=asset, header=header)


def valid_runs(profile, length):
    require(profile["lengthM"] == length, "Mismatched chord length")
    rows = profile["intervals"]
    GAP["partition"](rows, length)
    cursor = 0.
    start = None
    for row in rows:
        require(row["startM"] == cursor, "Gap or overlap inside one profile")
        low, high = row["rawCellMinZ"], row["rawCellMaxZ"]
        if row["status"] == "raw-pixels":
            require(math.isfinite(low) and math.isfinite(high) and low <= high, "Bad Z")
            if start is None:
                start = cursor
        else:
            require(low is None and high is None, "Unknown has elevation")
            if start is not None:
                yield start, cursor
                start = None
        cursor = row["endM"]
    require(cursor == length, "Truncated profile")
    if start is not None:
        yield start, cursor


def sample(cache, out, selected, replay):
    parts = [(r["roadId"], q) for r in selected for q in r["pieces"]]
    inputs = [[str(q["lengthGridM"])] for _, q in parts]
    (out / "profiles").mkdir()
    for i in (reversed(range(35)) if replay else range(35)):
        rows = []
        with rasterio.open(cache / f"{i:02}.tif") as ds:
            for k, (rid, q) in enumerate(parts):
                if i not in q["tiles"]:
                    continue
                p = BATCH["adapter"]["pixel_profile"](ds, q["startXY"], q["endXY"])
                for a, b in valid_runs(p, q["lengthGridM"]):
                    inputs[k].append(f"{i}:{a}:{b}")
                rows.append(dict(roadId=rid, vertexIndex=q["vertexIndex"], profile=p))
        (out / "profiles" / f"{i:02}.json").write_bytes(canonical(rows))
    return inputs


def support(binary, selected, inputs):
    raw = "".join(" ".join(row) + "\n" for row in inputs)
    result = subprocess.run([str(binary.resolve())], input=raw, text=True,
                            stdout=subprocess.PIPE, check=True)
    lines = result.stdout.splitlines()
    require(len(lines) == len(inputs), "Missing support row")
    stream = iter(lines)
    roads = []
    for r in selected:
        pieces, known, unknown = [], [], []
        for q in r["pieces"]:
            spans = []
            cursor = 0.
            valid_bits = sum(1 << i for i in q["tiles"])
            for token in next(stream).split():
                mask, a, b = token.split(":")
                a, b, mask = float(a), float(b), int(mask)
                require(a == cursor and a < b <= q["lengthGridM"] and not mask & ~valid_bits,
                        "Invalid support span")
                spans.append([a, b, mask])
                (known if mask else unknown).append(b-a)
                cursor = b
            require(cursor == q["lengthGridM"], "Incomplete support")
            pieces.append(dict(vertexIndex=q["vertexIndex"], spans=spans))
        roads.append(dict(roadId=r["roadId"], pieces=pieces, knownGridM=math.fsum(known),
                          unknownGridM=math.fsum(unknown)))
    return roads


def seams(cache, sources):
    results = []
    for i, j in itertools.combinations(range(len(sources)), 2):
        if not intersects(sources[i]["header"]["bounds"], sources[j]["header"]["bounds"]):
            continue
        with rasterio.open(cache / f"{i:02}.tif") as a, rasterio.open(cache / f"{j:02}.tif") as b:
            # The original west/east field names here mean first/second input.
            diagnostic = GAP["seam_diagnostic"](a, b)
            results.append(dict(first=i, second=j, sameLattice=BATCH["mask"]["same_lattice"](a, b),
                                diagnostic=diagnostic))
    require(len(results) == 106, "Unexpected overlap inventory")
    return results


def main(mode, roads, plan, binary, cache, out):
    require(os.environ.get("GRRR_TERRAIN_ENGINE") == "rust" and
            BATCH["adapter"]["pixel_profile"].__module__ == "grrr_terrain", "Rust required")
    network.set_network_enabled(False)
    require(mode in ("run", "replay"), "Expected run or replay")
    replay = mode == "replay"
    selected, pins, operation = select(roads, plan)
    out.mkdir(exist_ok=False)
    (out / "selection.json").write_bytes(canonical(selected))
    cache.mkdir(exist_ok=True)
    with ThreadPoolExecutor(max_workers=3) as pool:
        sources = list(pool.map(lambda i: acquire(cache, i, pins[i], replay), range(len(pins))))
    (out / "sources.json").write_bytes(canonical(sources))
    inputs = sample(cache, out, selected, replay)
    rows = support(binary, selected, inputs)
    (out / "support.json").write_bytes(canonical(rows))
    pairs = seams(cache, sources)
    (out / "seams.json").write_bytes(canonical(pairs))
    summary = dict(roadCount=len(rows), pieceCount=len(inputs), sourceCount=len(sources),
                   full=sum(r["unknownGridM"] == 0 for r in rows),
                   partial=sum(min(r["knownGridM"], r["unknownGridM"]) > 0 for r in rows),
                   missing=sum(r["knownGridM"] == 0 for r in rows),
                   knownGridM=math.fsum(r["knownGridM"] for r in rows),
                   unknownGridM=math.fsum(r["unknownGridM"] for r in rows),
                   overlapGridM=math.fsum(b-a for r in rows for q in r["pieces"]
                                          for a, b, mask in q["spans"] if mask.bit_count() > 1),
                   status="raw-native-support-only", **FLAGS)
    (out / "summary.json").write_bytes(canonical(summary))
    files = {p.relative_to(out).as_posix(): sha(p.read_bytes())
             for p in out.rglob("*.json")}
    manifest = dict(files=files, priorIDsSHA256=PRIOR_SHA, newIDsSHA256=TARGET_SHA,
                    pinSHA256=PINS_SHA, planSHA256=THIRD["PLAN_SHA"], roadsSHA256=THIRD["ROAD_SHA"],
                    catalogSHA256=BASE["fourth"]["CATALOG_SHA"], operation=operation,
                    horizontalCRS="EPSG:26914", engine="rust", **FLAGS)
    (out / "manifest.json").write_bytes(canonical(manifest))
    print(json.dumps(summary))


if __name__ == "__main__":
    main(sys.argv[1], *map(Path, sys.argv[2:]))
