"""Read back saved county-year candidate tiles against the separate regional plan.

Checks artifact integrity and internal reproducibility, not authoritative USDA
equivalence or independent technical review. Never publishes raw rasters.
"""
import argparse
import hashlib
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

import numpy as np

MAX_TILE_BYTES=2*1024**2
MAX_JSON_BYTES=4*1024**2
EXPECTED_BOUNDARY="ec462c70554384a641eb30d8fda7c5c595c86e9be86ff35fb7df2ebe9298f196"
EXPECTED_COUNTS={"30m":(20,2942784,2501651,2723145),
                 "10m":(115,26329276,22514695,24508305)}
KEYS=("window","bounds","readPixels","countyCenterPixels","bufferCenterPixels",
      "countyMaskSHA256","bufferMaskSHA256")


def sha(b):
    return hashlib.sha256(b).hexdigest()


def read_json(path):
    if not path.is_file() or not 0<path.stat().st_size<=MAX_JSON_BYTES:
        raise ValueError("Missing or oversized manifest")
    return json.loads(path.read_text())


def histogram(data,mask):
    values,counts=np.unique(data[mask],return_counts=True)
    return {str(int(v)):int(n) for v,n in zip(values,counts)}


def check_account(record,hist,n):
    unknown=hist.get("0",0)+hist.get("81",0)
    expected={"selectedPixels":n,"classifiedPixels":n-unknown,
              "backgroundPixels":hist.get("0",0),"cloudNoDataPixels":hist.get("81",0),
              "unknownPixels":unknown,"classifiedFraction":(n-unknown)/n if n else None,
              "rawClassCounts":hist}
    if sum(hist.values())!=n or record!=expected:
        raise ValueError("Class accounting mismatch")


def read_tile(path,tile):
    if not path.is_file() or path.is_symlink() or not 0<path.stat().st_size<=MAX_TILE_BYTES:
        raise ValueError("Missing or oversized tile")
    b=path.read_bytes()
    if sha(b)!=tile["fileSHA256"]:
        raise ValueError("Compressed file digest mismatch")
    # Inspect member sizes before NumPy loads arrays; no pickle or external files.
    with zipfile.ZipFile(path) as z:
        members=z.infolist()
        if (len(members)!=3 or {m.filename for m in members}!=
            {"pixels.npy","countyMask.npy","bufferMask.npy"} or
            any(m.file_size>512*512+4096 for m in members)):
            raise ValueError("Unexpected archive members")
    with np.load(path,allow_pickle=False) as z:
        data,cm,bm=(z[k] for k in ("pixels","countyMask","bufferMask"))
    r0,r1,c0,c1=tile["window"]
    shape=(r1-r0,c1-c0)
    if (not all(0<s<=512 for s in shape) or data.shape!=shape or
        cm.shape!=shape or bm.shape!=shape or data.dtype!=np.uint8 or
        cm.dtype!=np.bool_ or bm.dtype!=np.bool_ or np.any(cm & ~bm)):
        raise ValueError("Invalid tile shape, type or masks")
    for a,key in ((data,"rawPixelSHA256"),(cm,"countyMaskSHA256"),(bm,"bufferMaskSHA256")):
        if sha(a.tobytes(order="C"))!=tile[key]:
            raise ValueError("Raw array digest mismatch")
    if (data.size!=tile["readPixels"] or int(cm.sum())!=tile["countyCenterPixels"]
        or int(bm.sum())!=tile["bufferCenterPixels"]):
        raise ValueError("Tile pixel count mismatch")
    hc,hb=histogram(data,cm),histogram(data,bm)
    check_account(tile["county"],hc,int(cm.sum()))
    check_account(tile["bufferIncludingCounty"],hb,int(bm.sum()))
    return hc,hb


