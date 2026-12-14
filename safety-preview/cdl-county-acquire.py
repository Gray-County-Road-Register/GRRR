"""Acquire a bounded county-year candidate from a pinned public CDL mirror.

Preserve native raw pixels outside Pages; report unknown classes separately.
This is regional classification, not independently verified USDA identity,
historical crop presence, observed height, or engineering obstruction geometry.
"""
import argparse
import hashlib
import importlib
import json
import unittest
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from rasterio.features import geometry_mask
from rasterio.transform import from_origin

planner=importlib.import_module("cdl-county-plan")
history=importlib.import_module("cdl-mirror-history")
EXPECTED_BOUNDARY="ec462c70554384a641eb30d8fda7c5c595c86e9be86ff35fb7df2ebe9298f196"
EXPECTED_COUNTS={"30m":(20,2942784,2501651,2723145),
                 "10m":(115,26329276,22514695,24508305)}


def sha(data):
    return hashlib.sha256(data.tobytes(order="C")).hexdigest()


def tally(data,mask):
    if (data.dtype!=np.uint8 or data.ndim!=2 or mask.dtype!=np.bool_
        or mask.shape!=data.shape):
        raise ValueError("Invalid raw tile or mask")
    return np.bincount(data[mask],minlength=256).astype(np.int64)


def account(counts,expected):
    if counts.shape!=(256,) or np.any(counts<0) or int(counts.sum())!=expected:
        raise ValueError("Raster mask accounting failed")
    unknown=int(counts[0]+counts[81])
    return {"selectedPixels":expected,"classifiedPixels":expected-unknown,
            "backgroundPixels":int(counts[0]),"cloudNoDataPixels":int(counts[81]),
            "unknownPixels":unknown,
            "classifiedFraction":(expected-unknown)/expected if expected else None,
            "rawClassCounts":{str(i):int(v) for i,v in enumerate(counts) if v}}


def checked_masks(tile,county,buffered,res):
    a,b,c,d=tile["window"]
    x0,y0,x1,y1=tile["bounds"]
    t=from_origin(x0,y1,res,res)
    cm=geometry_mask([county],out_shape=(b-a,d-c),transform=t,invert=True)
    bm=geometry_mask([buffered],out_shape=cm.shape,transform=t,invert=True)
    if ((cm & ~bm).any() or sha(cm)!=tile["countyMaskSHA256"]
        or sha(bm)!=tile["bufferMaskSHA256"]
        or int(cm.sum())!=tile["countyCenterPixels"]
        or int(bm.sum())!=tile["bufferCenterPixels"]):
        raise ValueError("Reconstructed tile mask differs from plan")
    return cm,bm


