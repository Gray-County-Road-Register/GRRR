"""Bounded USGS product comparison. Only the standard grid selects the terrain strata."""

import hashlib
import json
import os
import pathlib
import re
import runpy
import tempfile
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import UTC, datetime

import numpy as np
import pyproj
import rasterio
from pyproj import Transformer, network
from rasterio.windows import Window, from_bounds
from terrain_selection import scores, select_windows
from terrain_sidecar import validate_sidecar
from terrain_stats import summarize

HOST = "https://prd-tnm.s3.amazonaws.com"
UNIT = "StagedProducts/Elevation/OPR/Projects/KS_StatewideFordGray_2018_A18/KS_StatewideFordGray_1_2018/"
VRT = UNIT + "KS_StatewideFordGray_1_2018.vrt"
PIN = "23b8a918171f568024c1fadae62d9553224def1476c5bcdfcbed43a66109db15"
NS = "{http://s3.amazonaws.com/doc/2006-03-01/}"
SMALL, CAP, TOTAL = 4 * 1024**2, 512 * 1024**2, 5 * 1024**3 // 2
POINTS = {"BE003": (372037.994, 4174442.666, 833.747), "HG007": (375897.560, 4179200.483, 822.279)}
REPORT = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/metadata/KS_StatewideFordGray_2018_A18/KS_StatewideFordGray_1_2018/reports/18073_Project%20Report.pdf"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


opener = urllib.request.build_opener(NoRedirect())


def fetch(url, path, cap, expected=None):
    h = hashlib.sha256()
    n = 0
    with opener.open(url, timeout=40) as res:
        declared = res.headers.get("Content-Length")
        size = int(declared) if declared is not None else None
        if (
            res.status != 200
            or res.geturl() != url
            or (size is not None and not 0 < size <= cap)
            or (expected is not None and size != expected)
        ):
            raise ValueError("Unexpected response or byte count")
        with path.open("xb") as f:
            while chunk := res.read(min(1024 * 1024, cap - n + 1)):
                n += len(chunk)
                if n > cap:
                    raise ValueError("Transfer exceeds cap")
                h.update(chunk)
                f.write(chunk)
        if not n or (size is not None and n != size):
            raise ValueError("Incomplete object")
        return {"url": url, "bytes": n, "sha256": h.hexdigest(), "etag": res.headers.get("ETag")}


def object_url(key):
    return HOST + "/" + urllib.parse.quote(key, safe="/")


def xml(body):
    if b"<!DOCTYPE" in body.upper() or b"<!ENTITY" in body.upper():
        raise ValueError("Unsafe XML")
    return ET.fromstring(body)


def listing(prefix, path):
    url = HOST + "/?" + urllib.parse.urlencode({"list-type": "2", "prefix": prefix, "max-keys": 20})
    evidence = fetch(url, path, SMALL)
    root = xml(path.read_bytes())
    if (
        root.findtext(NS + "Name") != "prd-tnm"
        or root.tag != NS + "ListBucketResult"
        or root.findtext(NS + "Prefix") != prefix
        or root.findtext(NS + "IsTruncated") != "false"
    ):
        raise ValueError("Wrong or truncated listing")
    rows = {}
    for item in root.findall(NS + "Contents"):
        k = item.findtext(NS + "Key")
        n = int(item.findtext(NS + "Size"))
        if not k or not k.startswith(prefix) or k in rows or n <= 0:
            raise ValueError("Invalid listing")
        rows[k] = n
    if len(rows) > 20:
        raise ValueError("Listing limit")
    return rows, evidence


def source_key(name):
    # Accept only the exact project's TIFF path, never a remote VRT reference.
    name = name.removeprefix("./")
    for prefix in ("/vsicurl/" + HOST + "/" + UNIT, HOST + "/" + UNIT, UNIT, "/vsis3/prd-tnm/" + UNIT):
        if name.startswith(prefix):
            name = name[len(prefix) :]
            break
    if not re.fullmatch(r"TIFF/USGS_OPR_KS_StatewideFordGray_2018_A18_[A-Za-z0-9_]+\.tif", name):
        raise ValueError("Unexpected VRT source path: " + str(name))
    return UNIT + name


