"""Bounded audit of historical official PDF report layouts, not crop data ingestion.

Sample the middle lexicographically sorted URL per archive year, not a
representative date or a random sample. Record every attempt including failures.
No historical dates, district percentages or crop heights inferred from URLs.
"""
import hashlib
import importlib.util
import io
import json
import re
import unittest
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, build_opener

MAX_BYTES=2*1024*1024
MAX_PAGES=6
YEARS=range(2008,2026)


def load_inventory():
    spec=importlib.util.spec_from_file_location("inventory",Path(__file__).with_name("crop-progress-inventory.py"))
    mod=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def sample(index):
    inv=load_inventory()
    if index.get("indexUrl")!=inv.INDEX or not re.fullmatch(r"[a-f0-9]{64}",index.get("indexSHA256","")):
        raise ValueError("Invalid archive inventory provenance")
    rows=index["years"]
    if [r["yearInURL"] for r in rows]!=list(YEARS):
        raise ValueError("Unexpected archive year inventory")
    plan=[]
    for row in rows:
        year=row["yearInURL"]
        urls=row["urls"]
        if len(urls)>120 or len(urls)!=row["distinctLinkedPDFs"] or sorted(set(urls))!=urls:
            raise ValueError("Invalid candidate URL inventory")
        for url in urls:
            u=urlsplit(url); match=inv.PATH.fullmatch(u.path)
            if (u.scheme!="https" or u.netloc not in ("data.nass.usda.gov","www.nass.usda.gov")
                or u.query or u.fragment or not match or int(match[1])!=year or "%" in u.path):
                raise ValueError("Invalid historical source URL")
        plan.append((year,urls[len(urls)//2] if urls else None))
    return plan


def layout(pages):
    """Only layout diagnostics; require visual review before adding parsers."""
    if not 1<=len(pages)<=MAX_PAGES:
        raise ValueError("Unexpected page count")
    title=bool(re.search(r"KANSAS\s+CROP\s+PROGRESS\s+AND\s+CONDITION",pages[0],re.I))
    heading=[i+1 for i,t in enumerate(pages)
             if re.search(r"Crop\s+Progress\s+by\s+District",t,re.I)]
    columns=[i+1 for i,t in enumerate(pages)
             if re.search(r"\bNW\s+WC\s+SW\s+NC\s+C\s+SC\s+NE\s+EC\s+SE\s+STATE\b",t)]
    return {"recognizedTitle":title,"districtHeadingPages":heading,
            "knownDistrictColumnOrderPages":columns,
            "knownLayoutCandidate":title and bool(set(heading)&set(columns)),
            "reportDatesVerified":False,"districtValuesVerified":False,
            "textPages":sum(bool(t.strip()) for t in pages)}


def audit(index,out):
    from pypdf import PdfReader
    plan=sample(index)
    out.mkdir(parents=True,exist_ok=False)
    opener=build_opener(load_inventory().NoRedirect())
    results=[]
    for year,url in plan:
        record={"yearInURL":year,"url":url,"status":"no-linked-candidate"}
        if url:
            try:
                with opener.open(Request(url,headers={"User-Agent":"GRRR public-data verification"}),timeout=10) as response:
                    raw=response.read(MAX_BYTES+1)
                    if response.status!=200 or not raw.startswith(b"%PDF-") or not 0<len(raw)<=MAX_BYTES:
                        raise ValueError("Unexpected PDF response or size")
                name=f"{year}.pdf"
                (out/name).write_bytes(raw)
                record.update(status="bytes-staged",filename=name,bytes=len(raw),
                              sha256=hashlib.sha256(raw).hexdigest())
                pdf=PdfReader(io.BytesIO(raw),strict=True)
                if pdf.is_encrypted or not 1<=len(pdf.pages)<=MAX_PAGES:
                    raise ValueError("Encrypted or unexpected page count")
                pages=[p.extract_text(extraction_mode="layout") or "" for p in pdf.pages]
                record.update(status="layout-inspected",pageCount=len(pages),**layout(pages))
            except Exception as exc:
                record.update(status="parse-failed" if "sha256" in record else "acquisition-failed",
                              errorType=type(exc).__name__,error=str(exc)[:300])
        results.append(record)
    return {"status":"historical-layout-sample-only","indexSHA256":index["indexSHA256"],
            "selection":"median lexicographic URL per year; not representative",
            "retrievedAt":datetime.now(timezone.utc).isoformat(),"samples":results,
            "pdfsStaged":sum("sha256" in r for r in results),
            "layoutsInspected":sum(r["status"]=="layout-inspected" for r in results),
            "knownLayoutCandidates":sum(r.get("knownLayoutCandidate",False) for r in results),
            "cropEvidenceRows":0,"historicalCoverageVerified":False}


class Tests(unittest.TestCase):
    def index(self):
        inv=load_inventory()
        return {"indexUrl":inv.INDEX,"indexSHA256":"a"*64,
                "years":[{"yearInURL":y,"distinctLinkedPDFs":3,"urls":[
                  f"https://data.nass.usda.gov/sites/default/files/Statistics_by_State/Kansas/Publications/Crop_Progress_and_Condition/{y}/{n}.pdf"
                  for n in ("a","b","c")]} for y in YEARS]}
    def test_deterministic(self):
        p=sample(self.index())
        self.assertEqual(len(p),18)
        self.assertTrue(all(u.endswith("/b.pdf") for _,u in p))
    def test_reject_wrong_host_year_and_count(self):
        for variant in ("host","year","count"):
            i=self.index()
            r=i["years"][0]
            if variant=="host":
                r["urls"][0]=r["urls"][0].replace("data.nass.usda.gov","example.org")
            elif variant=="year":
                r["urls"][0]=r["urls"][0].replace("/2008/","/2007/")
            else:
                r["distinctLinkedPDFs"]=4
            with self.assertRaises(ValueError):
                sample(i)
    def test_layout_not_evidence(self):
        title="KANSAS CROP PROGRESS AND CONDITION"
        table="Crop Progress by District\nNW WC SW NC C SC NE EC SE STATE"
        d=layout([title,table])
        self.assertTrue(d["knownLayoutCandidate"])
        self.assertFalse(d["reportDatesVerified"])
        self.assertFalse(d["districtValuesVerified"])
        self.assertFalse(layout([title,table.replace("SW","XX")])["knownLayoutCandidate"])
        self.assertFalse(layout([title,"Crop Progress by District","NW WC SW NC C SC NE EC SE STATE"])["knownLayoutCandidate"])


if __name__=="__main__":
    import sys
    if sys.argv[1:]==["--test"]:
        unittest.main(argv=[sys.argv[0]],verbosity=2)
    elif len(sys.argv)==4 and sys.argv[1]=="--audit":
        result=audit(json.loads(Path(sys.argv[2]).read_text()),Path(sys.argv[3]))
        print(json.dumps(result,indent=2,allow_nan=False))
        if not result["layoutsInspected"]:
            raise SystemExit(1)
    else:
        raise SystemExit("Use --test or --audit INDEX NEW_OUTPUT_DIR")
