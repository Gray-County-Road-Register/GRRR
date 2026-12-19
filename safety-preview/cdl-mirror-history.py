"""Inventory all 18 native-resolution CDL mirror year tags without raster reads."""
import json
import re
import unittest
from pathlib import Path
from datetime import datetime, timezone

GRIDS={
    "30m":(-2417835.,3321225.,30.,160171,105432,18),
    "10m":(-2417815.,3321235.,10.,480509,316295,2)
}
BASE="https://www.nass.usda.gov/Research_and_Science/Cropland/Release/datasets/"


def plan():
    return [(y,"30m" if y<2024 else "10m") for y in range(2008,2026)]


def validate_claim(attrs,year,group):
    claim=attrs.get("source_files",{}).get(str(year))
    if not isinstance(claim,dict):
        raise ValueError("Missing year source claim")
    if (claim.get("source_url")!=f"{BASE}{year}_{group}_cdls.zip"
        or not isinstance(claim.get("zip_sha256"),str)
        or not re.fullmatch(r"[0-9a-f]{64}",claim["zip_sha256"])
        or type(claim.get("zip_size_bytes")) is not int
        or claim["zip_size_bytes"]<=0):
        raise ValueError("Unexpected upstream identity claim")
    shape,offset=claim.get("source_shape"),claim.get("placement_offset")
    if not all(isinstance(v,list) and len(v)==2 and all(type(i)is int for i in v)
               for v in (shape,offset)):
        raise ValueError("Malformed placement claim")
    _,_,_,w,h,_=GRIDS[group]
    if not (0<shape[0]<=h and 0<shape[1]<=w and
            0<=offset[0]<=h-shape[0] and 0<=offset[1]<=w-shape[1]):
        raise ValueError("Source footprint outside canonical grid")
    return {k:claim[k] for k in ("source_url","zip_sha256","zip_size_bytes",
                                "source_shape","placement_offset")}


def check_pins(report, pins):
    if report['years'] != pins.get('years'):
        raise ValueError('Mirror tag or claimed source revision differs from pinned inventory')


def inventory():
    import icechunk
    import zarr
    import numpy as np
    from pyproj import CRS
    storage=icechunk.s3_storage(bucket="chill",
        prefix="usda-cropland-data-layer/v0.1.0.icechunk",
        endpoint_url="https://data.source.coop",region="us-east-1",
        anonymous=True,force_path_style=True)
    repo=icechunk.Repository.open(storage)
    rows=[]
    for year,resolution in plan():
        tag=f"{resolution}-{year}"
        snap=repo.lookup_tag(tag)
        if not snap:
            raise ValueError(f"Missing snapshot: {tag}")
        session=repo.readonly_session(snapshot_id=snap)
        g=zarr.open_group(session.store,path=resolution,mode="r")
        x0,y0,res,w,h,n=GRIDS[resolution]
        sr=g["spatial_ref"].attrs
        if (g.attrs.get("crs")!="EPSG:5070"
            or CRS.from_wkt(sr["spatial_ref"]).to_epsg()!=5070
            or tuple(map(float,sr["GeoTransform"].split()))!=(x0,res,0.,y0,0.,-res)):
            raise ValueError(f"Unexpected grid: {tag}")
        a=g["crop_type"]
        if a.shape!=(n,h,w) or a.dtype!=np.dtype("uint8"):
            raise ValueError(f"Unexpected array: {tag}")
        years=np.asarray(g["year"][:])
        expected=np.arange(2008 if resolution=="30m" else 2024,2026)
        if not np.array_equal(years,expected):
            raise ValueError(f"Year axis mismatch: {tag}")
        claim=validate_claim(dict(g.attrs),year,resolution)
        rows.append({"year":year,"group":resolution,"tag":tag,"snapshot":str(snap),
                     "nativeResolutionM":res,"publisherClaim":claim})
    return {"status":"mirror-tag-metadata-only","retrievedAt":datetime.now(timezone.utc).isoformat(),
            "years":rows,"upstreamPixelIdentityVerified":False,"countyCoverageVerified":False,
            "rasterPixelsRead":0}


class Tests(unittest.TestCase):
    def test_plan(self):
        self.assertEqual([y for y,r in plan()],list(range(2008,2026)))
        self.assertEqual([r for y,r in plan()].count("10m"),2)
    def fixture(self,**changes):
        claim={"source_url":BASE+"2008_30m_cdls.zip","zip_sha256":"a"*64,
               "zip_size_bytes":42,"source_shape":[100,200],"placement_offset":[1,2]}
        claim.update(changes)
        return {"source_files":{"2008":claim}}
    def test_valid(self):
        self.assertEqual(validate_claim(self.fixture(),2008,"30m")["placement_offset"],[1,2])
    def test_changed_pin(self):
        check_pins({'years':[1]}, {'years':[1]})
        with self.assertRaises(ValueError):
            check_pins({'years':[2]}, {'years':[1]})
    def test_bad_claim(self):
        for changes in ({"zip_sha256":"bad"},{"source_shape":[999999,200]},
                        {"placement_offset":[-1,0]},{"source_url":"https://example.com/file"}):
            with self.assertRaises(ValueError):
                validate_claim(self.fixture(**changes),2008,"30m")
        with self.assertRaises(ValueError):
            validate_claim({},2008,"30m")


if __name__=="__main__":
    import sys
    if sys.argv[1:]==["--test"]:
        unittest.main(argv=[sys.argv[0]],verbosity=2)
    elif sys.argv[1:]==["--inventory"]:
        report = inventory()
        pins = json.loads(Path(__file__).with_name("cdl-mirror-pins.json").read_text())
        check_pins(report, pins)
        print(json.dumps(report,indent=2,allow_nan=False))
    else:
        raise SystemExit("Use --test or --inventory")
