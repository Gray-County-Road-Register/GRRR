"""Bounded same-tile sampling of FordGray DEM differences at Table 13 coordinates.

Coordinates are tested as printed. No reprojection, absolute-height adjustment,
cross-tile substitution, or local accuracy claim. Only the selected asset can be
opened, and no whole-raster request is permitted.
"""
from hashlib import sha256
from http.client import HTTPSConnection, HTTPException
from itertools import combinations
import json
import math
from pathlib import Path
import re
import runpy
import statistics
import sys

from relative_checkpoints import CHECK, REPORT, checkpoints, METRES_PER_FOOT
from relative_corridor import sample_pixel

# Frozen #71 catalog from the same run as the D Rd pilot. All 35 FordGray
# standard-grid tiles are in the rectangle indicated below. Only ten contain
# an eligible nominal pair. Keep the exact product identifiers, keys and sizes.
CATALOG_SHA256 = "9250e4cefeac55a1acfa6d6c324b20b45615d05b64475a2c5f3079d819773ebf"
FOOTPRINT = {f"x{x}y{y}" for x in range(35, 40) for y in range(415, 422)}
TILES = {
    "x35y415": ("63e73087d34efa0476ae83ff", 123_679_174),
    "x35y420": ("63e73064d34efa0476ae83f5", 252_964_716),
    "x36y416": ("63e73054d34efa0476ae83ed", 250_029_981),
    "x36y418": ("63e7304bd34efa0476ae83e9", 258_249_714),
    "x36y420": ("63e7303fd34efa0476ae83e5", 244_409_768),
    "x37y421": ("63e73019d34efa0476ae83d3", 234_994_123),
    "x38y419": ("63e72ffbd34efa0476ae83c7", 253_872_071),
    "x38y420": ("63e72ff8d34efa0476ae83c5", 239_713_288),
    "x39y418": ("63e72fe8d34efa0476ae83b9", 255_908_911),
    "x39y419": ("63e72fe3d34efa0476ae83b7", 248_850_257),
}
HOST = "prd-tnm.s3.amazonaws.com"
PROJECT = "KS_StatewideFordGray_2018_A18"
CAP, PAGE = 96 * 1024**2, 512 * 1024


def nominal(point):
    return f"x{math.floor(point[1]/10000)}y{math.ceil(point[2]/10000)}"


def select(points):
    selected, excluded, short, long = {}, [], [], 0
    for a, b in combinations(sorted(points), 2):
        d = math.dist(points[a][1:3], points[b][1:3])
        if not math.isfinite(d):
            raise ValueError("Nonfinite checkpoint separation")
        if d < 1:
            short.append([a, b])
        elif d > 250:
            long += 1
        else:
            u, v = nominal(points[a]), nominal(points[b])
            if u != v or u not in FOOTPRINT:
                excluded.append(dict(ids=[a, b], tiles=[u, v], separationM=d,
                                     reason="different-tiles" if u != v else "outside-catalog"))
            else:
                if u not in TILES:
                    raise ValueError("Unpinned in-catalog pair")
                selected.setdefault(u, []).append((a, b))
    return selected, dict(excludedBelowOneMetre=short, excludedBeyond250m=long,
                          excludedWithinDistance=excluded)


class Budget:
    def __init__(self):
        self.reserved = 0

    def reserve(self, size):
        # Even rejected transfers use their full reservation. No retry budget.
        if not 0 < size <= PAGE or self.reserved + size > CAP:
            raise ValueError("Cumulative range budget exhausted")
        self.reserved += size