def select(rows, x, y):
    # 128 m square plus 5 m support; do not combine tiles or bridge seams.
    hits = [
        (k, b)
        for k, b in rows.items()
        if b[0] <= x - 69 and b[1] <= y - 69 and b[2] >= x + 69 and b[3] >= y + 69
    ]
    if len(hits) != 1:
        raise ValueError("Missing, seam-adjacent or ambiguous VRT support")
    return hits[0]


def parse_vrt(body):
    root = xml(body)
    if root.tag != "VRTDataset" or (root.get("rasterXSize"), root.get("rasterYSize")) != (
        "210000",
        "130000",
    ):
        raise ValueError("Unexpected mosaic dimensions")
    gt = tuple(float(v) for v in root.findtext("GeoTransform").split(","))
    if gt != (350000, 0.5, 0, 4210000, 0, -0.5):
        raise ValueError("Unexpected mosaic transform")
    if rasterio.crs.CRS.from_wkt(root.findtext("SRS")).to_epsg() != 3744:
        raise ValueError("Wrong mosaic CRS")
    rows = {}
    for parent in root.iter():
        src = parent.find("SourceFilename")
        if src is None:
            continue
        k = source_key(src.text)
        source = parent.find("SrcRect")
        if (
            tuple(float(source.get(a)) for a in ("xOff", "yOff", "xSize", "ySize"))
            != (0, 0, 10000, 10000)
            or parent.findtext("SourceBand") != "1"
        ):
            raise ValueError("Unexpected coverage or scaling")
        rect = parent.find("DstRect")
        x, y, w, h = [float(rect.get(a)) for a in ("xOff", "yOff", "xSize", "ySize")]
        if k in rows or w != 10000 or h != 10000 or min(x, y) < 0 or x + w > 210000 or y + h > 130000:
            raise ValueError("Unexpected source extent")
        rows[k] = (350000 + x * 0.5, 4210000 - (y + h) * 0.5, 350000 + (x + w) * 0.5, 4210000 - y * 0.5)
    if len(rows) != 247:
        raise ValueError("Unexpected source inventory count")
    return rows


def path_checks():
    assert select({"a": (0, 0, 500, 500)}, 250, 250)[0] == "a"
    for invalid in ({}, {"a": (0, 0, 500, 500), "b": (0, 0, 500, 500)}, {"a": (200, 0, 500, 500)}):
        try:
            select(invalid, 250, 250)
        except ValueError:
            pass
        else:
            raise AssertionError("Unsafe selection")
    assert source_key("TIFF/USGS_OPR_KS_StatewideFordGray_2018_A18_14S_LG_7075.tif").startswith(UNIT)
    for name in ("../evil.tif", "https://example.org/x.tif", "TIFF/a.tif"):
        try:
            source_key(name)
        except ValueError:
            pass
        else:
            raise AssertionError("Unsafe source path")
    example = "TIFF/USGS_OPR_KS_StatewideFordGray_2018_A18_14S_LG_9045.tif"
    assert source_key("/vsicurl/" + HOST + "/" + UNIT + example) == UNIT + example
    for bad in (
        "/vsicurl/https://example.org/" + UNIT + example,
        "/vsicurl/" + HOST + "/different/" + example,
        "/vsicurl/" + HOST + "/" + UNIT + "../" + example,
        "/vsicurl/" + HOST + "/" + UNIT + example + "?x=1",
    ):
        try:
            source_key(bad)
        except ValueError:
            continue
        raise AssertionError("Unapproved virtual path")
    print("13 fixed-neighborhood selection and path checks passed")