def acquire(year,out):
    import icechunk
    import zarr
    from pyproj import CRS,network
    if year not in (2023,2025):
        raise ValueError("First acquisition limited to representative native-resolution years")
    out.mkdir(parents=True,exist_ok=False)
    network.set_network_enabled(False)
    doc,boundary_hash=planner.boundary.fetch(planner.boundary.CENSUS,
        {"where":"GEOID = '20069'","outFields":"GEOID,STATE,COUNTY,NAME",
         "returnGeometry":"true","outSR":"4326","f":"geojson"})
    if boundary_hash!=EXPECTED_BOUNDARY:
        raise ValueError("County boundary revision changed; review before acquisition")
    grid_evidence=planner.regional.stage_mask_grid(out.parent/(out.name+"-grid"))
    county,buffered,operation=planner.regional.boundary_mask(doc,planner.boundary.envelope(doc))
    group="30m" if year==2023 else "10m"
    grid=history.GRIDS[group]
    x0,y0,res,w,h,n=grid
    plan=planner.plan_tiles(county,buffered,grid)
    counts=tuple(plan[k] for k in ("tileCount","readPixels","countyCenterPixels","bufferCenterPixels"))
    if counts!=EXPECTED_COUNTS[group]:
        raise ValueError("County plan count changed; review before acquisition")
    pins=json.loads(Path(__file__).with_name("cdl-mirror-pins.json").read_text())
    pin=next(row for row in pins["years"] if row["year"]==year)
    if pin["group"]!=group or pin["nativeResolutionM"]!=res:
        raise ValueError("Pinned native resolution mismatch")
    storage=icechunk.s3_storage(bucket="chill",
        prefix="usda-cropland-data-layer/v0.1.0.icechunk",
        endpoint_url="https://data.source.coop",region="us-east-1",
        anonymous=True,force_path_style=True)
    repo=icechunk.Repository.open(storage)
    snap=repo.lookup_tag(pin["tag"])
    if str(snap)!=pin["snapshot"]:
        raise ValueError("Pinned snapshot changed")
    session=repo.readonly_session(snapshot_id=snap)
    g=zarr.open_group(session.store,path=group,mode="r")
    sr=g["spatial_ref"].attrs
    if (g.attrs.get("crs")!="EPSG:5070"
        or CRS.from_wkt(sr["spatial_ref"]).to_epsg()!=5070
        or tuple(map(float,sr["GeoTransform"].split()))!=(x0,res,0.,y0,0.,-res)):
        raise ValueError("Mirror grid mismatch")
    a=g["crop_type"]
    years=np.asarray(g["year"][:])
    index=np.flatnonzero(years==year)
    if a.shape!=(n,h,w) or a.dtype!=np.dtype("uint8") or years.shape!=(n,) or len(index)!=1:
        raise ValueError("Unexpected raster or year axis")
    claim=history.validate_claim(dict(g.attrs),year,group)
    if claim!=pin["publisherClaim"]:
        raise ValueError("Publisher source claim differs from pin")
    sh,sw=claim["source_shape"]
    sr,sc=claim["placement_offset"]
    er0,er1,ec0,ec1=plan["envelopeWindow"]
    if not (sr<=er0<er1<=sr+sh and sc<=ec0<ec1<=sc+sw):
        raise ValueError("Plan outside claimed source extent")
    if not (np.array_equal(g["x"][ec0:ec1],x0+(np.arange(ec0,ec1)+.5)*res)
        and np.array_equal(g["y"][er0:er1],y0-(np.arange(er0,er1)+.5)*res)):
        raise ValueError("Pixel centers differ from pinned lattice")
    totals={k:np.zeros(256,dtype=np.int64) for k in ("county","bufferIncludingCounty")}
    tiles=[]
    for tile in plan["tiles"]:
        r0,r1,c0,c1=tile["window"]
        data=np.asarray(a[int(index[0]),r0:r1,c0:c1])
        if data.dtype!=np.uint8 or data.shape!=(r1-r0,c1-c0):
            raise ValueError("Incomplete or unexpected tile")
        cm,bm=checked_masks(tile,county,buffered,res)
        tc,tb=tally(data,cm),tally(data,bm)
        totals["county"]+=tc
        totals["bufferIncludingCounty"]+=tb
        name=f"r{r0}_c{c0}.npz"
        path=out/name
        np.savez_compressed(path,pixels=data,countyMask=cm,bufferMask=bm)
        tiles.append({**tile,"file":name,"fileSHA256":hashlib.sha256(path.read_bytes()).hexdigest(),
                      "rawPixelSHA256":sha(data),"county":account(tc,int(cm.sum())),
                      "bufferIncludingCounty":account(tb,int(bm.sum()))})
    result={"status":"bounded-mirror-candidate-not-authoritative",
            "year":year,"source":pin,"countyBoundarySHA256":boundary_hash,
            "maskOperation":operation,"gridEvidence":grid_evidence,
            "retrievedAt":datetime.now(timezone.utc).isoformat(),
            "tileCount":len(tiles),"readPixels":sum(t["readPixels"] for t in tiles),
            "county":account(totals["county"],plan["countyCenterPixels"]),
            "bufferIncludingCounty":account(totals["bufferIncludingCounty"],plan["bufferCenterPixels"]),
            "countyPixelAreaM2":plan["countyCenterPixelAreaM2"],
            "countyVectorAreaM2":county.area,
            "bufferPixelAreaM2":plan["bufferCenterPixelAreaM2"],
            "bufferVectorAreaM2":buffered.area,
            "upstreamPixelIdentityVerified":False,"engineeringValidated":False,
            "cropHeightObserved":False,"tiles":tiles}
    if result["readPixels"]!=plan["readPixels"] or result["tileCount"]!=plan["tileCount"]:
        raise ValueError("Incomplete tile acquisition")
    (out/"manifest.json").write_text(json.dumps(result,indent=2,allow_nan=False)+"\n")
    return {k:v for k,v in result.items() if k!="tiles"}


class Tests(unittest.TestCase):
    def test_tally_unknown(self):
        d=np.array([[0,81],[1,4]],dtype="uint8")
        m=np.array([[True,True],[True,False]])
        r=account(tally(d,m),3)
        self.assertEqual((r["classifiedPixels"],r["unknownPixels"]),(1,2))
    def test_zero_selected(self):
        r=account(np.zeros(256,dtype=np.int64),0)
        self.assertIsNone(r["classifiedFraction"])
    def test_wrong_count(self):
        with self.assertRaises(ValueError):
            account(np.zeros(256,dtype=np.int64),1)
    def test_wrong_dtype(self):
        with self.assertRaises(ValueError):
            tally(np.ones((2,2),dtype=float),np.ones((2,2),dtype=bool))
    def test_mask_reconstruction(self):
        from shapely.geometry import box
        county,buffered=box(10,10,30,30),box(0,0,40,40)
        p=planner.plan_tiles(county,buffered,(0,40,10,4,4,1))
        tile=p["tiles"][0]
        cm,bm=checked_masks(tile,county,buffered,10)
        self.assertEqual((int(cm.sum()),int(bm.sum())),(4,16))
        with self.assertRaises(ValueError):
            checked_masks(dict(tile,countyMaskSHA256="wrong"),county,buffered,10)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--test",action="store_true")
    p.add_argument("--year",type=int)
    p.add_argument("--output",type=Path)
    args=p.parse_args()
    if args.test and args.year is None and args.output is None:
        unittest.main(argv=["cdl-county-acquire.py"],verbosity=2)
    elif not args.test and args.year and args.output:
        print(json.dumps(acquire(args.year,args.output),indent=2,allow_nan=False))
    else:
        p.error("Use --test or --year YEAR --output NEW_DIRECTORY")
