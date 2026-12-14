"""Bounded read-only USDA CSB 2018–2025 Gray County attribute/polygon acquisition.

County attribution is not geometric clipping; border-crossing polygons require
a separate buffered spatial query. Retain native service geometry, no reprojection.
No claim of crop heights, ownership, survey boundaries or validated annual CDL.
"""
import argparse
import hashlib
import json
import math
import sys
import unittest
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPRedirectHandler, Request

ROOT = "https://pdi.scinet.usda.gov/hosting/rest/services/Hosted/"
BASE = ROOT + "Crop_Sequence_Boundaries_2025/FeatureServer/0"
WHERE = "statefips = '20' AND cntyfips = '069'"
YEARS = tuple(range(2018, 2026))
FIELDS = ["objectid", "csbid", "csbyears", "csbacres", "statefips", "cntyfips",
          *["cdl" + str(y) for y in YEARS]]
MAX_BYTES = 16 * 1024 * 1024
MAX_ROWS = 22000
MAX_TOTAL_BYTES = 128 * 1024 * 1024
CHUNK = 100


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("Unexpected USDA redirect")


def fetch(path, params, base=BASE):
    if path not in ("", "/query"):
        raise ValueError("Unexpected endpoint")
    url = base + path + "?" + urlencode({"f": "json", **params})
    req = Request(url, headers={"User-Agent": "GRRR research pilot/1.0"})
    with build_opener(NoRedirect()).open(req, timeout=45) as response:
        raw = response.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("Response exceeds bound")
    doc = json.loads(raw)
    if not isinstance(doc, dict) or "error" in doc:
        raise ValueError("USDA service error: " + str(doc)[:300])
    return doc, raw


def validate_ids(doc):
    ids = doc.get("objectIds")
    if (doc.get("exceededTransferLimit") or not isinstance(ids, list)
            or not 0 < len(ids) <= MAX_ROWS
            or any(type(i) is not int or i <= 0 for i in ids)
            or len(set(ids)) != len(ids)):
        raise ValueError("Missing, oversized, truncated or duplicate ID list")
    return sorted(ids)


def validate_page(doc, expected, crop_fields=None, county_only=True):
    crop_fields = crop_fields if crop_fields is not None else {y: "cdl"+str(y) for y in YEARS}
    if doc.get("exceededTransferLimit") or not isinstance(doc.get("features"), list):
        raise ValueError("Missing/truncated page")
    seen = set()
    for feature in doc["features"]:
        a = feature.get("attributes", {})
        oid = a.get("objectid")
        if type(oid) is not int or oid not in expected or oid in seen:
            raise ValueError("Unexpected/duplicate feature ID")
        seen.add(oid)
        if county_only and (a.get("statefips") != "20" or a.get("cntyfips") != "069"):
            raise ValueError("County attribution mismatch")
        if not isinstance(a.get("csbid"), str) or not a["csbid"]:
            raise ValueError("Missing CSB ID")
        for y, key in crop_fields.items():
            if key not in a or (a[key] is not None and
                                 (type(a[key]) is not int or not 0 <= a[key] <= 255)):
                raise ValueError("Invalid crop code")
        rings = (feature.get("geometry") or {}).get("rings")
        if not isinstance(rings, list) or not rings:
            raise ValueError("Missing polygon geometry")
        for ring in rings:
            if (not isinstance(ring, list) or len(ring) < 4 or ring[0] != ring[-1]
                    or any(not isinstance(p, list) or len(p) != 2 or
                           not all(type(v) in (int, float) and math.isfinite(v) for v in p)
                           for p in ring)):
                raise ValueError("Invalid native ring")
    if seen != set(expected):
        raise ValueError("Incomplete page")
    if not isinstance(doc.get("spatialReference"), dict):
        raise ValueError("Missing native spatial reference")
    return doc["features"]


def edition_config(end_year):
    if end_year not in (2015, 2017, 2025):
        raise ValueError("Unsupported edition")
    years = range(end_year-7, end_year+1)
    crop_fields = {y: ("cdl"+str(y) if end_year == 2025 else "r"+str(y)[-2:]) for y in years}
    return ROOT + "Crop_Sequence_Boundaries_"+str(end_year)+"/FeatureServer/0", crop_fields


