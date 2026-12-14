"""Bounded USDA district-table pilot. Only reviewed URLs and exact expected rows.
Raw report bytes are staged outside the repository. No inference of field dates.
"""
import hashlib
import importlib.util
import io
import json
import re
import unittest
from pathlib import Path
from urllib.request import build_opener, HTTPRedirectHandler, Request

MAX_BYTES=2*1024*1024
BASE="/sites/default/files/Statistics_by_State/Kansas/Publications/Crop_Progress_and_Condition/2025/"
REPORTS=[
    ("https://data.nass.usda.gov"+BASE+"KS-weekly0609.pdf","2025-06-08","2025-06-09",
     {"Winter Wheat Coloring":[44,39,68,72,83,90,42,68,90,71],
      "Winter Wheat Mature":[1,0,0,2,3,46,0,12,22,13],
      "Corn Planted":[90,80,95,95,98,100,99,97,100,94],
      "Corn Emerged":[59,67,78,84,94,99,98,88,98,81]}),
    ("https://data.nass.usda.gov"+BASE+"KS-CropProgress062325.pdf","2025-06-22","2025-06-23",
     {"Winter Wheat Coloring":[92,86,98,99,99,100,97,98,99,97],
      "Winter Wheat Mature":[44,45,80,54,90,95,26,76,91,75],
      "Winter Wheat Harvested":[3,1,21,12,34,32,1,17,18,20],
      "Corn Emerged":[92,85,97,91,96,100,99,98,99,95],
      "Corn Silking":[0,1,0,3,2,19,4,7,24,5]})
]
LABELS={"Winter Wheat Coloring":("winter-wheat","coloring"),
        "Winter Wheat Mature":("winter-wheat","mature"),
        "Winter Wheat Harvested":("winter-wheat","harvested"),
        "Corn Planted":("corn","planted"),
        "Corn Emerged":("corn","emerged"),
        "Corn Silking":("corn","silking")}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        raise ValueError("Unreviewed redirect")


def download(url):
    if url not in {r[0] for r in REPORTS}:
        raise ValueError("Unreviewed URL")
    with build_opener(NoRedirect()).open(Request(url,headers={"User-Agent":"GRRR public-data verification"}),timeout=25) as response:
        raw=response.read(MAX_BYTES+1)
        if response.status!=200 or not raw.startswith(b"%PDF-") or len(raw)>MAX_BYTES:
            raise ValueError("Unexpected PDF response or size")
    return raw


def table_rows(text,expected):
    if "Crop Progress by District" not in text or not re.search(
            r"\bNW\s+WC\s+SW\s+NC\s+C\s+SC\s+NE\s+EC\s+SE\s+STATE\b",text):
        raise ValueError("District column identity not confirmed")
    result={}
    for label,values in expected.items():
        matches=re.findall(r"(?m)^\s*"+re.escape(label)+r"\s+((?:\d{1,3}\s+){9}\d{1,3})\s*$",text)
        if len(matches)!=1:
            raise ValueError("Missing/ambiguous row: "+label)
        parsed=list(map(int,matches[0].split()))
        if parsed!=values or not all(0<=n<=100 for n in parsed):
            raise ValueError("Source row differs from inspected table: "+label)
        result[label]=parsed
    return result


def load_evidence():
    spec=importlib.util.spec_from_file_location("crop_evidence",Path(__file__).with_name("crop-progress-evidence.py"))
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def pilot(out):
    from datetime import date
    from pypdf import PdfReader
    evidence=load_evidence()
    out.mkdir(parents=True,exist_ok=False)
    rows=[]; reports=[]
    for url,week,published,expected in REPORTS:
        try:
            raw=download(url)
        except Exception as exc:
            raise RuntimeError(f"Official PDF acquisition failed: {url}") from exc
        digest=hashlib.sha256(raw).hexdigest()
        pdf=PdfReader(io.BytesIO(raw),strict=True)
        if len(pdf.pages)!=2:
            raise ValueError("Report page count changed")
        first=pdf.pages[0].extract_text(extraction_mode="layout")
        second=pdf.pages[1].extract_text(extraction_mode="layout")
        def long_date(s):
            d=date.fromisoformat(s)
            return f"{d:%B} {d.day}, {d.year}"
        if not all(v in first for v in ("KANSAS CROP PROGRESS AND CONDITION",long_date(week),long_date(published))) or long_date(week) not in second:
            raise ValueError("Report date/title mismatch")
        parsed=table_rows(second,expected)
        for label,values in parsed.items():
            crop,stage=LABELS[label]
            for geography,i,column in (("US-KS-ASD-30",2,"SW"),("US-KS",9,"STATE")):
                rows.append(evidence.validate(dict(cropYear=2025,weekEnding=week,
                    publicationDate=published,crop=crop,stage=stage,geography=geography,
                    status="reported",percent=values[i],sourceUrl=url,sourceSHA256=digest,
                    sourceLocator=f"page 2, Crop Progress by District, {label}, {column}")))
        name=f"{week}.pdf"
        (out/name).write_bytes(raw)
        reports.append(dict(url=url,weekEnding=week,publicationDate=published,sha256=digest,bytes=len(raw),filename=name))
    brackets=[]
    for geography in ("US-KS","US-KS-ASD-30"):
        subset=[r for r in rows if r["crop"]=="winter-wheat" and r["stage"]=="mature" and r["geography"]==geography]
        brackets.append(evidence.threshold_bracket(subset,50))
    return {"status":"bounded-regional-report-pilot","reports":reports,"rows":rows,
            "winterWheatMature50PercentBrackets":brackets,"fieldHeightObserved":False,
            "districtMembershipSource":"https://www.agriculture.ks.gov/home/showpublisheddocument/14700/639015680188930000#page=122",
            "historicalCoverageVerified":False}


class Tests(unittest.TestCase):
    def test_rows(self):
        header="Crop Progress by District\nNW WC SW NC C SC NE EC SE STATE\n"
        expected={"Corn Emerged":[59,67,78,84,94,99,98,88,98,81]}
        body="Corn Emerged 59 67 78 84 94 99 98 88 98 81\n"
        self.assertEqual(table_rows(header+body,expected),expected)
        for text in (header+body.replace("78","79"),body,header+body+body):
            with self.assertRaises(ValueError):
                table_rows(text,expected)
    def test_url_rejection(self):
        with self.assertRaises(ValueError):
            download("https://example.com/foo.pdf")


if __name__=="__main__":
    import sys
    if sys.argv[1:]==["--test"]:
        unittest.main(argv=[sys.argv[0]],verbosity=2)
    elif len(sys.argv)==3 and sys.argv[1]=="--pilot":
        print(json.dumps(pilot(Path(sys.argv[2])),indent=2,allow_nan=False))
    else:
        raise SystemExit("Use --test or --pilot NEW_OUTPUT_DIR")
