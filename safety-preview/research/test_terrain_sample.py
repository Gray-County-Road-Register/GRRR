import unittest
from pathlib import Path
import tempfile
from unittest.mock import Mock

from terrain_sample import (CAP, CENTRAL, PROJECT, choose, select_nodes, majority,
                            verified_path, POSITIONS)
from test_rotation import window


class TerrainSample(unittest.TestCase):
    def test_preselects_same_project_and_rejects_caps_or_duplicate_ids(self):
        bounds = [-100.8,37.4,-100.2,37.9]
        rows = []
        for name,(u,v) in {"center":(.5,.5),**POSITIONS}.items():
            x,y = bounds[0]+.6*u,bounds[1]+.5*v
            rows.append(dict(sourceId=CENTRAL["sourceId"] if name=="center" else name,
                             downloadURL=CENTRAL["url"] if name=="center" else
                             f"https://example.invalid/Projects/{PROJECT}/{name}_{PROJECT}.tif",
                             bounds=[x-.01,y-.01,x+.01,y+.01],sizeInBytes=CENTRAL["bytes"]))
        cat = dict(countyFips="20069",countyBoundary=dict(bounds=bounds),
                   total=len(rows),products=rows[::-1])
        self.assertEqual(choose(cat)["east"]["sourceId"],"east")
        rows[1]["sizeInBytes"]=CAP+1
        with self.assertRaises(ValueError):
            choose(cat)
        rows[1]["sizeInBytes"]=CAP
        rows[1]["sourceId"]="south"
        with self.assertRaises(ValueError):
            choose(cat)

    def test_boundary_exclusions_and_no_repeated_site(self):
        nodes = [dict(grade="unverified",legs=[1,2,3]) for i in range(4)]
        nodes[2]["grade"]="conflicting_elevation_codes"
        xy=[(300,300),(300,299),(400,400),(701,500)]
        seen=set()
        self.assertEqual(select_nodes(xy,nodes,(0,0,1000,1000),seen),[0])
        with self.assertRaises(ValueError):
            select_nodes(xy,nodes,(0,0,1000,1000),seen)

    def test_reused_asset_receives_full_digest_check(self):
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder)/"east.tif").write_bytes(b"abc")
            p=dict(sizeInBytes=3,downloadURL="ignored",sourceId="id")
            reader=Mock()
            _,src = verified_path(Path(folder),"east",p,reader,None)
            (Path(folder)/"east.tif").write_bytes(b"xyz")
            with self.assertRaises(ValueError):
                verified_path(Path(folder),"east",p,reader,{"east":{"source":src}})
            reader.fetch_asset.assert_not_called()

    def test_corn_only_and_one_pixel_sensitivity(self):
        values=[window(2024,0,100),window(2024,50),window(2024,51),window(2024,90)]
        values[-1]["unknown"]=1
        out=majority(["middleHigher"]*4,{(2024,i):v for i,v in enumerate(values)},2024)
        self.assertEqual(out["middleHigher"],dict(atLeastHalfCorn=2,afterOnePixel=1,missing=1))
