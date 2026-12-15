"""Convert four explicitly reviewed adjacent reports; preserve original quarantine.

Source pins are the visual receipt in #56 comment 7724053218. Regional estimates
only, not parcel dates, crop height, observed obstruction or release approval.
"""
import copy
from datetime import datetime
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import re
import sys
import tempfile
import unittest

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("original_evidence",HERE/"crop-progress-legacy-evidence.py")
ORIGINAL=importlib.util.module_from_spec(spec)
spec.loader.exec_module(ORIGINAL)
L=ORIGINAL.LEGACY
E=ORIGINAL.EVIDENCE
RECEIPT="https://github.com/Gray-County-Road-Register/GRRR/issues/56#issuecomment-7724053218"
PINS=(
    dict(year=2011,file="wkly0703.pdf",sha="8bd11d2c7298c7e886d1e93f5acc72955b0856b7fc28f3f410d9e036600cb52a",
         week="July 3, 2011",published="July 5, 2011",width=12,heading=2,
         rows={"Winter Wheat Harvested":[22,82,97,76,99,100,68,95,99,84,55,80],
               "Corn Silked":[0,0,4,5,9,32,9,53,56,14,4,29]}),
    dict(year=2011,file="wkly0717.pdf",sha="58d71f69d6dd5a116d1d7aab449ff805fb9c1ab4e820d2e65b90af2ba49afb40",
         week="July 17, 2011",published="July 18, 2011",width=12,heading=2,
         rows={"Corn Silked":[22,21,25,70,74,61,88,88,89,52,32,73]}),
    dict(year=2015,file="wkly0706.pdf",sha="990770f839a05e3568b9fa6d43417a0322a2dd6bea60f2d56d8c153adbb0e485",
         week="July 5, 2015",published="July 6, 2015",width=10,heading=1,
         rows={"Winter Wheat Harvested":[55,73,78,74,90,88,69,73,90,79],
               "Corn Silking":[2,0,3,22,62,63,22,63,80,28]}),
    dict(year=2015,file="wkly0720.pdf",sha="956495b9c19e9cef722a041441dc2ea8f5dd6ce854e2d167818abef7ba2b5997",
         week="July 19, 2015",published="July 20, 2015",width=10,heading=2,
         rows={"Winter Wheat Harvested":[99,98,98,96,97,95,94,96,96,96],
               "Corn Silking":[17,37,57,74,88,82,88,91,94,64]}),
)

def url(p):
    return f"{L.BASE}{p['year']}/{p['file']}"

def name(p):
    return f"{p['year']}-{p['file']}"

def iso(s):
    return datetime.strptime(s,"%B %d, %Y").date().isoformat()

def manifest(audit):
    a=audit.get("adjacentCandidateAudit",{})
    if (audit.get("status")!="historical-layout-sample-only"
            or a.get("status")!="quarantined-layout-candidates-only" or a.get("directory")!="adjacent"
            or type(a.get("acceptedEvidenceRows")) is not int or a["acceptedEvidenceRows"]!=0
            or a.get("reportDatesVerified") is not False or a.get("districtValuesVerified") is not False
            or len(a.get("samples",[]))!=len(PINS)):
        raise ValueError("Unexpected adjacent quarantine manifest")
    for p,row in zip(PINS,a["samples"]):
        for key,value in dict(yearInURL=p["year"],archiveFilename=p["file"],url=url(p),
                              candidateURLs=[url(p)],filename=name(p),sha256=p["sha"],
                              status="layout-inspected").items():
            if row.get(key)!=value:
                raise ValueError("Adjacent source identity mismatch: "+key)

def read(p,directory):
    f=directory/name(p)
    if not 0<f.stat().st_size<=2*1024*1024:
        raise ValueError("Unexpected PDF size")
    raw=f.read_bytes()
    if not raw.startswith(b"%PDF-") or hashlib.sha256(raw).hexdigest()!=p["sha"]:
        raise ValueError("Reviewed PDF bytes changed")
    return raw

def reconcile(p,first,table,plain=None):
    # The pinned July 3, 2011 PDF layout splits the month glyphs in
    # the district heading. Normalize only the expected date in that
    # heading, once, with independent plain-mode identity still required.
    if p["year"]==2011 and plain is not None:
        split_date=p["week"].replace("July ","J u l y ",1)
        pattern=r"(?m)(^[ \t]*by District for the Week Ending[ \t]+)"+re.escape(split_date)+r"(?=[ \t]*$)"
        if len(re.findall(pattern,table))==1:
            table=re.sub(pattern,lambda m:m.group(1)+p["week"],table,count=1)
    rows=L.parse(p["year"],first,table,plain,pin=p,heading_page=p["heading"])
    if "Winter Wheat Harvested" not in p["rows"]:
        if any(re.search(r"Winter\s+Wheat\s+Harvested",s,re.I) for s in (table,plain or "")):
            raise ValueError("Unexpected district wheat row; review required")
    return rows