ROOT = pathlib.Path(__file__).resolve().parent
compare = runpy.run_path(str(ROOT / "terrain-window-compare.py"))
PINS = {
    "7070": [
        "618808cbe117bb7615730a97558348b963646bf865dad57590acafebde1e887c",
        "3d57eec48164b71c8637171129d016d8bd7f7459617eb5dfd91f9ee58e9e2f55",
    ],
    "7575": [
        "38d2020ee068639a97ea39bd8b53a5d25e7291275912c733d901b6316c3e47b0",
        "c49e74263fc1cf0227f22a70ae528381bae0e49fa652a6655b66b78af572eed0",
    ],
    "7075": [
        "76ebc65297cbfaca2b4bdb8965a9cb7c3a43fb64655e1df20bb99c81ec4ee750",
        "8a96e0219f3106c733243825bbfd3e1a764fff9e7b203d299ab38e55f72d73cb",
    ],
    "7570": [
        "41b56a64def26f83e92ab7b9070c3bc7af571b6f822527595ed52019fb7de27e",
        "dcc057cd61a0869d2070be93d91d20a200c40c02108e74c90232de70f84b17ab",
    ],
}
FIXED = {"baseline": (372500.0, 4177500.0), **{k: v[:2] for k, v in POINTS.items()}}


def restrict_tiles(rows, standard_bounds):
    """Only four native footprints can contain complete cores within x37y418."""
    a, b, c, d = standard_bounds
    matched = {
        k: (w, s, e, n)
        for k, (w, s, e, n) in rows.items()
        if min(c, e) - max(a, w) >= 128 and min(d, n) - max(b, s) >= 128
    }
    if len(matched) != 4 or {k[-8:-4] for k in matched} != set(PINS):
        raise ValueError("Unexpected native coverage of standard tile")
    return matched


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2, sort_keys=True, allow_nan=False) + "\n", encoding="utf8")
    return compare["digest"](path)


def verify_pin(key, rec):
    pair = PINS[key[-8:-4]]
    if pair != [rec["raster"]["sha256"], rec["metadata"]["sha256"]]:
        raise ValueError("Previously recorded raster or metadata changed")
    rec["previouslyPinned"] = True


def stage_native(bounds, work, out, m):
    # Reserve the worst-case allowance for every listing, XML, VRT and grid.
    total = m["standard"]["bytes"] + (1 + 3 * len(bounds)) * SMALL + 3522682
    native = {}
    for i, k in enumerate(sorted(bounds)):
        entries, ev = listing(k, out / f"tile-{i}-listing.xml")
        size = entries[k]
        total += size
        if size > CAP or total > TOTAL:
            raise ValueError("Raster byte cap")
        rec = m["tiles"][k] = {"listing": ev}
        stem = pathlib.PurePosixPath(k).stem
        prefix = UNIT + "metadata/" + stem
        meta, rec["metadataListing"] = listing(prefix, out / f"tile-{i}-metadata-listing.xml")
        if [key for key in meta if key.lower().endswith(".xml")] != [prefix + ".xml"]:
            raise ValueError("Missing or ambiguous tile metadata")
        sidecar = out / f"tile-{i}.xml"
        rec["metadata"] = fetch(object_url(prefix + ".xml"), sidecar, SMALL, meta[prefix + ".xml"])
        rec["edition"] = validate_sidecar(sidecar.read_bytes(), object_url(k))
        path = work / f"tile-{i}.tif"
        rec["raster"] = fetch(object_url(k), path, CAP, size)
        verify_pin(k, rec)
        with rasterio.open(path) as ds:
            compare["inspect_tile"](ds, 3744, 10000, 0.5)
            if tuple(ds.bounds) != bounds[k]:
                raise ValueError("Tile differs from VRT")
            rec["header"] = header(ds)
        native[k] = path
    return native


def header(ds):
    return {
        "crs": ds.crs.to_wkt(),
        "transform": list(ds.transform),
        "bounds": list(ds.bounds),
        "nodata": ds.nodata,
        "units": list(ds.units),
        "maskFlags": [v.name for v in ds.mask_flag_enums[0]],
    }


def make_operation(work, m):
    grids = runpy.run_path(str(ROOT / "stage-nadcon.py"))
    name = grids["NAMES"][0]
    grid = work / name
    m["gridSource"] = fetch(grids["BASE"] + name, grid, 3522682)
    grids["validate_bytes"](
        {"name": name, "bytes": 3522682, "sha256": grids["PINNED"][name]}, grid.read_bytes()
    )
    pipeline = (
        "+proj=pipeline +step +inv +proj=utm +zone=14 +ellps=GRS80 +step +proj=gridshift +no_z_transform +grids="
        + str(grid)
        + " +step +proj=utm +zone=14 +ellps=GRS80"
    )
    op = Transformer.from_pipeline(pipeline)
    m["operation"] = pipeline.replace(str(grid), name)
    m["gridSHA256"] = compare["digest"](grid)
    return op


