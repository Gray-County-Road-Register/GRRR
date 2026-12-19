"""Bounded CSB history discovery and boundary candidate inventory.

No polygons downloaded, no engineering or coverage certification. Current
edition county-attributed IDs and geographic envelope IDs are compared using
the same live service. Older editions are schema/count probes only.
"""
import hashlib
import json
import math
import sys
import unittest
from urllib.parse import urlencode
from urllib.request import Request, build_opener, HTTPRedirectHandler

ROOT = "https://pdi.scinet.usda.gov/hosting/rest/services/Hosted/"
CENSUS = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_ACS2026/MapServer/82/query"
EDITIONS = {y: ROOT + "Crop_Sequence_Boundaries_" + str(y) + "/FeatureServer/0"
            for y in (2015, 2017, 2025)}
MAX_BYTES = 4 * 1024 * 1024
MAX_IDS = 40000
WHERE = "statefips = '20' AND cntyfips = '069'"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("Unexpected redirect")


def fetch(url, params):
    req = Request(url + "?" + urlencode(params),
                  headers={"User-Agent": "GRRR research pilot/1.0"})
    with build_opener(NoRedirect()).open(req, timeout=35) as res:
        raw = res.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("Response too large")
    d = json.loads(raw)
    if not isinstance(d, dict) or "error" in d:
        raise ValueError("Service error: " + str(d)[:300])
    return d, hashlib.sha256(raw).hexdigest()


def envelope(doc):
    if doc.get("type") != "FeatureCollection" or len(doc.get("features", [])) != 1:
        raise ValueError("Invalid Census feature collection")
    f = doc["features"][0]
    p = f.get("properties", {})
    if p.get("GEOID") != "20069" or p.get("STATE") != "20" or p.get("COUNTY") != "069":
        raise ValueError("Wrong county")
    g = f["geometry"]
    polygons = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"] if g["type"] == "MultiPolygon" else []
    points = []
    for poly in polygons:
        for ring in poly:
            if len(ring) < 4 or ring[0] != ring[-1]:
                raise ValueError("Invalid ring")
            for xy in ring:
                if len(xy) != 2 or not all(type(v) in (int,float) and math.isfinite(v) for v in xy) or not (-101 < xy[0] < -99 and 37 < xy[1] < 39):
                    raise ValueError("Invalid county coordinate")
                points.append(xy)
    if not points:
        raise ValueError("Missing boundary")
    xs, ys = zip(*points)
    if max(xs)-min(xs) < .1 or max(ys)-min(ys) < .1:
        raise ValueError("Implausible county extent")
    return [min(xs)-.02, min(ys)-.02, max(xs)+.02, max(ys)+.02]


def ids(doc):
    a = doc.get("objectIds")
    if doc.get("exceededTransferLimit") or not isinstance(a, list) or not 0 < len(a) <= MAX_IDS or any(type(x) is not int or x <= 0 for x in a) or len(a) != len(set(a)):
        raise ValueError("Missing, oversized, truncated or duplicate ID inventory")
    return set(a)


def compare(a, b):
    return {"attributedCount":len(a), "envelopeCount":len(b),
            "commonCount":len(a & b), "envelopeOnlyCount":len(b-a),
            "attributedOnlyCount":len(a-b)}


def inventory(fetcher, url, query):
    c, ch = fetcher(url+"/query", {"f":"json", **query, "returnCountOnly":"true"})
    d, dh = fetcher(url+"/query", {"f":"json", **query, "returnIdsOnly":"true"})
    result = ids(d)
    if type(c.get("count")) is not int or c["count"] != len(result):
        raise ValueError("Count/ID mismatch")
    return result, {"countResponseSHA256":ch, "idResponseSHA256":dh}