def evidence(p,rows):
    result=[]
    values={r["label"]:r for r in rows}
    for crop,stage,label in (("winter-wheat","harvested","Winter Wheat Harvested"),
        ("corn","silking","Corn Silked" if p["year"]==2011 else "Corn Silking")):
        for column,geo in (("SW","US-KS-ASD-30"),("STATE","US-KS")):
            reported=label in values
            result.append(E.validate(dict(cropYear=p["year"],weekEnding=iso(p["week"]),
                publicationDate=iso(p["published"]),crop=crop,stage=stage,geography=geo,
                status="reported" if reported else "not-reported",
                percent=values[label][column] if reported else None,
                sourceUrl=url(p),sourceSHA256=p["sha"],
                sourceLocator=f"page 2, district table, {label}, {column} "+
                    ("current-week percent" if reported else "row absent; no imputation"))))
    return result

def combine(original,adjacent):
    rows=sorted(original["observations"]+adjacent,
                key=lambda r:tuple(r[k] for k in ("cropYear","crop","stage","geography","weekEnding")))
    groups={}
    for row in rows:
        E.validate(row)
        groups.setdefault(tuple(row[k] for k in ("cropYear","crop","stage","geography")),[]).append(row)
    brackets=[dict(cropYear=y,crop=c,stage=s,**E.threshold_bracket(series,t))
              for (y,c,s,g),series in sorted(groups.items()) for t in (10,50,90)]
    return dict(schemaVersion=1,status="reviewed-regional-source-observations",
        sourceReviewReferences=[original["sourceReview"]["reference"],RECEIPT],reportsReviewed=6,
        acceptedEvidenceRows=sum(r["status"]=="reported" for r in rows),
        missingObservationRows=sum(r["status"]!="reported" for r in rows),observations=rows,
        regionalThresholdBrackets=brackets,sourceTranscriptionReviewComplete=True,
        independentCodeReviewComplete=False,historicalCoverageVerified=False,fieldDateObserved=False,
        fieldHeightObserved=False,obstructionObserved=False,releaseApproved=False)

def convert(audit,raw_dir):
    from pypdf import PdfReader
    manifest(audit)
    original=ORIGINAL.convert(audit,raw_dir,ORIGINAL.REVIEW_PATH.read_bytes())
    adjacent=[]
    for p in PINS:
        pdf=PdfReader(io.BytesIO(read(p,raw_dir/"adjacent")),strict=True)
        if pdf.is_encrypted or not 2<=len(pdf.pages)<=6:
            raise ValueError("Unexpected PDF layout")
        first,table=[pdf.pages[i].extract_text(extraction_mode="layout") or "" for i in (0,1)]
        plain=(pdf.pages[1].extract_text() or "") if p["year"]==2011 else None
        try:
            rows=reconcile(p,first,table,plain)
        except ValueError:
            for page,body in (("first",first),("table",table),("plain",plain or "")):
                lines=[l[:600] for l in body.splitlines() if re.search(
                    r"July|Released|Week Ending|Crop Progress|\bNW\b|\bSTATE\b|Winter Wheat Harvested|Corn Silk",l,re.I)]
                print(json.dumps(dict(file=p["file"],page=page,diagnosticLines=lines[:24])),file=sys.stderr)
            raise
        adjacent.extend(evidence(p,rows))
    result=combine(original,adjacent)
    result["pdfReadbackVerified"]=True
    return result

