"""Regional CSB county/buffer clipping audit; not engineering geometry.

CSB is already NAD83 Albers (5070). Retain native source polygons. Project
only the Census regional mask with an explicit non-ballpark operation.
Invalid rings remain quarantined; their envelopes flag possible omissions.
No repaired or clipped polygon becomes a surveyed road-edge obstruction.
"""
import argparse
import importlib
import hashlib
import json
import math
import unittest
from pathlib import Path

from pyproj import CRS, network, datadir, __version__, proj_version_str
from pyproj.transformer import TransformerGroup, AreaOfInterest
from shapely import segmentize, union_all, geos_version_string
from shapely.geometry import shape, box, Polygon
from shapely.ops import transform

topology = importlib.import_module("csb-topology")
history = importlib.import_module("csb-history-probe")
BUFFER_M = 1000  # provisional regional context only, not a design setback
MASK_GRID = "us_noaa_kshpgn.tif"
MASK_GRID_BYTES = 6569
MASK_GRID_SHA256 = "3432226d84cb4a4d50ef845c7421383114d17e8c7cc8d1fe10956b8a793b535b"
stage = importlib.import_module("stage-nadcon")


def grid_inventory(doc):
    rows = [f["properties"] for f in doc["features"]
            if f["properties"].get("name") == MASK_GRID]
    if len(rows) != 1:
        raise ValueError("Missing or duplicate Kansas grid")
    p = rows[0]
    size, sha = p.get("file_size"), p.get("sha256sum")
    if (type(size) is not int or not 0 < size <= 8 * 1024**2
            or not isinstance(sha, str) or not stage.re.fullmatch("[0-9a-f]{64}", sha)
            or p.get("url") != stage.BASE + MASK_GRID):
        raise ValueError("Invalid Kansas grid metadata")
    if size != MASK_GRID_BYTES or sha != MASK_GRID_SHA256:
        raise ValueError("Kansas grid revision differs from observed pinned revision")
    return {"name": MASK_GRID, "bytes": size, "sha256": sha,
            "url": stage.BASE + MASK_GRID,
            "license": "public domain; PROJ-data copyright_and_licenses.csv"}


def stage_mask_grid(directory):
    # Fixed object, no redirects, bounded sizes, no runtime network grid lookup.
    raw = stage.fetch("files.geojson", 16 * 1024**2)
    row = grid_inventory(json.loads(raw))
    from urllib.request import build_opener, Request
    with build_opener(stage.NoRedirect()).open(Request(row["url"],
            headers={"User-Agent": "GRRR-research/1", "Accept-Encoding": "identity"}),
            timeout=30) as response:
        data = response.read(row["bytes"] + 1)
    stage.validate_bytes(row, data)
    directory.mkdir(parents=True, exist_ok=False)
    (directory / MASK_GRID).write_bytes(data)
    datadir.append_data_dir(str(directory))
    return {"inventorySHA256": hashlib.sha256(raw).hexdigest(),
            "grid": row, "status": "transfer-verified-pinned-revision"}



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
        missing = sorted({g.short_name for op in group.unavailable_operations for g in op.grids if not g.available})
        raise ValueError("No qualified regional mask operation; missing grids: " + ", ".join(missing))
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


def classify(rings, county, buffered, coverage=None):
    # Optional collection of positive-area clips for the regional union audit.
    # No repaired geometry or source replacement is produced.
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
        if coverage is not None:
            for label, mask in (("county", county), ("buffer", buffered)):
                clip = bounds.intersection(mask)
                if clip.area > 0:
                    coverage[label]["quarantine"].append(clip)
        return {"status": "quarantined", "mayIntersectCounty": bounds.intersects(county),
                "mayIntersectBuffer": bounds.intersects(buffered)}
    gc, gb = g.intersection(county), g.intersection(buffered)
    a, b = gc.area, gb.area
    if coverage is not None:
        for label, clip in (("county", gc), ("buffer", gb)):
            if clip.area > 0:
                coverage[label]["valid"].append(clip)
    if not 0 <= a <= b + 1e-6 or b > g.area + 1e-6:
        raise ValueError("Inconsistent intersection areas")
    return {"status": "valid", "countyAreaM2": a, "bufferAreaM2": b,
            "touchesCounty": g.intersects(county), "touchesBuffer": g.intersects(buffered)}


def coverage_metrics(mask, clips):
    """Area accounting for model polygons, not physical crop coverage.

    Sum-minus-union is excess multiplicity, not the footprint of overlaps.
    Invalid envelopes are a potential omitted modeled area only; not a
    positional uncertainty interval or bound on actual agricultural land.
    """
    total = math.fsum(g.area for g in clips["valid"])
    valid = union_all(clips["valid"])
    envelopes = union_all(clips["quarantine"])
    extra = envelopes.difference(valid)
    area, union, q, outside = mask.area, valid.area, envelopes.area, extra.area
    tolerance = max(1e-6, area * 1e-9)
    if not all(math.isfinite(v) and v >= 0 for v in (total, area, union, q, outside)):
        raise ValueError("Nonfinite or negative coverage area")
    if area <= 0 or union > min(total, area) + tolerance or q > area + tolerance or outside > min(q, area-union) + tolerance:
        raise ValueError("Inconsistent model union accounting")
    if not valid.is_valid or not envelopes.is_valid or not extra.is_valid:
        raise ValueError("Invalid derived coverage geometry")
    return {"maskAreaM2": area, "sumValidClipsM2": total,
            "validModelUnionM2": union,
            "excessMultiplicityAreaM2": max(0., total-union),
            "notInValidModelUnionM2": max(0., area-union),
            "quarantineEnvelopeUnionM2": q,
            "quarantineEnvelopeOutsideValidUnionM2": outside,
            "outsideBothModelUnionAndQuarantineEnvelopesM2": max(0., area-union-outside),
            "validModelUnionFraction": min(1., union/area),
            "actualCropCoverageVerified": False}


