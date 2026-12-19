"""Audit native Esri polygon topology before any CSB clipping/reprojection.

No geometry repair or engineering inference. Esri polygon shell rings are
clockwise and holes counterclockwise. Reject ambiguous containment; preserve
bad feature IDs for source investigation, never silently discard them.
"""
import argparse
import hashlib
import json
import math
import unittest
from collections import Counter
from pathlib import Path

from shapely.geometry import Polygon, MultiPolygon
from shapely.validation import explain_validity
from pyproj import CRS

MAX_FEATURES = 22000
MAX_TOTAL_BYTES = 128 * 1024 * 1024


def native_polygon(rings):
    shells, holes = [], []
    if not isinstance(rings, list) or not rings:
        raise ValueError("missing-rings")
    for ring in rings:
        if (not isinstance(ring, list) or len(ring) < 4 or ring[0] != ring[-1]
                or any(not isinstance(p, list) or len(p) != 2 or
                       any(type(v) not in (int, float) or not math.isfinite(v) for v in p)
                       for p in ring)):
            raise ValueError("malformed-ring")
        p = Polygon(ring)
        if not p.is_valid or p.area <= 0:
            raise ValueError("invalid-ring: " + explain_validity(p))
        (holes if p.exterior.is_ccw else shells).append((ring, p))
    if not shells:
        raise ValueError("missing-clockwise-shell")
    assigned = [[] for _ in shells]
    for ring, hole in holes:
        owners = [(p.area, i) for i, (_, p) in enumerate(shells) if p.contains(hole)]
        if not owners:
            raise ValueError("orphan-hole")
        owners.sort()
        # Nested island shells are valid if the final MultiPolygon is valid;
        # choose the innermost enclosing shell, not the first supplied ring.
        if len(owners) > 1 and owners[0][0] == owners[1][0]:
            raise ValueError("ambiguous-hole")
        assigned[owners[0][1]].append(ring)
    parts = [Polygon(ring, assigned[i]) for i, (ring, _) in enumerate(shells)]
    result = parts[0] if len(parts) == 1 else MultiPolygon(parts)
    if not result.is_valid or result.is_empty or result.area <= 0:
        raise ValueError("invalid-polygon: " + explain_validity(result))
    return result


def verify_file(root, entry):
    name = entry["file"]
    if not isinstance(name, str) or Path(name).name != name:
        raise ValueError("unsafe-manifest-path")
    p = root / name
    if p.is_symlink() or not p.is_file() or p.stat().st_size != entry["bytes"]:
        raise ValueError("file-size-or-path-mismatch")
    raw = p.read_bytes()
    if hashlib.sha256(raw).hexdigest() != entry["sha256"]:
        raise ValueError("file-hash-mismatch")
    return json.loads(raw)


def audit(root, report):
    entries = report["files"]
    if (not isinstance(entries, list) or not entries or len(entries) > 240
            or any(type(e["bytes"]) is not int or e["bytes"] < 0 for e in entries)
            or sum(e["bytes"] for e in entries) > MAX_TOTAL_BYTES
            or len({e["file"] for e in entries}) != len(entries)):
        raise ValueError("invalid-manifest-inventory")
    if type(report["featureCount"]) is not int or not 0 < report["featureCount"] <= MAX_FEATURES:
        raise ValueError("invalid-feature-count")
    sr = report["nativeSpatialReference"]
    crs = CRS.from_wkt(sr["wkt"]) if "wkt" in sr else CRS.from_epsg(sr["wkid"])
    if not crs.equals(CRS.from_epsg(5070), ignore_axis_order=True):
        raise ValueError("unexpected-native-crs")
    ids, bad, reasons = set(), [], Counter()
    valid = multipart = with_holes = 0
    areas = []
    for entry in entries:
        doc = verify_file(root, entry)
        if not entry["file"].startswith("page-"):
            continue
        if doc["spatialReference"] != sr:
            raise ValueError("native-crs-mismatch")
        for f in doc["features"]:
            oid = f["attributes"]["objectid"]
            if type(oid) is not int or oid <= 0 or oid in ids:
                raise ValueError("invalid-or-duplicate-id")
            ids.add(oid)
            try:
                g = native_polygon(f["geometry"]["rings"])
            except ValueError as exc:
                reason = str(exc).split(":")[0]
                bad.append({"objectid": oid, "reason": str(exc)})
                reasons[reason] += 1
                continue
            valid += 1
            parts = list(g.geoms) if g.geom_type == "MultiPolygon" else [g]
            multipart += len(parts) > 1
            with_holes += any(len(p.interiors) for p in parts)
            areas.append(g.area)
    if len(ids) != report["featureCount"]:
        raise ValueError("page-feature-count-mismatch")
    return {"edition": report["edition"], "source": report["source"],
            "nativeCRS": crs.to_string(), "featureCount": len(ids),
            "validTopologyCount": valid, "invalidTopologyCount": len(bad),
            "multipartCount": multipart, "featuresWithHoles": with_holes,
            "sumValidNativePolygonAreaM2": math.fsum(areas),
            "areaIsSumNotUnionOrCountyCoverage": True,
            "invalidReasons": dict(reasons), "invalidFeatures": bad,
            "status": "native-topology-audited" if not bad else "quarantine-invalid-topology",
            "countyCoverageVerified": False, "engineeringValidated": False,
            "sourceRevisionVerified": False, "geometryRepaired": False}


class Tests(unittest.TestCase):
    shell = [[0,0],[0,10],[10,10],[10,0],[0,0]]
    hole = [[2,2],[8,2],[8,8],[2,8],[2,2]]
    island = [[3,3],[3,4],[4,4],[4,3],[3,3]]

    def test_hole(self):
        g = native_polygon([self.hole, self.shell])
        self.assertEqual(g.area, 64)
        self.assertEqual(len(g.interiors), 1)

    def test_island(self):
        g = native_polygon([self.island, self.hole, self.shell])
        self.assertEqual(g.area, 65)
        self.assertEqual(g.geom_type, "MultiPolygon")

    def test_orphan_hole(self):
        with self.assertRaisesRegex(ValueError, "missing-clockwise-shell"):
            native_polygon([self.hole])

    def test_bowtie(self):
        with self.assertRaisesRegex(ValueError, "invalid-ring"):
            native_polygon([[[0,0],[10,10],[0,10],[10,0],[0,0]]])

    def test_overlapping_shells(self):
        shifted = [[x+1,y+1] for x,y in self.shell]
        with self.assertRaisesRegex(ValueError, "invalid-polygon"):
            native_polygon([self.shell,shifted])

    def test_hash_and_traversal(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            raw = b'{"x":1}'
            (root/"a.json").write_bytes(raw)
            e = {"file":"a.json","bytes":len(raw),"sha256":hashlib.sha256(raw).hexdigest()}
            self.assertEqual(verify_file(root,e),{"x":1})
            with self.assertRaisesRegex(ValueError,"hash"):
                verify_file(root,{**e,"sha256":"0"*64})
            with self.assertRaisesRegex(ValueError,"unsafe"):
                verify_file(root,{**e,"file":"../a.json"})


if __name__ == "__main__":
    import sys
    if sys.argv[1:] == ["--test"]:
        unittest.main(argv=[sys.argv[0]], verbosity=2)
    else:
        parser = argparse.ArgumentParser()
        parser.add_argument("root", type=Path)
        parser.add_argument("report", type=Path)
        args = parser.parse_args()
        print(json.dumps(audit(args.root,json.loads(args.report.read_text())),indent=2,allow_nan=False))