class Tile:
    """One S3 object per reader. All clones share a budget, page cache and ETag."""
    def __init__(self, key, budget):
        source, self.size = TILES[key]
        self.path = (f"/StagedProducts/Elevation/1m/Projects/{PROJECT}/TIFF/"
                     f"USGS_1M_14_{key}_{PROJECT}.tif")
        self.budget, self.cache, self.error = budget, {}, None
        self.meta = dict(tile=key, sourceId=source, sizeInBytes=self.size,
                         url=f"https://{HOST}{self.path}", etag=None, ranges=[])

    def open(self, path, mode):
        if path != self.path or mode != "rb":
            raise ValueError("Unsupported virtual path")
        return Reader(self)

    def page(self, start):
        if start in self.cache:
            return self.cache[start]
        if self.error or not 0 <= start < self.size or start % PAGE:
            raise ValueError("Invalid range")
        size = min(self.size-start, PAGE)
        self.budget.reserve(size)
        end = start+size-1
        tag = self.meta["etag"]
        headers = {"Range": f"bytes={start}-{end}", "Accept-Encoding": "identity"}
        if tag:
            headers["If-Match"] = tag
        entry = dict(start=start, endInclusive=end, sha256=None)
        self.meta["ranges"].append(entry)
        # HTTPSConnection does not follow redirects. Reject anything except the
        # requested bytes, including servers which silently ignore the range.
        conn = HTTPSConnection(HOST, timeout=15)
        try:
            conn.request("GET", self.path, headers=headers)
            with conn.getresponse() as res:
                etag = res.getheader("ETag", "")
                if (res.status != 206 or res.getheader("Content-Length") != str(size)
                        or res.getheader("Content-Range") != f"bytes {start}-{end}/{self.size}"
                        or res.getheader("Content-Encoding", "identity") != "identity"
                        or res.getheader("Transfer-Encoding") is not None
                        or not re.fullmatch(r'"[0-9a-fA-F]{32}(?:-[1-9][0-9]*)?"', etag)
                        or (tag and tag != etag)):
                    raise ValueError(f"Range or S3 identity mismatch (HTTP {res.status})")
                data = res.read(size)
                if len(data) != size:
                    raise ValueError("Truncated range")
        finally:
            conn.close()
        self.meta["etag"] = etag
        entry["sha256"] = sha256(data).hexdigest()
        self.cache[start] = data
        return data


class Reader:
    """Rasterio 1.4.3 FilePath clones call fs.open(path, mode) for each cursor."""
    def __init__(self, tile):
        self.fs, self.path, self.mode = tile, tile.path, "rb"
        self.size, self.pos = tile.size, 0

    def tell(self):
        return self.pos

    def seek(self, offset, whence=0):
        # GDAL represents negative relative seeks with an unsigned 64-bit value.
        if whence and offset >= 2**63:
            offset -= 2**64
        if whence not in (0, 1, 2):
            self.fs.error = "Invalid seek origin"
            return self.pos
        pos = (0, self.pos, self.size)[whence]+offset
        if pos < 0 or pos > self.size:
            self.fs.error = "Invalid seek position"
            return self.pos
        self.pos = pos
        return pos

    def read(self, size=-1):
        if self.fs.error:
            return b""
        if not 0 <= size <= 8 * 1024**2:
            self.fs.error = "Whole-file or oversized read rejected"
            return b""
        data = bytearray()
        end = min(self.size, self.pos+size)
        try:
            while self.pos < end:
                start = self.pos - self.pos % PAGE
                page = self.fs.page(start)
                stop = min(end, start+len(page))
                data.extend(page[self.pos-start:stop-start])
                self.pos = stop
        except (HTTPException, OSError, ValueError) as exc:
            # Avoid throwing across C callbacks. Discard this entire asset at
            # the outer boundary, even if GDAL would otherwise allow short reads.
            self.fs.error = f"{type(exc).__name__}: {exc}"
            return b""
        return bytes(data)


def sample_tile(tile, names, points, mask):
    import rasterio
    from rasterio.io import FilePath

    key = tile.meta["tile"]
    left, top = int(key[1:3])*10000-6, int(key[4:])*10000+6
    result = {}
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_NUM_THREADS="1"), \
            FilePath(Reader(tile), filename=key+".tif") as f, f.open(driver="GTiff") as ds:
        header = mask["header"](ds)
        if (ds.shape != (10012, 10012) or ds.dtypes != ("float32",)
                or ds.nodata != -999999 or "nodata" not in header["maskFlags"]
                or abs(ds.transform.c-left) > .01 or abs(ds.transform.f-top) > .01
                or ds.scales != (1.,) or ds.offsets != (0.,)):
            raise ValueError("Standard grid identity mismatch")
        tile.meta["header"] = header
        for name in sorted(names):
            x, y = points[name][1:3]
            result[name] = sample_pixel(*((~ds.transform)*(x, y)),
                                        lambda r, c: mask["cell"](ds, *ds.xy(r, c)))
    if tile.error or not tile.meta["etag"]:
        raise ValueError(tile.error or "Missing identity")
    return result


