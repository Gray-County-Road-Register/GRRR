"""Plan bounded, chunk-aligned native CDL county windows, without reading crop pixels.
Reuse the regional CSB mask operation. County center-in mask is analytical only.
"""
import hashlib
import importlib
import json
import math
import unittest
from pathlib import Path

from shapely.geometry import box
from rasterio.features import geometry_mask
from rasterio.transform import from_origin

history = importlib.import_module("cdl-mirror-history")
regional = importlib.import_module("csb-region-audit")
boundary = importlib.import_module("csb-history-probe")
TILE = 512
MAX_PIXELS = 50_000_000
MAX_TILES = 250


def plan_tiles(county, buffered, grid):
    if (county.is_empty or buffered.is_empty or not county.is_valid
            or not buffered.is_valid or not buffered.covers(county)):
        raise ValueError("Invalid regional masks")
    x0,y0,res,width,height,_=grid
    x1,y1,x2,y2=buffered.bounds
    c0=math.floor((x1-x0)/res)
    c1=math.ceil((x2-x0)/res)
    r0=math.floor((y0-y2)/res)
    r1=math.ceil((y0-y1)/res)
    if not (0<=c0<c1<=width and 0<=r0<r1<=height):
        raise ValueError("Mask outside native raster grid")
    if (r1-r0)*(c1-c0)>MAX_PIXELS:
        raise ValueError("Regional envelope exceeds pixel budget")
    tiles=[]
    for rr in range(r0//TILE*TILE,r1,TILE):
        for cc in range(c0//TILE*TILE,c1,TILE):
            a,b=max(rr,r0),min(rr+TILE,r1)
            c,d=max(cc,c0),min(cc+TILE,c1)
            bounds=(x0+c*res,y0-b*res,x0+d*res,y0-a*res)
            if not buffered.intersects(box(*bounds)):
                continue
            transform=from_origin(bounds[0],bounds[3],res,res)
            size=(b-a,d-c)
            cm=geometry_mask([county],out_shape=size,transform=transform,invert=True)
            bm=geometry_mask([buffered],out_shape=size,transform=transform,invert=True)
            if (cm & ~bm).any():
                raise ValueError("County mask not contained in buffered pixel mask")
            if not bm.any():
                continue
            tiles.append({"window":[a,b,c,d],"bounds":list(bounds),
                          "readPixels":size[0]*size[1],
                          "countyCenterPixels":int(cm.sum()),
                          "bufferCenterPixels":int(bm.sum()),
                          "countyMaskSHA256":hashlib.sha256(cm.tobytes(order="C")).hexdigest(),
                          "bufferMaskSHA256":hashlib.sha256(bm.tobytes(order="C")).hexdigest()})
    if not 0<len(tiles)<=MAX_TILES:
        raise ValueError("Tile count exceeds budget")
    total=sum(t["readPixels"] for t in tiles)
    county_n=sum(t["countyCenterPixels"] for t in tiles)
    buffer_n=sum(t["bufferCenterPixels"] for t in tiles)
    if not 0<county_n<=buffer_n<=total<=MAX_PIXELS:
        raise ValueError("Mask counts do not reconcile")
    return {"resolutionM":res,"envelopeWindow":[r0,r1,c0,c1],"tiles":tiles,
            "tileCount":len(tiles),"readPixels":total,
            "countyCenterPixels":county_n,"bufferCenterPixels":buffer_n,
            "countyCenterPixelAreaM2":county_n*res*res,
            "bufferCenterPixelAreaM2":buffer_n*res*res,
            "countyCoverageVerified":False,"rasterPixelsRead":0}


def run(grid_dir):
    from pyproj import network
    network.set_network_enabled(False)
    doc,digest=boundary.fetch(boundary.CENSUS,{"where":"GEOID = '20069'",
        "outFields":"GEOID,STATE,COUNTY,NAME","returnGeometry":"true",
        "outSR":"4326","f":"geojson"})
    envelope=boundary.envelope(doc)
    evidence=regional.stage_mask_grid(grid_dir)
    county,buffered,provenance=regional.boundary_mask(doc,envelope)
    pins=json.loads(Path(__file__).with_name("cdl-mirror-pins.json").read_text())
    plans={res:plan_tiles(county,buffered,grid) for res,grid in history.GRIDS.items()}
    for row in pins["years"]:
        source=row["publisherClaim"]
        h,w=source["source_shape"]
        r,c=source["placement_offset"]
        p=plans[row["group"]]
        a,b,x,y=p["envelopeWindow"]
        if not (r<=a<b<=r+h and c<=x<y<=c+w):
            raise ValueError("County envelope outside claimed source extent")
    return {"status":"native-grid-tile-plan-only","countyBoundarySHA256":digest,
            "maskOperation":provenance,"gridEvidence":evidence,
            "countyMaskAreaM2":county.area,"bufferMaskAreaM2":buffered.area,
            "maskRule":"pixel center in polygon; not exact boundary area",
            "plans":plans,"sourceExtentClaimsContainEnvelope":True,
            "sourceRevisionVerified":False,"engineeringValidated":False}


class Tests(unittest.TestCase):
    def test_exact_rectangle_and_counts(self):
        p=plan_tiles(box(10,10,30,30),box(0,0,40,40),(0,40,10,4,4,1))
        self.assertEqual((p["readPixels"],p["countyCenterPixels"],p["bufferCenterPixels"]),(16,4,16))
        self.assertFalse(p["countyCoverageVerified"])
    def test_chunk_split_no_overlap(self):
        p=plan_tiles(box(5100,10,5140,30),box(5090,0,5150,40),(0,40,10,600,4,1))
        self.assertEqual(p["tileCount"],2)
        self.assertEqual(p["readPixels"],24)
        self.assertEqual(p["countyCenterPixels"],8)
        self.assertEqual(p["tiles"][0]["window"][3],p["tiles"][1]["window"][2])
    def test_hole_not_counted(self):
        g=box(0,0,40,40).difference(box(10,10,30,30))
        p=plan_tiles(g,box(0,0,40,40),(0,40,10,4,4,1))
        self.assertEqual(p["countyCenterPixels"],12)
    def test_reject_outside_and_non_nested(self):
        with self.assertRaises(ValueError):
            plan_tiles(box(0,0,10,10),box(-10,-10,20,20),(0,40,10,4,4,1))
        with self.assertRaises(ValueError):
            plan_tiles(box(0,0,20,20),box(0,0,10,10),(0,40,10,4,4,1))


if __name__=="__main__":
    import sys
    if sys.argv[1:]==["--test"]:
        unittest.main(argv=[sys.argv[0]],verbosity=2)
    elif len(sys.argv)==3 and sys.argv[1]=="--plan":
        print(json.dumps(run(Path(sys.argv[2])),indent=2,allow_nan=False))
    else:
        raise SystemExit("Use --test or --plan GRID_DIR")
