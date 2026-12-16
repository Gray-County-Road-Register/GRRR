"""Bounded standard DEM overlap/mask pilot; NOT verified terrain or road visibility."""
import hashlib
import json
import math
import os
import runpy
import sys
import tempfile
import urllib.parse
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer, network
from rasterio.windows import Window

ROOT = Path(__file__).resolve().parent
pilot = runpy.run_path(str(ROOT / "terrain-pilot.py"))
CAP = 256 * 1024**2
MAX_PIXELS = 110_000_000
N = 9


def select(plan):
    if plan.get("countyFips") != "20069" or plan.get("status") != "catalog-rectangle-candidates-only":
        raise ValueError("Wrong plan")
    products = {p["sourceId"]: p for p in plan["candidateProducts"]}
    if len(products) != len(plan["candidateProducts"]):
        raise ValueError("Duplicate source ID")
    options = []
    for road in plan["segments"]:
        for piece in road["pieces"]:
            a, b = piece["startLonLat"], piece["endLonLat"]
            for interval in piece["intervals"]:
                ids = interval["sourceIds"]
                if len(ids) != 2 or len(set(ids)) != 2:
                    continue
                pair = [products[k] for k in sorted(ids)]
                if any(type(p["sizeInBytes"]) is not int or not 0 < p["sizeInBytes"] <= CAP
                       or not urllib.parse.urlsplit(p["downloadURL"]).path.lower().endswith(".tif")
                       for p in pair):
                    continue
                lo, hi = interval["start"], interval["end"]
                if not 0 <= lo < hi <= 1:
                    raise ValueError("Invalid interval")
                # Ranking proxy is angular extent only, never a surveyed length.
                score = math.dist(a, b) * (hi - lo)
                options.append((-score, road["roadId"], piece["vertexIndex"], lo, hi, a, b, pair))
    if not options:
        raise ValueError("No bounded two-product candidate")
    score, road, vertex, lo, hi, a, b, pair = min(options, key=lambda x: tuple(x[:5]) + tuple(p["sourceId"] for p in x[-1]))
    points = [[a[i] + (lo + (hi-lo)*(j+.5)/N)*(b[i]-a[i]) for i in range(2)] for j in range(N)]
    return {"roadId": road, "vertexIndex": vertex, "interval": [lo, hi],
            "angularExtentProxy": -score, "lonLatPoints": points, "products": pair}


def header(ds):
    if (ds.driver != "GTiff" or ds.count != 1 or ds.crs is None or ds.crs.to_epsg() != 26914
            or not 0 < ds.width * ds.height <= MAX_PIXELS
            or ds.transform.a != 1 or ds.transform.e != -1 or ds.transform.b or ds.transform.d):
        raise ValueError("Unexpected standard grid; do not coerce")
    return {"crs": ds.crs.to_wkt(), "transform": list(ds.transform), "bounds": list(ds.bounds),
            "shape": [ds.height, ds.width], "units": list(ds.units),
            "nodata": str(ds.nodata), "maskFlags": [v.name for v in ds.mask_flag_enums[0]]}


def same_lattice(a, b):
    if a.crs != b.crs:
        return False
    col, row = ~b.transform * (a.transform.c, a.transform.f)
    return all(math.isclose(v, round(v), abs_tol=1e-7, rel_tol=0) for v in (col, row))


def cell(ds, x, y):
    r, c = ds.index(x, y)
    if not 0 <= r < ds.height or not 0 <= c < ds.width:
        return {"status": "outside", "value": None}
    z = ds.read(1, window=Window(c, r, 1, 1), masked=True)
    v = float(z.data[0, 0])
    if bool(np.ma.getmaskarray(z)[0, 0]) or not math.isfinite(v):
        return {"status": "masked-or-nonfinite", "value": None}
    return {"status": "valid", "value": v}