def read_patch(sd, row, col):
    if row < 1 or col < 1 or row + 128 >= sd.height or col + 128 >= sd.width:
        raise ValueError("Missing gradient halo")
    patch = compare["raw"](sd.read(1, window=Window(col - 1, row - 1, 130, 130), masked=True))
    if patch.shape != (130, 130):
        raise ValueError("Incomplete standard window")
    return patch


def freeze(sd, bounds, op, out, m):
    # This function cannot see native elevation values or paired residuals.
    chosen = {}
    for label, (x, y) in FIXED.items():
        r, c = sd.index(x, y)
        row, col = int(r) - 64, int(c) - 64
        k, _ = select(bounds, x, y)
        box = list(sd.window_bounds(Window(col, row, 128, 128)))
        metrics = scores(read_patch(sd, row, col), row, col)
        if metrics is None:
            raise ValueError("Incomplete fixed standard gradient")
        chosen[label] = dict(
            row=row,
            col=col,
            key=k,
            bounds=box,
            requestedCenter=[x, y],
            actualCenter=[(box[0] + box[2]) / 2, (box[1] + box[3]) / 2],
            **metrics,
        )
    selection = select_windows(sd, bounds, [v["bounds"] for v in chosen.values()], op)
    selection["fixed"] = dict(chosen)
    roles = {}
    for name, rec in selection["selected"].items():
        if rec is None:
            roles[name] = None
            continue
        same = next(
            (n for n, w in chosen.items() if (w["row"], w["col"]) == (rec["row"], rec["col"])), None
        )
        if same is None:
            chosen[name] = rec
        roles[name] = same or name
    selection["roles"] = roles
    m["selectionSHA256"] = write_json(out / "selection.json", selection)
    m["selectionCounts"] = selection["counts"]
    m["selection"] = chosen
    m["roles"] = roles
    print("Frozen before sampling native rasters:", m["selectionSHA256"], flush=True)
    return chosen


def sample(sd, nd, op, rec):
    r, c = rec["row"], rec["col"]
    halo = read_patch(sd, r, c)
    a = halo[1:-1, 1:-1]
    st = sd.window_transform(Window(c, r, 128, 128))
    yy, xx = np.indices(a.shape, dtype="float64")
    x, y = st * (xx + 0.5, yy + 0.5)
    e, n = op.transform(x, y, errcheck=True)
    if not np.isfinite(e).all() or not np.isfinite(n).all():
        raise ValueError("Nonfinite transformed coordinate")
    w = from_bounds(
        min(x.min(), e.min()) - 2,
        min(y.min(), n.min()) - 2,
        max(x.max(), e.max()) + 2,
        max(y.max(), n.max()) + 2,
        nd.transform,
    )
    c0, r0 = int(np.floor(w.col_off)), int(np.floor(w.row_off))
    c1, r1 = int(np.ceil(w.col_off + w.width)), int(np.ceil(w.row_off + w.height))
    if min(c0, r0) < 0 or c1 > nd.width or r1 > nd.height or max(c1 - c0, r1 - r0) > 300:
        raise ValueError("Native support window exceeds limit")
    nw = Window(c0, r0, c1 - c0, r1 - r0)
    native_mask = nd.read_masks(1, window=nw)
    standard_mask = sd.read_masks(1, window=Window(c - 1, r - 1, 130, 130))
    b = compare["raw"](nd.read(1, window=nw, masked=True))
    nt = nd.window_transform(nw)

    def interp(u, v):
        col, row = (~nt) * (u, v)
        return compare["interpolate"](b, row - 0.5, col - 0.5)[0]

    h0, h1 = interp(x, y), interp(e, n)
    common = np.isfinite(a) & np.isfinite(h0) & np.isfinite(h1)
    if not common.any():
        raise ValueError("No common valid support")
    return (
        {
            "standard": a,
            "native": b,
            "halo": halo,
            "h0": h0,
            "h1": h1,
            "x": x,
            "y": y,
            "e": e,
            "n": n,
            "common": common,
            "nativeMask": native_mask,
            "standardHaloMask": standard_mask,
        },
        {"standardTransform": list(st), "nativeTransform": list(nt), "nativeKey": rec["key"]},
    )


