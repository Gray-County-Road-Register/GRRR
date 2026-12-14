"""Regional CSB county/buffer clipping audit; not engineering geometry.

CSB is already NAD83 Albers (5070). Retain native source polygons. Project
only the Census regional mask with an explicit non-ballpark operation.
Invalid rings remain quarantined; their envelopes flag possible omissions.
No repaired or clipped polygon becomes a surveyed road-edge obstruction.
"""
import argparse
import importlib
import json
import math
import unittest
from pathlib import Path

from pyproj import CRS, network, __version__, proj_version_str
from pyproj.transformer import TransformerGroup, AreaOfInterest
from shapely import segmentize
from shapely.geometry import shape, box, Polygon
from shapely.ops import transform

topology = importlib.import_module("csb-topology")
history = importlib.import_module("csb-history-probe")
BUFFER_M = 1000  # provisional regional context only, not a design setback


def boundary_mask(doc, acquisition_bounds):
    history.envelope(doc)  # verify FIPS and plausible coordinates
    geom = shape(doc["features"][0]["geometry"])
    if not geom.is_valid or geom.is_empty or geom.area <= 0:
        raise ValueError("Invalid Census mask")
    if network.is_network_enabled():
        raise ValueError("PROJ network must be disabled")
    group = TransformerGroup(CRS.from_epsg(4326), CRS.from_epsg(5070),
                             always_xy=True, allow_ballpark=False,
                             area_of_interest=AreaOfInterest(*acquisition_bounds))
    if not group.best_available or not group.transformers:
        raise ValueError("No qualified regional mask operation")
    t = group.transformers[0]
    if not 0 <= t.accuracy <= 5:
        raise ValueError("Regional mask operation accuracy unknown or over 5 m")
    def project(g):
        return transform(lambda x,y,z=None: t.transform(x,y,errcheck=True),
                         segmentize(g, 0.001))
    county = project(geom)
    buffered = county.buffer(BUFFER_M)
    acquired = project(box(*acquisition_bounds))
    # Confirm the screening mask fits comfortably within the acquired envelope.
    # 10 m is a pilot numerical margin, not a certified uncertainty bound.
    if not acquired.covers(buffered.buffer(10)):
        raise ValueError("Regional buffer not contained in acquisition envelope")
    return county, buffered, {
        "sourceCRS": "EPSG:4326", "maskCRS": "EPSG:5070",
        "operation": t.description, "pipeline": t.definition,
        "nominalOperationAccuracyM": t.accuracy,
        "pyprojVersion": __version__, "projVersion": proj_version_str,
        "boundaryDensificationDegrees": 0.001,
        "regionalBufferM": BUFFER_M, "engineeringValidated": False}


def classify(rings, county, buffered):
    try:
        g = topology.native_polygon(rings)
    except ValueError:
        # The bbox is only an upper screening envelope, not repaired geometry.
        # Acquisition validates finite closed rings first; fail on malformed data.
        pts = [p for ring in rings for p in ring]
        if not pts or any(len(p)!=2 or not all(math.isfinite(v) for v in p) for p in pts):
            raise ValueError("Cannot bound quarantined geometry")
        xs, ys = zip(*pts)
        bounds = box(min(xs), min(ys), max(xs), max(ys))
        return {"status": "quarantined", "mayIntersectCounty": bounds.intersects(county),
                "mayIntersectBuffer": bounds.intersects(buffered)}
    a = g.intersection(county).area
    b = g.intersection(buffered).area
    if not 0 <= a <= b + 1e-6 or b > g.area + 1e-6:
        raise ValueError("Inconsistent intersection areas")
    return {"status": "valid", "countyAreaM2": a, "bufferAreaM2": b,
            "touchesCounty": g.intersects(county), "touchesBuffer": g.intersects(buffered)}