def compare(a, b, xy):
    ha, hb = header(a), header(b)
    if not same_lattice(a, b):
        return {"status": "different-lattice-no-comparison", "headers": [ha, hb], "cells": []}
    cells = set()
    for x, y in xy:
        if not math.isfinite(x) or not math.isfinite(y):
            raise ValueError("Nonfinite point")
        r, c = a.index(x, y)
        cells.update((r+dr, c+dc) for dr in (-1, 0, 1) for dc in (-1, 0, 1))
    rows = []
    differences = []
    for r, c in sorted(cells):
        x, y = a.xy(r, c)
        u, v = cell(a, x, y), cell(b, x, y)
        d = u["value"] - v["value"] if u["status"] == v["status"] == "valid" else None
        if d is not None:
            if not math.isfinite(d):
                raise ValueError("Nonfinite difference")
            differences.append(d)
        rows.append({"xy": [x, y], "a": u, "b": v, "rawDifference": d})
    return {"status": "raw-overlap-diagnostic-only", "headers": [ha, hb], "cells": rows,
            "summary": {"cells": len(rows), "bothValid": len(differences),
                        "oneValid": sum((r["a"]["status"] == "valid") != (r["b"]["status"] == "valid") for r in rows),
                        "neitherValid": sum(r["a"]["status"] != "valid" and r["b"]["status"] != "valid" for r in rows),
                        "maxAbsRawDifference": max(map(abs, differences), default=None),
                        "rawRMSE": math.sqrt(math.fsum(d*d for d in differences)/len(differences)) if differences else None}}


def main(plan_path, out):
    network.set_network_enabled(False)
    raw = plan_path.read_bytes()
    selected = select(json.loads(raw))
    out.mkdir(exist_ok=False)
    # Freeze selection before downloading or observing any raster value.
    selection = out / "selection.json"
    selection.write_text(json.dumps(selected, sort_keys=True, indent=2, allow_nan=False))
    records = []
    with tempfile.TemporaryDirectory() as temp:
        paths = []
        for i, p in enumerate(selected["products"]):
            path = Path(temp) / f"tile-{i}.tif"
            rec = pilot["fetch_asset"](p["downloadURL"], path, CAP)
            matches = rec["bytes"] == p["sizeInBytes"]
            # Retain acquisition identity even when a catalog size mismatch
            # prevents opening either raster. Never relax the byte cap or gate.
            evidence = {"sourceId": p["sourceId"], "catalogBytes": p["sizeInBytes"],
                        "asset": rec, "catalogSizeMatches": matches}
            (out / f"acquisition-{i}.json").write_text(
                json.dumps(evidence, sort_keys=True, indent=2, allow_nan=False))
            if not matches:
                raise ValueError(f"Raster size differs from selected catalog: {p['sourceId']}; "
                                 f"expected {p['sizeInBytes']}, received {rec['bytes']}")
            paths.append(path)
            records.append({"sourceId": p["sourceId"], "asset": rec})
        with rasterio.open(paths[0]) as a, rasterio.open(paths[1]) as b:
            header(a)
            header(b)
            # Nominal header-based transform only; no road datum/accuracy assertion.
            op = Transformer.from_crs("EPSG:4326", a.crs.to_wkt(), always_xy=True, allow_ballpark=False)
            xy = [op.transform(*p, errcheck=True) for p in selected["lonLatPoints"]]
            result = compare(a, b, xy)
            result["operation"] = op.description
    result.update({"sourcePlanSHA256": hashlib.sha256(raw).hexdigest(),
                   "selectionSHA256": hashlib.sha256(selection.read_bytes()).hexdigest(),
                   "assets": records, "coordinateRealizationVerified": False, "verticalDatumVerified": False,
                   "roadGeometryVerified": False, "countywideCoverageVerified": False,
                   "visibilityAssessmentAuthorized": False})
    (out / "result.json").write_text(json.dumps(result, sort_keys=True, indent=2, allow_nan=False))
    print(json.dumps({"status": result["status"], "summary": result.get("summary"), "assets": records}, indent=2))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