def run(out, work, m):
    path = out / "source.vrt"
    m["vrt"] = fetch(object_url(VRT), path, SMALL, 158818)
    if m["vrt"]["sha256"] != PIN:
        raise ValueError("VRT revision changed")
    rows = parse_vrt(path.read_bytes())
    standard = work / "standard.tif"
    m["standard"] = fetch(compare["STANDARD_URL"], standard, CAP, 256981704)
    if m["standard"]["sha256"] != compare["STANDARD_HASH"]:
        raise ValueError("Standard revision changed")
    op = make_operation(work, m)
    products = {}
    with rasterio.open(standard) as sd:
        compare["inspect_tile"](sd, 26914, 10012, 1)
        m["standardHeader"] = header(sd)
        bounds = restrict_tiles(rows, sd.bounds)
        native = stage_native(bounds, work, out, m)
        chosen = freeze(sd, bounds, op, out, m)
        for label, rec in chosen.items():
            with rasterio.open(native[rec["key"]]) as nd:
                arrays, meta = sample(sd, nd, op, rec)
            path = out / (label + ".npz")
            np.savez_compressed(path, **arrays)
            m["windows"][label] = dict(**meta, evidenceSHA256=compare["digest"](path))
            products[label] = arrays
    result = summarize(products)
    for label, stats in result["windows"].items():
        m["windows"][label].update(stats)
    m["summarySHA256"] = write_json(out / "summary.json", result)
    if m["selectionSHA256"] != compare["digest"](out / "selection.json"):
        raise ValueError("Selection changed during comparison")
    m["status"] = "terrain-product-sensitivity-only"


def main():
    path_checks()
    network.set_network_enabled(False)
    out = pathlib.Path(os.environ["RUNNER_TEMP"]) / "gray-fixed-neighborhoods"
    out.mkdir()
    m = {
        "status": "started",
        "retrievedAtUTC": datetime.now(UTC).isoformat(),
        "headSHA": os.environ.get("PR_HEAD_SHA"),
        "engineeringApproved": False,
        "verticalDatumVerified": False,
        "groundControlVerified": False,
        "standardDatumResolved": False,
        "countywideCoverageVerified": False,
        "checkpointResiduals": None,
        "verticalAdjustmentApplied": False,
        "standardSidecarArtifact": {
            "id": 16917389521,
            "zipSHA256": "07ec81f44123e2b91af9ccf95d439aea9fc5b600a301a6ddae425e28564e4ce5",
        },
        "sourceReport": REPORT,
        "reportPinnedSHA256": "d05680849263da28a0855f4c98cb0982d58e01d4d3559cdbaad52c8c76d286cb",
        "reportCoordinateNote": "Historic project coordinates for neighborhood selection only. Table 5 EPSG:3744 and ITRF96 wording differ.",
        "interpretation": "Raw product differences only. H0 uses identical XY, H1 applies NAD83(1986) to HARN. Neither establishes ground accuracy or road visibility.",
        "points": POINTS,
        "windows": {},
        "tiles": {},
        "versions": {
            "rasterio": rasterio.__version__,
            "gdal": rasterio.__gdal_version__,
            "numpy": np.__version__,
            "pyproj": pyproj.__version__,
            "proj": pyproj.proj_version_str,
        },
    }
    try:
        with tempfile.TemporaryDirectory(dir=os.environ["RUNNER_TEMP"]) as tmp:
            run(out, pathlib.Path(tmp), m)
    except Exception as exc:
        m.update(status="failed", error=str(exc))
        raise
    finally:
        write_json(out / "manifest.json", m)
        print(m["status"], m.get("selectionCounts", {}))


if __name__ == "__main__":
    main()