def run(root, report, expected_boundary_hash):
    if report["edition"] != "2018–2025" or report["query"].get("geometryType") != "esriGeometryEnvelope":
        raise ValueError("Use current buffered acquisition only")
    audited = topology.audit(root,report)
    bounds = [float(v) for v in report["query"]["geometry"].split(",")]
    if len(bounds)!=4 or not all(math.isfinite(v) for v in bounds) or not (
            -101<bounds[0]<bounds[2]<-99 and 37<bounds[1]<bounds[3]<39):
        raise ValueError("Invalid acquisition bounds")
    doc, digest = history.fetch(history.CENSUS, {"where":"GEOID = '20069'",
          "outFields":"GEOID,STATE,COUNTY,NAME","returnGeometry":"true",
          "outSR":"4326","f":"geojson"})
    if digest != expected_boundary_hash:
        raise ValueError("Census mask response differs from acquisition probe")
    network.set_network_enabled(False)
    county, buffered, provenance = boundary_mask(doc,bounds)
    counts = dict(valid=0, positiveCounty=0, positiveBuffer=0, boundaryTouchOnlyCounty=0,
                  outsideBuffer=0, additionalNonAttributedPositiveCounty=0,
                  quarantined=0, quarantineMayIntersectCounty=0, quarantineMayIntersectBuffer=0)
    areas_c, areas_b, quarantine_ids = [], [], []
    for entry in report["files"]:
        if not entry["file"].startswith("page-"):
            continue
        page = topology.verify_file(root,entry)
        for f in page["features"]:
            r = classify(f["geometry"]["rings"],county,buffered)
            if r["status"] == "quarantined":
                counts["quarantined"] += 1
                counts["quarantineMayIntersectCounty"] += r["mayIntersectCounty"]
                counts["quarantineMayIntersectBuffer"] += r["mayIntersectBuffer"]
                quarantine_ids.append({"objectid":f["attributes"]["objectid"],**r})
                continue
            counts["valid"] += 1
            a,b = r["countyAreaM2"],r["bufferAreaM2"]
            counts["positiveCounty"] += a>0
            counts["positiveBuffer"] += b>0
            counts["boundaryTouchOnlyCounty"] += a==0 and r["touchesCounty"]
            counts["outsideBuffer"] += not r["touchesBuffer"]
            attrs = f["attributes"]
            counts["additionalNonAttributedPositiveCounty"] += (
                a>0 and (attrs["statefips"],attrs["cntyfips"]) != ("20","069"))
            areas_c.append(a)
            areas_b.append(b)
    if counts["valid"] != audited["validTopologyCount"] or counts["quarantined"] != audited["invalidTopologyCount"]:
        raise ValueError("Audit reconciliation mismatch")
    return {"edition":report["edition"],"source":report["source"],
            "countyBoundarySHA256":digest,"maskProvenance":provenance,
            "countyMaskAreaM2":county.area,"bufferMaskAreaM2":buffered.area,
            "counts":counts,"sumClippedCountyAreaM2":math.fsum(areas_c),
            "sumClippedBufferAreaM2":math.fsum(areas_b),
            "areasAreSumsNotUnionOrCoverage":True,
            "quarantine":quarantine_ids,"countyCoverageVerified":False,
            "engineeringValidated":False,"geometryRepaired":False,
            "status":"regional-mask-intersection-audit-only"}


class Tests(unittest.TestCase):
    def setUp(self):
        self.county=box(0,0,10,10)
        self.buffer=box(-2,-2,12,12)

    def ring(self,x0,y0,x1,y1):
        return [[x0,y0],[x0,y1],[x1,y1],[x1,y0],[x0,y0]]

    def test_crossing(self):
        r=classify([self.ring(8,2,14,6)],self.county,self.buffer)
        self.assertEqual(r["countyAreaM2"],8)
        self.assertEqual(r["bufferAreaM2"],16)

    def test_touch_is_not_positive_area(self):
        r=classify([self.ring(10,2,12,6)],self.county,self.buffer)
        self.assertEqual(r["countyAreaM2"],0)
        self.assertTrue(r["touchesCounty"])

    def test_hole_preserved(self):
        r=classify([self.ring(0,0,10,10),list(reversed(self.ring(2,2,8,8)))],
                   self.county,self.buffer)
        self.assertEqual(r["countyAreaM2"],64)

    def test_invalid_not_repaired(self):
        r=classify([[[5,5],[15,15],[5,15],[15,5],[5,5]]],self.county,self.buffer)
        self.assertEqual(r["status"],"quarantined")
        self.assertTrue(r["mayIntersectCounty"])
        self.assertNotIn("countyAreaM2",r)

    def test_outside_invalid_envelope(self):
        r=classify([[[20,20],[30,30],[20,30],[30,20],[20,20]]],self.county,self.buffer)
        self.assertFalse(r["mayIntersectBuffer"])


if __name__ == "__main__":
    import sys
    if sys.argv[1:]==["--test"]:
        unittest.main(argv=[sys.argv[0]],verbosity=2)
    else:
        p=argparse.ArgumentParser()
        p.add_argument("root",type=Path)
        p.add_argument("report",type=Path)
        p.add_argument("probe",type=Path)
        a=p.parse_args()
        print(json.dumps(run(a.root,json.loads(a.report.read_text()),
                         json.loads(a.probe.read_text())["countyBoundarySHA256"]),
                         indent=2,allow_nan=False))
