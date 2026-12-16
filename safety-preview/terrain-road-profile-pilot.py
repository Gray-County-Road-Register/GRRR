"""Pinned road-aligned raw pixel diagnostic. No datum, lane or visibility approval."""
import hashlib
import json
import math
import runpy
import sys
import tempfile
from pathlib import Path

import rasterio
from pyproj import Transformer, network

ROOT = Path(__file__).resolve().parent
mask = runpy.run_path(str(ROOT / "terrain-road-mask-pilot.py"))
profile = runpy.run_path(str(ROOT / "terrain-profile.py"))
PIN = {
    "63e73019d34efa0476ae83d3": "80fce28756bc67e50642e72f46261a20c7e86e7d41e1cd4455de397a1e7430d4",
    "649286b4d34ef77fcb0061e5": "e4d6b57b1f02c7994bbcc62dce8f7502ede7ddef4ea3f84a5f51bbac1780ff56",
}
ROAD = "ng911:1413247728342"
ENDS = ((-100.427337492153, 37.957549598500016),
        (-100.410821309417, 37.95753312038028))


def pin_selection(s):
    if (s["roadId"] != ROAD or s["vertexIndex"] != 0 or s["interval"] != [0, 1]
            or [p["sourceId"] for p in s["products"]] != list(PIN)
            or len(s["lonLatPoints"]) != 9
            or any(math.dist(a, b) > 1e-10 for a, b in
                   zip((s["lonLatPoints"][0], s["lonLatPoints"][-1]), ENDS))):
        raise ValueError("Frozen pilot selection changed; review before acquisition")


def compare_profiles(a, b, start, end):
    ha, hb = mask["header"](a), mask["header"](b)
    if not mask["same_lattice"](a, b) or ha["transform"] != hb["transform"]:
        raise ValueError("Different lattice/origin; no profile pairing")
    pa, pb = (profile["pixel_profile"](ds, start, end) for ds in (a, b))
    ia, ib = pa["intervals"], pb["intervals"]
    if len(ia) != len(ib):
        raise ValueError("Different profile partitions")
    spans = []
    lengths = {"both": [], "a-only": [], "b-only": [], "neither": []}
    for x, y in zip(ia, ib):
        if any(x[k] != y[k] for k in ("startM", "endM", "touchedCellCount")):
            raise ValueError("Different profile partition or touched cells")
        known = [v["status"] == "raw-pixels" for v in (x, y)]
        support = {(True, True): "both", (True, False): "a-only",
                   (False, True): "b-only", (False, False): "neither"}[tuple(known)]
        lengths[support].append(x["endM"] - x["startM"])
        spans.append({"startGridM": x["startM"], "endGridM": x["endM"],
                      "support": support, "a": x, "b": y})
    totals = {k: math.fsum(v) for k, v in lengths.items()}
    if not math.isclose(math.fsum(totals.values()), pa["lengthM"], abs_tol=1e-8):
        raise ValueError("Profile length not conserved")
    return {"status": "nominal-raw-pixel-profile-only",
            "lengthGridM": pa["lengthM"], "supportGridM": totals,
            "intervalCount": len(spans), "spans": spans, "headers": [ha, hb],
            "mosaicCreated": False, "roadGeometryVerified": False,
            "gridToGroundApplied": False, "verticalDatumVerified": False,
            "coordinateRealizationVerified": False,
            "continuousTerrainVerified": False, "visibilityAssessmentAuthorized": False}


def main(plan_path, out):
    network.set_network_enabled(False)
    raw = plan_path.read_bytes()
    s = mask["select"](json.loads(raw))
    pin_selection(s)
    out.mkdir(exist_ok=False)
    selection = out / "selection.json"
    selection.write_text(json.dumps(s, sort_keys=True, indent=2, allow_nan=False))
    with tempfile.TemporaryDirectory() as t:
        paths, assets = [], []
        for i, p in enumerate(s["products"]):
            dest = Path(t) / f"tile-{i}.tif"
            a = mask["pilot"]["fetch_asset"](p["downloadURL"], dest, mask["CAP"])
            if a["bytes"] != p["sizeInBytes"] or a["sha256"] != PIN[p["sourceId"]]:
                raise ValueError("Pinned raster changed")
            paths.append(dest)
            assets.append({"sourceId": p["sourceId"], "asset": a})
        with rasterio.open(paths[0]) as a, rasterio.open(paths[1]) as b:
            mask["header"](a)
            op = Transformer.from_crs("EPSG:4326", a.crs.to_wkt(),
                                      always_xy=True, allow_ballpark=False)
            start, end = [op.transform(*p, errcheck=True) for p in ENDS]
            result = compare_profiles(a, b, start, end)
            result.update({"nominalGridEndpoints": [start, end], "operation": op.description,
                           "operationAccuracyM": op.accuracy, "geometry": "straight chord between first/last frozen nominal centerline positions, not surveyed lane",
                           "roadId": ROAD, "assets": assets})
    result.update({"planSHA256": hashlib.sha256(raw).hexdigest(),
                   "selectionSHA256": hashlib.sha256(selection.read_bytes()).hexdigest()})
    (out / "profile.json").write_text(json.dumps(result, sort_keys=True, indent=2, allow_nan=False))
    print(json.dumps({k: result[k] for k in ("status", "lengthGridM", "supportGridM", "intervalCount")}, indent=2))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