def run(root, report, expected_boundary_hash, grid_dir):
    if report["edition"] != "2018–2025" or report["query"].get("geometryType") != "esriGeometryEnvelope":
        raise ValueError("Use current buffered acquisition only")
    audited = topology.audit(root,report)
    if not CRS.from_wkt(report["nativeSpatialReference"]["wkt"]).equals(CRS.from_epsg(5070), ignore_axis_order=True):
        raise ValueError("Native CSB CRS does not equal regional mask CRS")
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
    grid_evidence = stage_mask_grid(grid_dir)
    county, buffered, provenance = boundary_mask(doc,bounds)
    provenance["gridEvidence"] = grid_evidence
    counts = dict(valid=0, positiveCounty=0, positiveBuffer=0, boundaryTouchOnlyCounty=0,
                  outsideBuffer=0, additionalNonAttributedPositiveCounty=0,
                  quarantined=0, quarantineMayIntersectCounty=0, quarantineMayIntersectBuffer=0)
    areas_c, areas_b, quarantine_ids = [], [], []
    coverage = {label: {"valid": [], "quarantine": []} for label in ("county", "buffer")}
    for entry in report["files"]:
        if not entry["file"].startswith("page-"):
            continue
        page = topology.verify_file(root,entry)
        for f in page["features"]:
            r = classify(f["geometry"]["rings"],county,buffered,coverage)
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
            "modelCoverageAccounting": {
                "county": coverage_metrics(county, coverage["county"]),
                "buffer": coverage_metrics(buffered, coverage["buffer"]),
                "geosVersion": geos_version_string,
                "interpretation": "CSB model union, not observed crop coverage; excess multiplicity is not overlap footprint; quarantine envelopes are not repaired geometry"
            },
            "quarantine":quarantine_ids,"countyCoverageVerified":False,
            "engineeringValidated":False,"geometryRepaired":False,
            "status":"regional-mask-intersection-audit-only"}


class Tests(unittest.TestCase):
    def setUp(self):
        self.county=box(0,0,10,10)
        self.buffer=box(-2,-2,12,12)

    def ring(self,x0,y0,x1,y1):
        return [[x0,y0],[x0,y1],[x1,y1],[x1,y0],[x0,y0]]

    def test_grid_inventory_rejects_unapproved_or_duplicate(self):
        p = {"name": MASK_GRID, "file_size": MASK_GRID_BYTES,
             "sha256sum": MASK_GRID_SHA256, "url": stage.BASE+MASK_GRID}
        self.assertEqual(grid_inventory({"features":[{"properties":p}]})["bytes"],MASK_GRID_BYTES)
        for rows in ([],[p,p],[dict(p,url="https://example.org/grid")],
                     [dict(p,file_size=9*1024**2)], [dict(p,file_size=6568)],
                     [dict(p,sha256sum="a"*64)]):
            with self.assertRaises(ValueError):
                grid_inventory({"features":[{"properties":r} for r in rows]})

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

    def test_union_counts_overlap_only_once_and_quarantine_once(self):
        clips = {"valid":[box(0,0,6,10),box(4,0,8,10)],
                 "quarantine":[box(7,0,10,10),box(9,0,10,10)]}
        r = coverage_metrics(self.county, clips)
        self.assertEqual(r["sumValidClipsM2"],100)
        self.assertEqual(r["validModelUnionM2"],80)
        self.assertEqual(r["excessMultiplicityAreaM2"],20)
        self.assertEqual(r["quarantineEnvelopeUnionM2"],30)
        self.assertEqual(r["quarantineEnvelopeOutsideValidUnionM2"],20)
        self.assertEqual(r["outsideBothModelUnionAndQuarantineEnvelopesM2"],0)
        self.assertFalse(r["actualCropCoverageVerified"])

    def test_coverage_empty_and_hole(self):
        r = coverage_metrics(self.county, {"valid":[], "quarantine":[]})
        self.assertEqual(r["notInValidModelUnionM2"],100)
        self.assertEqual(r["outsideBothModelUnionAndQuarantineEnvelopesM2"],100)
        clips = {label: {"valid":[], "quarantine":[]} for label in ("county","buffer")}
        classify([self.ring(0,0,10,10),list(reversed(self.ring(2,2,8,8)))],
                 self.county,self.buffer,clips)
        r = coverage_metrics(self.county,clips["county"])
        self.assertEqual(r["validModelUnionM2"],64)
        self.assertEqual(r["notInValidModelUnionM2"],36)

    def test_quarantine_envelope_clipped_not_repaired(self):
        clips = {label: {"valid":[], "quarantine":[]} for label in ("county","buffer")}
        classify([[[5,5],[15,15],[5,15],[15,5],[5,5]]],self.county,self.buffer,clips)
        r = coverage_metrics(self.county,clips["county"])
        self.assertEqual(r["validModelUnionM2"],0)
        self.assertEqual(r["quarantineEnvelopeOutsideValidUnionM2"],25)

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
        p.add_argument("--grid-dir",required=True,type=Path)
        a=p.parse_args()
        print(json.dumps(run(a.root,json.loads(a.report.read_text()),
                         json.loads(a.probe.read_text())["countyBoundarySHA256"],a.grid_dir),
                         indent=2,allow_nan=False))