def compare(ids, points, samples):
    data = []
    for name in ids:
        group, x, y, given, dem, dz = points[name]
        data.append(dict(id=name, group=group, xy=[x, y], givenZM=given,
                         publishedDEMZM=dem, publishedResidualM=dz,
                         **samples.get(name, dict(bilinearZ=None, singleCellZ=None))))
    a, b = data
    given = b["givenZM"] - a["givenZM"]
    comparison = {}
    for k in ("singleCellZ", "bilinearZ", "publishedDEMZM"):
        delta = None if a[k] is None or b[k] is None else b[k]-a[k]
        comparison[k] = dict(deltaM=delta, errorM=None if delta is None else delta-given)
    return dict(ids=list(ids), points=data, separationM=math.dist(a["xy"], b["xy"]),
                givenDeltaM=given, comparison=comparison)


def summarize(records, method):
    errors = [r["comparison"][method]["errorM"] for r in records]
    vals = [abs(x)/METRES_PER_FOOT for x in errors if x is not None]
    return dict(supported=len(vals), missing=len(records)-len(vals),
                rmsFt=math.sqrt(statistics.mean(x*x for x in vals)) if vals else None,
                absoluteP95Ft=statistics.quantiles(vals, n=20, method="inclusive")[-1]
                if len(vals) > 1 else None, maximumFt=max(vals, default=None))


def build(report_path):
    from rasterio.errors import RasterioError

    points = checkpoints(report_path)
    selected, exclusions = select(points)
    if (len(points), set(selected), sum(map(len, selected.values()))) != (137, set(TILES), 12):
        raise ValueError("Frozen cohort changed")
    mask = runpy.run_path(str(Path(__file__).with_name("terrain-road-mask-pilot.py")))
    budget, assets, pairs = Budget(), [], []
    for key, group in sorted(selected.items()):
        tile = Tile(key, budget)
        names = {name for pair in group for name in pair}
        try:
            samples = sample_tile(tile, names, points, mask)
        except (OSError, ValueError, RasterioError) as exc:
            samples = {}
            tile.meta["error"] = tile.error or f"{type(exc).__name__}: {exc}"
        assets.append(tile.meta)
        pairs.extend(dict(tile=key, **compare(ids, points, samples)) for ids in group)
        print(key, len(group), tile.meta.get("error", "sampled"), flush=True)
    summary = {k: summarize(pairs, k) for k in ("singleCellZ", "bilinearZ", "publishedDEMZM")}
    summary.update(eligiblePairs=len(pairs), tileCount=len(assets),
                   failedTiles=sum("error" in tile for tile in assets),
                   reservedBytes=budget.reserved, maxBytes=CAP)
    return dict(schemaVersion=1, catalogSHA256=CATALOG_SHA256, reportSHA256=CHECK["DIGEST"],
                report=REPORT, table=13, nominalRangeM=[1, 250], project=PROJECT,
                summary=summary, pairs=pairs, exclusions=exclusions, assets=assets,
                horizontalAlignmentVerified=False, localAccuracyVerified=False,
                warning=("Numeric XY only. Project EPSG:3744 differs from the EPSG:26914 grid header. "
                         "Raster values assumed in metres. Pairs fall in the catalog footprint "
                         "and may lie outside the county. No road accuracy or confidence bound."),
                difference="Second ID minus first. Error is DEM delta minus published given delta.")


if __name__ == "__main__":
    report = build(Path(sys.argv[1]))
    with Path(sys.argv[2]).open("x", encoding="utf8") as f:
        json.dump(report, f, sort_keys=True, indent=2, allow_nan=False)
    print(json.dumps(report["summary"], indent=2, allow_nan=False))
    if report["summary"]["failedTiles"]:
        raise SystemExit("Missing tile data. Inspect retained diagnostics before use.")
