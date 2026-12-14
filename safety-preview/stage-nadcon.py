"""Bounded staging of the four NADCON5 candidate grids, not a CRS override.

The CDN inventory and bytes are fetched from the same trust root; hash matching
checks transfer integrity, not independent authenticity. Keep the exact inventory
hash and grid hashes for future version pinning. No runtime network grid access.
"""
import hashlib
import json
import re
import sys
import unittest
from pathlib import Path
from urllib.request import build_opener, HTTPRedirectHandler, Request

BASE = "https://cdn.proj.org/"
NAMES = tuple("us_noaa_nadcon5_" + n + "_conus.tif" for n in (
    "nad83_1986_nad83_harn", "nad83_harn_nad83_fbn",
    "nad83_fbn_nad83_2007", "nad83_2007_nad83_2011"))
# Reviewed transfer inventory from run 49195155056; an upstream change
# requires explicit review rather than silently updating the transform.
PINNED = dict(zip(NAMES, (
    "e12ac2e886edafe616e0994c610ad3daa01db17c00d0e9938145d956f249fc2f",
    "703434db8e87dd5c35579151410a9e5892d5769f4f2f9c6b0e2b700ae537e2ff",
    "73ea6609fcdbc971771dc0481be19f4d6aa5118ddbd3e0734ff1cf0facf0f40a",
    "560d65e871afdcfed3d736074f5b3b82cb2fd74d25f988cc556824eceeafce96",
)))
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
        if sha != PINNED[name]:
            raise ValueError("Pinned grid revision changed: " + name)
        rows[name] = {"name": name, "bytes": size, "sha256": sha, "url": BASE + name,
                      "source": p.get("source_id"), "license": "see PROJ-data us_noaa_README.txt"}
    if set(rows) != set(NAMES) or sum(r["bytes"] for r in rows.values()) > MAX_TOTAL:
        raise ValueError("Incomplete or oversized grid set")
    return [rows[n] for n in NAMES]


def validate_bytes(row, data):
    if len(data) != row["bytes"] or hashlib.sha256(data).hexdigest() != row["sha256"]:
        raise ValueError("Grid integrity mismatch: " + row["name"])


def stage(directory):
    directory.mkdir(parents=True, exist_ok=False)
    raw = fetch("files.geojson", 16 * 1024**2)
    rows = select(json.loads(raw))
    for row in rows:
        data = fetch(row["name"], row["bytes"])
        validate_bytes(row, data)
        (directory / row["name"]).write_bytes(data)
    return {"inventoryURL": BASE + "files.geojson",
            "inventorySHA256": hashlib.sha256(raw).hexdigest(),
            "grids": rows, "totalBytes": sum(r["bytes"] for r in rows),
            "status": "transfer-verified-not-control-validated"}


class IntegrityTests(unittest.TestCase):
    def index(self):
        return {"features": [{"properties": {"name": n, "file_size": 10,
                 "sha256sum": PINNED[n], "url": BASE+n}} for n in NAMES]}

    def test_exact_pins(self):
        self.assertEqual([r["sha256"] for r in select(self.index())],
                         list(PINNED.values()))

    def test_changed_pin(self):
        index = self.index()
        index["features"][0]["properties"]["sha256sum"] = "0"*64
        with self.assertRaisesRegex(ValueError, "Pinned grid revision"):
            select(index)

    def test_missing_or_duplicate(self):
        for features in (self.index()["features"][:-1],
                         self.index()["features"] + self.index()["features"][:1]):
            with self.assertRaises(ValueError):
                select({"features": features})

    def test_corrupt_or_truncated(self):
        row = {"name": "fixture", "bytes": 3,
               "sha256": hashlib.sha256(b"abc").hexdigest()}
        validate_bytes(row, b"abc")
        for data in (b"abd", b"ab", b"abcd"):
            with self.assertRaises(ValueError):
                validate_bytes(row, data)


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        unittest.main(argv=[sys.argv[0]], verbosity=2)
    elif len(sys.argv) == 2:
        print(json.dumps(stage(Path(sys.argv[1])), indent=2))
    else:
        raise SystemExit("Use --test or staging directory")

