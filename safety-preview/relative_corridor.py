"""D Rd lateral sensitivity pilot. Each offset samples one pinned source in isolation.

Offsets are fixed alternatives in the raster grid. They are neither lane positions
nor an estimate of the horizontal positional error distribution.
"""
import hashlib
import json
import math
from pathlib import Path
import runpy
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
SOURCE = "63e73019d34efa0476ae83d3"
URL = ("https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/"
       "KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x37y421_KS_StatewideFordGray_2018_A18.tif")
SIZE = 234_994_123
ROAD = "ng911:1413247728342"
OFFSETS = (-4, -2, 0, 2, 4)
# PR #71, artifact 16957896697, road-profile/profile.json. Preserve the exact
# projected coordinates and compare all zero-offset source-A cell intervals.
ENDS = ((374608.18980113417, 4202065.856357508), (376059.1837127745, 4202041.918536452))
REFERENCE_SHA256 = "781c4f6aaa050e60a088e639459359f9121ceb506eab3fd31705f9d9b0bfa12d"
ZERO_SHA256 = "c674ffc71a8a649d67318a0ff08ed67f183aec893fae562c69da9558dd26dc79"


def endpoints(offset):
    """Positive is left looking from the first frozen sample towards the last."""
    if type(offset) is not int or offset not in OFFSETS:
        raise ValueError("Offset outside fixed pilot")
    (x, y), (u, v) = ENDS
    factor = offset / math.dist(*ENDS)
    return tuple((a - (v-y)*factor, b + (u-x)*factor) for a, b in ENDS)


