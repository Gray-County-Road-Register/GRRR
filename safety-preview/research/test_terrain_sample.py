import unittest
import copy
import json
import importlib
import os
import sys
from pathlib import Path
import tempfile
from unittest.mock import Mock

from terrain_sample import (CAP, CENTRAL, PROJECT, choose, select_nodes, majority,
                            verified_path, POSITIONS)
from test_rotation import window
from terrain_sample import station_check, KINDS, YEARS, CATALOG, PINS, ROOT
from late_harvest import bounds, calculate

sys.path.insert(0,os.environ.get("PROGRESS_DIR",str(ROOT.parent)))
progress = importlib.import_module("crop-progress-pilot")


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

    def test_station_sensitivity_requires_same_arm_pair_direction_and_year(self):
        kind = "middleHigher"
        keys = [(1,0,2)]
        others = {d:{keys[0]:(None,kind)} for d in (125,175)}
        w = {(y,0):window(y,80 if y==2025 else 0) for y in YEARS}
        extra = {(d,y,0):copy.deepcopy(w[y,0]) for d in others for y in YEARS}
        def check():
            return station_check([kind],keys,others,w,extra)
        self.assertEqual(check()["stressWith2025CornAll"],1)
        extra[125,2024,0],extra[125,2025,0] = extra[125,2025,0],extra[125,2024,0]
        self.assertEqual(check()["changedAllStations"],0)
        self.assertEqual(check()["stressAtBase"],1)
        extra[125,2025,0]["unknown"]=1
        self.assertEqual(check()["missingAlternates"],1)
        others[175]={}
        self.assertEqual(check()["higherAtBoth"],0)
        with self.assertRaises(ValueError):
            station_check([kind],keys,{},w,extra)

    def test_rotation_guard_can_be_unreachable_in_small_windows(self):
        a = dict(window(2016,0),centers=9,classCounts={24:9})
        b = dict(window(2017,100),centers=9,classCounts={1:9})
        from corners import switch
        self.assertTrue(switch(a,b))
        self.assertFalse(switch(a,b,True))

    def test_static_tile_inventory_and_mass_balance(self):
        ref=json.loads((ROOT/"terrain-sample-reference.json").read_text())
        self.assertEqual(ref["catalog"],CATALOG)
        self.assertFalse(ref["crashJoin"])
        self.assertIsNone(ref["clearance"])
        tiles=ref["tiles"]
        self.assertEqual(set(tiles),{"center",*POSITIONS})
        self.assertEqual(tiles["center"]["source"]["sha256"],CENTRAL["sha256"])
        self.assertEqual(len({row["source"]["sha256"] for row in tiles.values()}),5)
        years={int(y):v["manifest"] for b in PINS["archives"] for y,v in b["years"].items()}
        self.assertEqual(ref["rasterManifests"],[years[y] for y in YEARS])
        for t in tiles.values():
            g=t["geometry"]
            self.assertEqual(sum(t["patterns"].values()),g["armPairs"]-g["excludedGeometry"])
            self.assertLessEqual(g["representedNodes"],g["selectedNodes"])
            self.assertEqual(t["datum"]["status"],"blocked")
        larger=ref["metrics"]["all"]
        self.assertEqual(larger["nodes"],sum(t["geometry"]["representedNodes"] for t in tiles.values()))
        for k in KINDS:
            self.assertEqual(larger["byProfile"][k]["corners"],
                             sum(t["patterns"].get(k,0) for t in tiles.values()))
        for group in ref["metrics"].values():
            self.assertEqual(group["corners"],sum(t["corners"] for t in group["byProfile"].values()))
            for k,v in group["byProfile"].items():
                self.assertEqual(v["corners"]*5,v["completePairs"]+v["missingPairs"])
                self.assertLessEqual(v["corners"],larger["byProfile"][k]["corners"])
                self.assertLessEqual(group["onePixel"][k]["changedPairs"],v["changedPairs"])
                for y in ("2024","2025"):
                    row = group["corn"][y][k]
                    self.assertLessEqual(row["afterOnePixel"],row["atLeastHalfCorn"])
                    self.assertLessEqual(row["atLeastHalfCorn"]+row["missing"],v["corners"])

    def test_late_harvest_is_a_bound_and_requires_correct_series(self):
        data=calculate(progress)
        self.assertEqual([(r["minDays"],r["maxDays"],r["harvestGapDays"]) for r in data["bounds"]],
                         [(64,76,7),(64,125,56)])
        rows=json.loads((ROOT/"season-reference.json").read_text())["evidence"]
        for change in (dict(percent=49),dict(crop="sorghum"),dict(stage="silking"),
                       dict(geography="US-KS"),dict(cropYear=2024)):
            bad = dict(data["observation"][0],**change)
            with self.assertRaises(ValueError):
                bounds(rows,[bad],progress.load_evidence(),2025)

    def test_station_reference_reconciles_with_original_and_resolution_groups(self):
        ref=json.loads((ROOT/"terrain-sample-reference.json").read_text())
        data=ref["stationCheck"]
        all_sites=ref["metrics"]["all"]
        base=all_sites["byProfile"]["middleHigher"]
        stress=all_sites["onePixel"]["middleHigher"]
        self.assertEqual(data["baseHigher"],base["corners"])
        self.assertEqual(data["changedAtBase"],base["cornersWithChange"])
        self.assertEqual(data["stressAtBase"],stress["cornersWithChange"])
        self.assertEqual(data["coarsePairs"]+data["finePairs"],base["completePairs"])
        self.assertEqual(data["signalPairs30m"]+data["signalPairs10m"],base["changedPairs"])
        self.assertEqual(data["robustPairs30m"]+data["robustPairs10m"],stress["changedPairs"])
        self.assertLessEqual(data["coarseTooFewForLow"],data["coarsePairs"])
        self.assertLessEqual(data["higherAtBoth"],data["geometryAtBoth"])
        self.assertLessEqual(data["changedAllStations"],min(data["higherAtBoth"],data["changedAtBase"]))
        self.assertLessEqual(data["stressAllStations"],data["changedAllStations"])
        self.assertEqual(data["missingAlternates"],0)