def verify(directory,plan_doc,year,pins):
    m=read_json(directory/"manifest.json")
    pin=next(p for p in pins["years"] if p["year"]==year)
    group=pin["group"]
    if (m["year"]!=year or m["source"]!=pin or
        m["countyBoundarySHA256"]!=EXPECTED_BOUNDARY or
        plan_doc["countyBoundarySHA256"]!=EXPECTED_BOUNDARY or
        m["maskOperation"]!=plan_doc["maskOperation"] or
        m["gridEvidence"]!=plan_doc["gridEvidence"]):
        raise ValueError("Manifest provenance differs from plan or pin")
    p=plan_doc["plans"][group]
    expected=EXPECTED_COUNTS[group]
    if tuple(p[k] for k in ("tileCount","readPixels","countyCenterPixels","bufferCenterPixels"))!=expected:
        raise ValueError("Unexpected plan counts")
    if len(m["tiles"])!=expected[0] or m["tileCount"]!=expected[0] or m["readPixels"]!=expected[1]:
        raise ValueError("Incomplete manifest")
    planned={tuple(t["window"]):t for t in p["tiles"]}
    if len(planned)!=expected[0]:
        raise ValueError("Duplicate planned windows")
    names=set()
    totals=[{},{}]
    for tile in m["tiles"]:
        window=tuple(tile["window"])
        original=planned.pop(window,None)
        if original is None or any(tile[k]!=original[k] for k in KEYS):
            raise ValueError("Tile differs from plan or is duplicated")
        r0,_,c0,_=window
        name=f"r{r0}_c{c0}.npz"
        if tile["file"]!=name or name in names:
            raise ValueError("Unexpected tile filename")
        names.add(name)
        for total,h in zip(totals,read_tile(directory/name,tile)):
            for k,n in h.items():
                total[k]=total.get(k,0)+n
    if planned or {p.name for p in directory.iterdir()}!=names|{"manifest.json"}:
        raise ValueError("Missing or unexpected artifact files")
    for key,total,n in zip(("county","bufferIncludingCounty"),totals,expected[2:]):
        check_account(m[key],total,n)
    if any(m[k] is not False for k in ("upstreamPixelIdentityVerified","engineeringValidated","cropHeightObserved")):
        raise ValueError("Unexpected qualification claim")
    return {"status":"artifact-readback-verified-not-authoritative","year":year,
            "snapshot":pin["snapshot"],"tilesVerified":len(names),
            "manifestSHA256":sha((directory/"manifest.json").read_bytes()),
            "county":m["county"],"bufferIncludingCounty":m["bufferIncludingCounty"],
            "upstreamPixelIdentityVerified":False,"independentReviewCompleted":False}


class Tests(unittest.TestCase):
    def fixture(self,root):
        d=np.array([[1,0],[81,4]],dtype="uint8")
        cm=np.array([[True,False],[True,False]])
        bm=np.ones((2,2),dtype=bool)
        p=root/"r0_c0.npz"
        np.savez_compressed(p,pixels=d,countyMask=cm,bufferMask=bm)
        def account(hist,n):
            u=hist.get("0",0)+hist.get("81",0)
            return {"selectedPixels":n,"classifiedPixels":n-u,"backgroundPixels":hist.get("0",0),
                    "cloudNoDataPixels":hist.get("81",0),"unknownPixels":u,
                    "classifiedFraction":(n-u)/n if n else None,"rawClassCounts":hist}
        t={"window":[0,2,0,2],"fileSHA256":sha(p.read_bytes()),"rawPixelSHA256":sha(d.tobytes()),
           "countyMaskSHA256":sha(cm.tobytes()),"bufferMaskSHA256":sha(bm.tobytes()),
           "readPixels":4,"countyCenterPixels":2,"bufferCenterPixels":4,
           "county":account({"1":1,"81":1},2),"bufferIncludingCounty":account({"0":1,"1":1,"4":1,"81":1},4)}
        return p,t
    def test_valid(self):
        with tempfile.TemporaryDirectory() as d:
            p,t=self.fixture(Path(d))
            self.assertEqual(read_tile(p,t)[0],{"1":1,"81":1})
    def test_hash_and_accounting(self):
        with tempfile.TemporaryDirectory() as d:
            p,t=self.fixture(Path(d))
            for change in ({"fileSHA256":"bad"},{"rawPixelSHA256":"bad"},
                           {"countyMaskSHA256":"bad"},{"countyCenterPixels":3},
                           {"county":{}}):
                with self.assertRaises(ValueError):
                    read_tile(p,dict(t,**change))
    def test_archive_members(self):
        with tempfile.TemporaryDirectory() as d:
            p,t=self.fixture(Path(d))
            with zipfile.ZipFile(p,"a") as z:
                z.writestr("unexpected.txt","x")
            with self.assertRaises(ValueError):
                read_tile(p,dict(t,fileSHA256=sha(p.read_bytes())))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--test",action="store_true")
    p.add_argument("--year",type=int)
    p.add_argument("--directory",type=Path)
    p.add_argument("--plan",type=Path)
    a=p.parse_args()
    if a.test and not any((a.year,a.directory,a.plan)):
        unittest.main(argv=["cdl-county-verify.py"],verbosity=2)
    elif not a.test and all((a.year,a.directory,a.plan)):
        pins=read_json(Path(__file__).with_name("cdl-mirror-pins.json"))
        print(json.dumps(verify(a.directory,read_json(a.plan),a.year,pins),indent=2,allow_nan=False))
    else:
        p.error("Use --test or --year YEAR --directory DIR --plan PLAN")