def historical(fetcher, y):
    url = EDITIONS[y]
    d, h = fetcher(url, {"f":"json"})
    if d.get("geometryType") != "esriGeometryPolygon":
        raise ValueError("Not polygon layer")
    fields = {f["name"].lower(): f["name"] for f in d.get("fields", [])}
    required = ["statefips", "cntyfips", *["cdl"+str(k) for k in range(y-7,y+1)]]
    missing = sorted(set(required)-set(fields))
    result = {"yearWindow":[y-7,y], "source":url, "metadataSHA256":h,
              "fields":sorted(fields), "missingExpectedFields":missing,
              "sourceRevisionVerified":False, "geometryAcquired":False}
    if not missing:
        q = fields["statefips"]+" = '20' AND "+fields["cntyfips"]+" = '069'"
        count, ch = fetcher(url+"/query", {"f":"json","where":q,"returnCountOnly":"true"})
        if type(count.get("count")) is not int or not 0 < count["count"] <= MAX_IDS:
            raise ValueError("Invalid historical count")
        result.update(count=count["count"], countResponseSHA256=ch)
    return result


def run(fetcher=fetch):
    doc, digest = fetcher(CENSUS, {"where":"GEOID = '20069'","outFields":"GEOID,STATE,COUNTY,NAME","returnGeometry":"true","outSR":"4326","f":"geojson"})
    box = envelope(doc)
    geo = {"where":"1=1","geometry":",".join(map(str,box)),
           "geometryType":"esriGeometryEnvelope","inSR":"4326",
           "spatialRel":"esriSpatialRelIntersects"}
    attr = {"where":WHERE}
    url = EDITIONS[2025]
    a, ah = inventory(fetcher,url,attr)
    b, bh = inventory(fetcher,url,geo)
    a2, _ = inventory(fetcher,url,attr)
    b2, _ = inventory(fetcher,url,geo)
    if a != a2 or b != b2:
        raise ValueError("Inventory changed during comparison")
    report = {"countyBoundarySHA256":digest,"acquisitionEnvelopeDegrees":box,
              "angularMarginDegrees":.02,"comparison":compare(a,b),
              "attributedEvidence":ah,"envelopeEvidence":bh,
              "source":url,"historicalProbes":[],
              "status":"candidate-ID-screen-not-geometric-clipping",
              "countyCoverageVerified":False,"engineeringValidated":False}
    for y in (2015,2017):
        try:
            report["historicalProbes"].append(historical(fetcher,y))
        except Exception as exc:
            report["historicalProbes"].append({"yearWindow":[y-7,y],"source":EDITIONS[y],"status":"unverified","error":str(exc)[:400]})
    return report


class Tests(unittest.TestCase):
    def test_id_validation(self):
        self.assertEqual(ids({"objectIds":[2,1]}),{1,2})
        for bad in ([],[True],[1,1],[0]):
            with self.assertRaises(ValueError):
                ids({"objectIds":bad})
        with self.assertRaises(ValueError):
            ids({"objectIds":[1],"exceededTransferLimit":True})

    def test_difference(self):
        self.assertEqual(compare({1,2},{2,3,4}),{"attributedCount":2,"envelopeCount":3,"commonCount":1,"envelopeOnlyCount":2,"attributedOnlyCount":1})

    def test_count_mismatch(self):
        def fake(url,q):
            return ({"count":2} if q.get("returnCountOnly") else {"objectIds":[1]}),"hash"
        with self.assertRaises(ValueError):
            inventory(fake,"fixture",{})

    def test_envelope(self):
        f={"type":"FeatureCollection","features":[{"properties":{"GEOID":"20069","STATE":"20","COUNTY":"069"},"geometry":{"type":"Polygon","coordinates":[[[-100.7,37.5],[-100.2,37.5],[-100.2,38],[-100.7,37.5]]]}}]}
        b=envelope(f)
        self.assertAlmostEqual(b[0],-100.72)
        self.assertAlmostEqual(b[3],38.02)
        f["features"][0]["properties"]["GEOID"]="20071"
        with self.assertRaises(ValueError):
            envelope(f)

    def test_missing_historical_fields(self):
        def fake(url,q):
            return {"geometryType":"esriGeometryPolygon","fields":[{"name":"statefips"}]},"hash"
        r=historical(fake,2015)
        self.assertIn("cdl2008",r["missingExpectedFields"])
        self.assertNotIn("count",r)


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        unittest.main(argv=[sys.argv[0]],verbosity=2)
    elif not sys.argv[1:]:
        print(json.dumps(run(),indent=2,allow_nan=False))
    else:
        raise SystemExit("Use --test or no arguments")