def interval_digest(rows):
    raw = json.dumps(rows, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def single_profile(raw, offset):
    """Use #71's A span format, suppressing unavailable values without a second source."""
    xy = endpoints(offset)
    rows = raw["intervals"]
    digest = interval_digest(rows)
    if offset == 0 and digest != ZERO_SHA256:
        raise ValueError("Source-A centerline differs from the #71 profile")
    if raw["lengthM"] != math.dist(*xy) or raw["horizontalCRS"] != "EPSG:26914":
        raise ValueError("Invalid profile reference or length")
    spans, support = [], {"a-only": [], "neither": []}
    prev = 0.0
    for row in rows:
        a, b = row["startM"], row["endM"]
        lo, hi = row["rawCellMinZ"], row["rawCellMaxZ"]
        if a != prev or not a < b <= raw["lengthM"]:
            raise ValueError("Gap or overlap in cell partition")
        if row["status"] == "raw-pixels" and lo is not None and hi is not None and lo <= hi:
            state = "a-only"
        elif row["status"] == "unknown" and lo is None and hi is None:
            state = "neither"
        else:
            raise ValueError("Invalid pixel bounds or support")
        support[state].append(b-a)
        spans.append({"startGridM": a, "endGridM": b, "a": row, "support": state})
        prev = b
    if prev != raw["lengthM"]:
        raise ValueError("Incomplete cell partition")
    return {
        "roadId": ROAD, "status": "nominal-raw-pixel-profile-only", "lateralOffsetGridM": offset,
        "nominalGridEndpoints": xy, "lengthGridM": raw["lengthM"], "spans": spans,
        "supportGridM": {k: math.fsum(v) for k, v in support.items()}, "intervalCount": len(rows),
        "geometry": "Grid chord offset left (+) or right (-) from the frozen D Rd chord",
        "referenceProfileSHA256": REFERENCE_SHA256, "sourceAIntervalsSHA256": digest,
        "sourceBExamined": False, "mosaicCreated": False, "coordinateRealizationVerified": False,
        "verticalDatumVerified": False, "roadGeometryVerified": False, "gridToGroundApplied": False,
        "continuousTerrainVerified": False, "visibilityAssessmentAuthorized": False,
    }


# Contractor 18073 project report, DEM assessment Table 13, PDF pages 25–30.
# Id, x, y, given Z, report DEM Z, printed DEM minus given Z, checkpoint type.
POINTS = (("BE033", 379481.4020, 4205210.2430, 834.3740, 834.5646, 0.1906, "NVA"),
          ("HG003", 379479.9400, 4205239.5850, 834.1420, 834.3774, 0.2354, "VVA"))


def sample_pixel(col, row, read_cell):
    """Input uses pixel corners. Bilinear coordinates use cell centers."""
    if not math.isfinite(col) or not math.isfinite(row):
        raise ValueError("Nonfinite pixel coordinates")
    c0, r0 = math.floor(col-.5), math.floor(row-.5)
    tx, ty = col-.5-c0, row-.5-r0
    neighbors = []
    for r, wy in ((r0, 1-ty), (r0+1, ty)):
        for c, wx in ((c0, 1-tx), (c0+1, tx)):
            rec = read_cell(r, c)
            if rec["status"] == "valid":
                if not math.isfinite(rec["value"]):
                    raise ValueError("Nonfinite valid pixel")
            elif rec["value"] is not None:
                raise ValueError("Unexpected value for unsupported pixel")
            neighbors.append({"row": r, "column": c, "weight": wx*wy, **rec})
    cell = next(n for n in neighbors if n["row"] == math.floor(row)
                and n["column"] == math.floor(col))
    # Require all four, even when a neighbor has zero nominal weight.
    z = None
    if all(n["status"] == "valid" for n in neighbors):
        z = math.fsum(n["weight"]*n["value"] for n in neighbors)
    return {"pixelCornerColumnRow": [col, row], "containingCell": {
                k: cell[k] for k in ("row", "column", "status", "value")},
            "singleCellZ": cell["value"], "bilinearZ": z, "neighbors": neighbors}


def local_pair(to_pixel, read_cell):
    points = []
    for name, x, y, given, dem, residual, group in POINTS:
        sample = sample_pixel(*to_pixel(x, y), read_cell)
        points.append({"id": name, "xy": [x, y], "group": group,
                       "givenZM": given, "publishedDEMZM": dem,
                       "publishedResidualM": residual, **sample})
    a, b = points
    given_delta = b["givenZM"]-a["givenZM"]
    comparison = {}
    for key in ("publishedDEMZM", "singleCellZ", "bilinearZ"):
        change = None if a[key] is None or b[key] is None else b[key]-a[key]
        comparison[key] = {"deltaM": change, "errorM": None if change is None else change-given_delta}
    return {
        "status": "numeric-xy-pair-diagnostic", "points": points,
        "reportSHA256": runpy.run_path(str(ROOT / "check-project-points.py"))["DIGEST"],
        "source": "18073 Project Report, Table 13, DEM checkpoints BE033 and HG003",
        "warning": ("The project reference EPSG:3744 differs from the standard DEM header "
                    "EPSG:26914. This sensitivity check uses the same numeric XY without a "
                    "coordinate transformation or datum override. The checkpoint pair is off "
                    "the road chord. No claim of site accuracy or survey equivalence."),
        "verticalUnits": "Raw raster values assumed in metres per product family. Band unit unspecified.",
        "localAccuracyVerified": False, "horizontalAlignmentVerified": False,
        "difference": "HG003 minus BE033. Error is DEM delta minus given delta.",
        "nominalSeparationGridM": math.dist(a["xy"], b["xy"]),
        "givenDeltaM": given_delta, "comparison": comparison,
    }


def build(directory: Path):
    """Acquire the FordGray DEM once and write offset_-4.json through offset_4.json."""
    import rasterio
    from pyproj import Transformer, network

    network.set_network_enabled(False)
    previous = runpy.run_path(str(ROOT / "terrain-road-profile-pilot.py"))
    mask = previous["mask"]
    if previous["ROAD"] != ROAD or next(iter(previous["PIN"])) != SOURCE:
        raise ValueError("Unexpected pilot identity")
    directory.mkdir(parents=True, exist_ok=True)
    files = {offset: directory / f"offset_{offset}.json" for offset in OFFSETS}
    pair_file = directory / "local_pair.json"
    if pair_file.exists() or any(p.exists() for p in files.values()):
        raise FileExistsError("Use a new corridor output directory")
    results = {}
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "fordgray.tif"
        asset = mask["pilot"]["fetch_asset"](URL, path, SIZE)
        if asset["bytes"] != SIZE or asset["sha256"] != previous["PIN"][SOURCE]:
            raise ValueError("Pinned FordGray DEM changed")
        with rasterio.open(path) as ds:
            header = mask["header"](ds)
            op = Transformer.from_crs("EPSG:4326", ds.crs.to_wkt(),
                                      always_xy=True, allow_ballpark=False)
            for point, frozen in zip(previous["ENDS"], ENDS, strict=True):
                if not math.dist(op.transform(*point, errcheck=True), frozen) <= 1e-6:
                    raise ValueError("Nominal transformation differs from #71")
            pair = local_pair(lambda x, y: (~ds.transform) * (x, y),
                              lambda r, c: mask["cell"](ds, *ds.xy(r, c)))
            pair.update({"sourceId": SOURCE, "asset": asset, "header": header})
            for offset in OFFSETS:
                raw = previous["profile"]["pixel_profile"](ds, *endpoints(offset))
                result = single_profile(raw, offset)
                result.update({"headers": [header], "assets": [{"sourceId": SOURCE, "asset": asset}],
                               "operation": op.description, "operationAccuracyM": op.accuracy})
                results[offset] = result
    with pair_file.open("x", encoding="utf-8") as f:
        json.dump(pair, f, allow_nan=False, sort_keys=True, indent=2)
    print(json.dumps({"checkpointPair": pair["comparison"]}))
    for offset, result in results.items():
        with files[offset].open("x", encoding="utf-8") as f:
            json.dump(result, f, allow_nan=False, sort_keys=True, separators=(",", ":"))
        print(json.dumps({k: result[k] for k in ("lateralOffsetGridM", "supportGridM",
                                               "intervalCount", "sourceAIntervalsSHA256")}))


if __name__ == "__main__":
    build(Path(sys.argv[1]))
