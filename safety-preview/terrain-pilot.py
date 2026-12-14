"""Bounded, read-only 3DEP pilot. No public release or engineering clearance claim."""
import hashlib
import json
import math
import re
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np
import rasterio
from rasterio.features import geometry_mask
from rasterio.warp import transform_geom

MAX_TILE = 256 * 1024 * 1024
MAX_META = 4 * 1024 * 1024
MAX_PIXELS = 110_000_000
HOSTS = {
    "prd-tnm.s3.amazonaws.com", "prd-tnm.s3.us-west-2.amazonaws.com",
    "s3.amazonaws.com", "rockyweb.usgs.gov", "prd-tnm.s3-us-west-2.amazonaws.com",
    "tnmaccess.nationalmap.gov", "www.sciencebase.gov",
}


def checked_url(value):
    u = urllib.parse.urlsplit(value)
    if (u.scheme != "https" or u.hostname not in HOSTS or u.username or u.password
            or u.port not in (None, 443) or u.fragment):
        raise ValueError("Unexpected USGS asset URL")
    if u.hostname == "s3.amazonaws.com" and not u.path.startswith("/prd-tnm/"):
        raise ValueError("Unexpected S3 bucket")
    return value


class CheckedRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, checked_url(newurl))


def fetch_asset(url, path, cap, opener=None):
    opener = opener or urllib.request.build_opener(CheckedRedirect())
    h = hashlib.sha256()
    count = 0
    try:
        with opener.open(checked_url(url), timeout=30) as response:
            final = checked_url(response.geturl())
            declared = response.headers.get("Content-Length")
            if declared is not None and not 0 < int(declared) <= cap:
                raise ValueError("Asset content length exceeds cap or is empty")
            with path.open("xb") as output:
                while chunk := response.read(1024 * 1024):
                    count += len(chunk)
                    if count > cap:
                        raise ValueError("Asset exceeds streaming byte cap")
                    output.write(chunk)
                    h.update(chunk)
        if not count or (declared is not None and count != int(declared)):
            raise ValueError("Incomplete asset")
    except Exception:
        # The caller supplies a new private staging directory; never delete an existing file.
        raise
    return {"url": url, "finalURL": final, "bytes": count, "sha256": h.hexdigest()}


def select_candidate(inventory):
    if inventory.get("countyFips") != "20069":
        raise ValueError("Wrong county")
    west, south, east, north = inventory["countyBoundary"]["bounds"]
    x, y = (west + east) / 2, (south + north) / 2
    options = []
    for p in inventory["products"]:
        a, b, c, d = p["bounds"]
        size = p.get("sizeInBytes")
        if (a <= x <= c and b <= y <= d and type(size) is int and 0 < size <= MAX_TILE
                and p.get("metadataURL") and urllib.parse.urlsplit(p["downloadURL"]).path.lower().endswith((".tif", ".tiff"))):
            checked_url(p["downloadURL"])
            checked_url(p["metadataURL"])
            options.append(p)
    if not options:
        raise ValueError("No catalog tile meets the central-pilot and byte-cap criteria")
    return min(options, key=lambda p: (p["sizeInBytes"], p["sourceId"]))


def sciencebase_json_url(product):
    url = checked_url(product["metadataURL"])
    u = urllib.parse.urlsplit(url)
    source_id = product["sourceId"]
    if (not re.fullmatch(r"[0-9a-f]{24}", source_id)
            or u.hostname != "www.sciencebase.gov"
            or u.path != "/catalog/item/" + source_id
            or u.query):
        raise ValueError("Unexpected ScienceBase item link")
    return urllib.parse.urlunsplit((u.scheme, u.netloc, u.path, "format=json", ""))


def inspect_sciencebase(path, product):
    raw = path.read_bytes()
    if len(raw) > MAX_META:
        raise ValueError("Oversized ScienceBase item")
    item = json.loads(raw)
    if not isinstance(item, dict) or item.get("id") != product["sourceId"]:
        raise ValueError("Wrong ScienceBase item identity")
    if not isinstance(item.get("title"), str) or not item["title"].strip():
        raise ValueError("Missing ScienceBase item title")
    # Retain bounded source metadata, not an inferred collection date.
    return {"catalogItemId": item["id"], "catalogTitle": item["title"][:500],
            "sourceDates": item.get("dates", []), "sourceRights": item.get("rights"),
            "collectionVintageVerified": False, "tileVerticalDatumVerified": False,
            "tileAccuracyVerified": False}