class Tests(unittest.TestCase):
    def fixture(self,p):
        old=p["year"]==2011
        first=("CROP PROGRESS & CONDITION" if old else "KANSAS CROP PROGRESS AND CONDITION")
        first+="\n"+p["week"]+"\nReleased: "+p["published"]
        if p["heading"]==1:
            first+="\nCrop Progress by District"
        table=("Crop Progress by District\n" if p["heading"]==2 else "")+p["week"]
        table+="\nNW WC SW NC C SC NE EC SE STATE"+(" WEEK YEAR" if old else "")+"\n"
        table+="\n".join(k+" "+" ".join(map(str,v)) for k,v in p["rows"].items())
        return first,table
    def test_combined(self):
        orig=ORIGINAL.build_observations(ORIGINAL.expected_candidates(),ORIGINAL.REVIEW_PATH.read_bytes())
        adjacent=[r for p in PINS for r in evidence(p,reconcile(p,*self.fixture(p)))]
        result=combine(orig,adjacent)
        self.assertEqual(result["acceptedEvidenceRows"],22)
        self.assertEqual(result["missingObservationRows"],2)
        self.assertEqual(result,combine(orig,adjacent))
        self.assertFalse(result["releaseApproved"])
        b={(r["cropYear"],r["crop"],r["geography"],r["thresholdPercent"]):r
           for r in result["regionalThresholdBrackets"]}
        x=b[(2015,"corn","US-KS-ASD-30",50)]
        self.assertEqual((x["lowerExclusive"],x["upperInclusive"]),("2015-07-12","2015-07-19"))
        self.assertEqual(b[(2011,"corn","US-KS-ASD-30",50)]["status"],"unresolved")
        x=b[(2015,"winter-wheat","US-KS-ASD-30",90)]
        self.assertEqual((x["lowerExclusive"],x["upperInclusive"]),("2015-07-05","2015-07-12"))
    def test_cross_page_and_negative_rows(self):
        p=PINS[2]; first,table=self.fixture(p)
        for f,t in ((first.replace("Crop Progress by District","Other"),table),
                    (first,table.replace("SW NC","NC SW")),
                    (first,table.replace("55 73 78","55 73 79")),
                    (first,table+"\n"+table)):
            with self.assertRaises(ValueError):
                reconcile(p,f,t)
        p=PINS[1]; first,table=self.fixture(p)
        with self.assertRaises(ValueError):
            reconcile(p,first,table+"\nWinter Wheat Harvested 1 2 3")
        self.assertTrue(all(r["percent"] is None for r in evidence(p,reconcile(p,first,table))
                            if r["crop"]=="winter-wheat"))
    def test_split_2011_district_date(self):
        p=PINS[0]
        first,plain=self.fixture(p)
        plain=plain.replace("Crop Progress by District\n"+p["week"],
            "Days Suitable, Soil Moisture, and Crop Progress\nby District for the Week Ending "+p["week"])
        layout=plain.replace("July 3, 2011","J u l y 3, 2011").replace("STATE WEEK YEAR","STATE W EEK YEAR")
        self.assertEqual(reconcile(p,first,layout,plain),reconcile(p,first,plain,plain))
        for wrong,other in (
            (layout.replace("J u l y 3","J u l y 4"),plain),
            (layout.replace("by District for the Week Ending","Other report"),plain),
            (layout,plain.replace("July 3","July 4")),
            (layout,plain.replace("SW NC","NC SW")),
            (layout,plain.replace("0 0 4","0 0 5")),
        ):
            with self.assertRaises(ValueError):
                reconcile(p,first,wrong,other)
        with self.assertRaises(ValueError):
            reconcile(p,first,layout)
    def test_manifest(self):
        a=dict(status="historical-layout-sample-only",adjacentCandidateAudit=dict(
            status="quarantined-layout-candidates-only",directory="adjacent",acceptedEvidenceRows=0,
            reportDatesVerified=False,districtValuesVerified=False,samples=[
            dict(yearInURL=p["year"],archiveFilename=p["file"],url=url(p),candidateURLs=[url(p)],
                 filename=name(p),sha256=p["sha"],status="layout-inspected") for p in PINS]))
        manifest(a)
        for k,v in (("sha256","0"*64),("filename","../other.pdf"),("candidateURLs",[])):
            bad=copy.deepcopy(a); bad["adjacentCandidateAudit"]["samples"][0][k]=v
            with self.assertRaises(ValueError):
                manifest(bad)
    def test_missing_or_changed_bytes(self):
        with tempfile.TemporaryDirectory() as d:
            folder=Path(d)
            with self.assertRaises(FileNotFoundError):
                read(PINS[0],folder)
            (folder/name(PINS[0])).write_bytes(b"%PDF-changed")
            with self.assertRaises(ValueError):
                read(PINS[0],folder)

if __name__=="__main__":
    if sys.argv[1:]==["--test"]:
        unittest.main(argv=[sys.argv[0]],verbosity=2)
    elif len(sys.argv)==4 and sys.argv[1]=="--convert":
        result=convert(json.loads(Path(sys.argv[2]).read_text()),Path(sys.argv[3]))
        print(json.dumps(result,indent=2,allow_nan=False))
    else:
        raise SystemExit("Use --test or --convert AUDIT_JSON RAW_PDF_DIR")