def acquire(out, end_year=2025, envelope=None):
    base, crop_fields = edition_config(end_year)
    fields = ["objectid", "csbid", "csbyears", "csbacres", "statefips", "cntyfips", *crop_fields.values()]
    county_only = envelope is None
    query = {"where": WHERE}
    if envelope is not None:
        if end_year != 2025 or len(envelope) != 4 or not all(math.isfinite(v) for v in envelope) or not (
                -101 < envelope[0] < envelope[2] < -99 and 37 < envelope[1] < envelope[3] < 39):
            raise ValueError("Invalid bounded 2025 envelope")
        query = {"where":"1=1", "geometry":",".join(map(str,envelope)),
                 "geometryType":"esriGeometryEnvelope","inSR":"4326",
                 "spatialRel":"esriSpatialRelIntersects"}
    def get(path, params):
        return fetch(path, params, base)
    out.mkdir(parents=True, exist_ok=False)
    files = []
    total_bytes = 0
    def save(name, raw):
        nonlocal total_bytes
        total_bytes += len(raw)
        if total_bytes > MAX_TOTAL_BYTES:
            raise ValueError("Total acquisition byte bound exceeded")
        (out / name).write_bytes(raw)
        files.append({"file": name, "bytes": len(raw),
                      "sha256": hashlib.sha256(raw).hexdigest()})
    metadata, raw = get("", {})
    save("layer.json", raw)
    names = {f["name"] for f in metadata.get("fields", [])}
    if not set(fields) <= names or metadata.get("geometryType") != "esriGeometryPolygon":
        raise ValueError("Schema differs from selected edition")
    count, raw = get("/query", {**query, "returnCountOnly": "true"})
    save("count.json", raw)
    doc, raw = get("/query", {**query, "returnIdsOnly": "true"})
    ids = validate_ids(doc)
    if count.get("count") != len(ids):
        raise ValueError("Count/ID mismatch")
    save("ids.json", raw)
    sr = None
    total = 0
    missing = {str(y): 0 for y in crop_fields}
    csbids = set()
    for offset in range(0, len(ids), CHUNK):
        batch = ids[offset:offset + CHUNK]
        doc, raw = get("/query", {"where":query["where"], "objectIds": ",".join(map(str, batch)),
                                    "outFields": ",".join(fields), "returnGeometry": "true"})
        features = validate_page(doc, batch, crop_fields, county_only)
        if sr is None:
            sr = doc["spatialReference"]
        elif sr != doc["spatialReference"]:
            raise ValueError("Native CRS changed between pages")
        for feature in features:
            a = feature["attributes"]
            if a["csbid"] in csbids:
                raise ValueError("Duplicate CSB identity")
            csbids.add(a["csbid"])
            for y, key in crop_fields.items():
                missing[str(y)] += a[key] is None
        total += len(features)
        save(f"page-{offset:05d}.json", raw)
    final, raw = get("/query", {**query, "returnIdsOnly": "true"})
    if validate_ids(final) != ids:
        raise ValueError("ID inventory changed during extraction")
    save("ids-final.json", raw)
    final_count, raw = get("/query", {**query, "returnCountOnly":"true"})
    if final_count.get("count") != total:
        raise ValueError("Final count changed")
    save("count-final.json", raw)
    report = {"source": base, "query": query, "edition": f"{end_year-7}–{end_year}",
              "cropFields":crop_fields, "sourceRevisionVerified":False,
              "featureCount": total, "nativeSpatialReference": sr,
              "nullCropCodeCountByYear": missing, "files": files,
              "status": ("county-attributed" if county_only else "envelope-candidate")+"-native-polygons-not-clipped",
              "countyCoverageVerified": False, "geometryTopologyVerified": False,
              "snapshotIsolationVerified": False, "engineeringValidated": False}
    print(json.dumps(report, indent=2, allow_nan=False))


class Tests(unittest.TestCase):
    def fixture(self):
        return {"spatialReference": {"wkid": 5070}, "features": [
            {"attributes": {"objectid": 1, "csbid": "synthetic",
                            "statefips": "20", "cntyfips": "069",
                            **{"cdl" + str(y): 1 for y in YEARS}},
             "geometry": {"rings": [[[0,0],[1,0],[1,1],[0,0]]]}}]}

    def test_historical_schema(self):
        for year in (2015,2017):
            base, fields = edition_config(year)
            self.assertIn(str(year),base)
            self.assertEqual(fields[year-7], "r"+str(year-7)[-2:])
            self.assertEqual(len(fields),8)
            doc = self.fixture()
            attrs = doc["features"][0]["attributes"]
            for y in YEARS:
                del attrs["cdl"+str(y)]
            attrs.update({key:1 for key in fields.values()})
            self.assertEqual(len(validate_page(doc,[1],fields)),1)
            del attrs[fields[year]]
            with self.assertRaises(ValueError):
                validate_page(doc,[1],fields)

    def test_envelope_does_not_require_county_attribution(self):
        doc = self.fixture()
        doc["features"][0]["attributes"]["cntyfips"] = "071"
        self.assertEqual(len(validate_page(doc,[1],county_only=False)),1)
        with self.assertRaises(ValueError):
            validate_page(doc,[1])

    def test_valid(self):
        self.assertEqual(len(validate_page(self.fixture(), [1])), 1)
        self.assertEqual(validate_ids({"objectIds": [2, 1]}), [1, 2])

    def test_missing_duplicate_ids(self):
        for ids in ([], [1, 1], [True], [0]):
            with self.assertRaises(ValueError):
                validate_ids({"objectIds": ids})

    def test_partial_page(self):
        with self.assertRaises(ValueError):
            validate_page(self.fixture(), [1, 2])

    def test_county(self):
        doc = self.fixture()
        doc["features"][0]["attributes"]["cntyfips"] = "071"
        with self.assertRaises(ValueError):
            validate_page(doc, [1])

    def test_crop_unknown_preserved(self):
        doc = self.fixture()
        doc["features"][0]["attributes"]["cdl2025"] = None
        self.assertIsNone(validate_page(doc, [1])[0]["attributes"]["cdl2025"])

    def test_bad_ring(self):
        doc = self.fixture()
        doc["features"][0]["geometry"]["rings"][0][-1] = [2, 2]
        with self.assertRaises(ValueError):
            validate_page(doc, [1])


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        unittest.main(argv=[sys.argv[0]], verbosity=2)
    else:
        parser = argparse.ArgumentParser()
        parser.add_argument("output",type=Path)
        parser.add_argument("--edition",type=int,choices=(2015,2017,2025),default=2025)
        parser.add_argument("--envelope",type=float,nargs=4)
        args = parser.parse_args()
        acquire(args.output,args.edition,args.envelope)