def inspect_metadata(path):
    raw = path.read_bytes()
    if len(raw) > MAX_META or b"<!DOCTYPE" in raw.upper():
        raise ValueError("Invalid or unsupported metadata XML")
    root = ET.fromstring(raw)
    # These are exact source strings, not parsed/verified collection dates.
    wanted = {"begdate", "enddate", "caldate", "current", "vertacc", "vertaccr",
              "altdatum", "altunits", "horizdn", "horizpa", "title", "pubdate"}
    values = {}
    for elem in root.iter():
        name = elem.tag.rsplit("}", 1)[-1].lower()
        value = (elem.text or "").strip()
        if name in wanted and value and len(values.get(name, [])) < 30:
            values.setdefault(name, []).append(value[:500])
    return {"sourceMetadataFields": values, "collectionVintageVerified": False,
            "tileVerticalDatumVerified": False, "tileAccuracyVerified": False}


def inspect_raster(path, county_geometry):
    with rasterio.open(path) as ds:
        if (ds.driver != "GTiff" or ds.count != 1 or not ds.crs or not ds.crs.is_projected
                or ds.crs.linear_units.lower() not in ("metre", "meter")
                or ds.width * ds.height > MAX_PIXELS or not ds.width or not ds.height
                or ds.transform.b != 0 or ds.transform.d != 0
                or ds.transform.a <= 0 or ds.transform.e >= 0
                or not all(math.isclose(v, 1, rel_tol=0, abs_tol=0.01) for v in ds.res)):
            raise ValueError("Unexpected 1 m projected DEM structure")
        geometry = transform_geom("EPSG:4326", ds.crs, county_geometry)
        inside_count = valid_count = 0
        minimum, maximum = math.inf, -math.inf
        # Block-wise iteration limits peak memory; include only county pixel centers.
        for _, win in ds.block_windows(1):
            inside = geometry_mask([geometry], out_shape=(int(win.height), int(win.width)),
                                   transform=ds.window_transform(win), invert=True)
            data = ds.read(1, window=win, masked=True)
            valid = inside & ~np.ma.getmaskarray(data) & np.isfinite(data.data)
            inside_count += int(inside.sum())
            valid_count += int(valid.sum())
            if valid.any():
                minimum = min(minimum, float(data.data[valid].min()))
                maximum = max(maximum, float(data.data[valid].max()))
        if not inside_count or not valid_count:
            raise ValueError("Pilot tile has no valid county pixels")
        return {"driver": ds.driver, "crsWKT": ds.crs.to_wkt(), "resolutionM": list(ds.res),
                "width": ds.width, "height": ds.height, "dtype": ds.dtypes[0],
                "nodata": ds.nodata if ds.nodata is None or math.isfinite(ds.nodata) else str(ds.nodata),
                "bandUnits": list(ds.units), "countyPixelCenters": inside_count,
                "validCountyPixels": valid_count, "validFractionWithinTile": valid_count / inside_count,
                "minimumRawElevation": minimum, "maximumRawElevation": maximum,
                "countywideCoverageVerified": False}


def pilot(inventory_path, staging):
    inventory = json.loads(inventory_path.read_text())
    p = select_candidate(inventory)
    staging.mkdir(exist_ok=False)
    # TNM's metaUrl is a ScienceBase item page, not XML. Use its documented JSON representation.
    metadata = fetch_asset(sciencebase_json_url(p), staging / "metadata.json", MAX_META)
    fields = inspect_sciencebase(staging / "metadata.json", p)
    tile = fetch_asset(p["downloadURL"], staging / "pilot.tif", MAX_TILE)
    raster = inspect_raster(staging / "pilot.tif",
                            inventory["countyBoundary"]["geojson"]["features"][0]["geometry"])
    return {"countyFips": "20069", "inventorySHA256": hashlib.sha256(inventory_path.read_bytes()).hexdigest(),
            "countyBoundarySHA256": inventory["countyBoundary"]["sha256"],
            "sourceId": p["sourceId"], "title": p["title"], "catalogPublicationDate": p["publicationDate"],
            "metadata": metadata, "metadataInspection": fields, "tile": tile,
            "raster": raster, "status": "pilot-only-not-approved-for-sight-distance"}


if __name__ == "__main__":
    print(json.dumps(pilot(Path(sys.argv[1]), Path(sys.argv[2])), indent=2, allow_nan=False))
