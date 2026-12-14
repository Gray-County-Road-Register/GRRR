"""Bounded staging of the four NADCON5 candidate grids, not a CRS override.

The CDN inventory and bytes are fetched from the same trust root; hash matching
checks transfer integrity, not independent authenticity. Keep the exact inventory
hash and grid hashes for future version pinning. No runtime network grid access.
"""
import hashlib
import json
import math
import re
import sys
from pathlib import Path
from urllib.request import build_opener, HTTPRedirectHandler, Request
from urllib.parse import urlsplit

BASE = "https://cdn.proj.org/"
NAMES = tuple("us_noaa_nadcon5_" + n + "_conus.tif" for n in (
    "nad83_1986_nad83_harn", "nad83_harn_nad83_fbn",
    "nad83_fbn_nad83_2007", "nad83_2007_nad83_2011"))
MAX_GRID = 48 * 1024**2
MAX_TOTAL = 100 * 1024**2


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("Unexpected CDN redirect")


def fetch(name, cap):
    if name not in (*NAMES, "files.geojson"):
        raise ValueError("Unapproved CDN object")
    with build_opener(NoRedirect()).open(Request(BASE + name,
            headers={"User-Agent": "GRRR-research/1", "Accept-Encoding": "identity"}),
            timeout=30) as response:
        data = response.read(cap + 1)
    if not data or len(data) > cap:
        raise ValueError("Empty or oversized CDN object")
    return data


def select(index):
    rows = {}
    for feature in index["features"]:
        p = feature["properties"]
        name = p.get("name")
        if name not in NAMES:
            continue
        if name in rows:
            raise ValueError("Duplicate grid inventory")
        size = p.get("file_size")
        sha = p.get("sha256sum")
        if (type(size) is not int or not 0 < size <= MAX_GRID
                or not isinstance(sha, str) or not re.fullmatch("[0-9a-f]{64}", sha)
                or p.get("url") != BASE + name):
            raise ValueError("Invalid grid metadata: " + name)
        rows[name] = {"name": name, "bytes": size, "sha256": sha, "url": BASE + name,
                      "source": p.get("source_id"), "license": "see PROJ-data us_noaa_README.txt"}
    if set(rows) != set(NAMES) or sum(r["bytes"] for r in rows.values()) > MAX_TOTAL:
        raise ValueError("Incomplete or oversized grid set")
    return [rows[n] for n in NAMES]


def stage(directory):
    directory.mkdir(parents=True, exist_ok=False)
    raw = fetch("files.geojson", 16 * 1024**2)
    rows = select(json.loads(raw))
    for row in rows:
        data = fetch(row["name"], row["bytes"])
        if len(data) != row["bytes"] or hashlib.sha256(data).hexdigest() != row["sha256"]:
            raise ValueError("Grid integrity mismatch: " + row["name"])
        (directory / row["name"]).write_bytes(data)
    return {"inventoryURL": BASE + "files.geojson",
            "inventorySHA256": hashlib.sha256(raw).hexdigest(),
            "grids": rows, "totalBytes": sum(r["bytes"] for r in rows),
            "status": "transfer-verified-not-control-validated"}


if __name__ == "__main__":
    print(json.dumps(stage(Path(sys.argv[1])), indent=2))
