"""Inventory linked Kansas crop progress PDFs; no report availability inference.

A URL listed in the official index is a candidate only. Years with no links
are gaps in this index, not proof that reports were never produced.
"""
from datetime import datetime, timezone
from html.parser import HTMLParser
import hashlib
import json
import re
import unittest
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

INDEX="https://data.nass.usda.gov/statistics-by-state/kansas/publications/crop-progress-and-condition/historic"
MAX_BYTES=4*1024*1024
PATH=re.compile(r"/(?:sites/default/files/)?Statistics_by_State/Kansas/Publications/Crop_Progress_and_Condition/(20\d{2})/[^/]+\.pdf",re.I)

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        raise ValueError("Unexpected archive redirect")

class Links(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.urls=set()
    def handle_starttag(self,tag,attrs):
        if tag!="a":
            return
        href=dict(attrs).get("href")
        if not href:
            return
        u=urlsplit(urljoin(INDEX,href))
        match=PATH.fullmatch(u.path)
        if (u.scheme=="https" and u.netloc in ("data.nass.usda.gov","www.nass.usda.gov")
            and not u.query and not u.fragment and match and 2008<=int(match[1])<=2025
            and "%" not in u.path):
            self.urls.add(u.geturl())
            if len(self.urls)>1200:
                raise ValueError("Archive link count exceeds bounded inventory")

def inventory(raw):
    if not 0<len(raw)<=MAX_BYTES:
        raise ValueError("Archive response size")
    source=raw.decode("utf-8")
    if "Crop Progress &amp; Condition Historic Reports" not in source and "Historical Crop Progress and Condition Reports" not in source:
        raise ValueError("Wrong archive page")
    p=Links();p.feed(source);p.close()
    if not p.urls:
        raise ValueError("No matching official report links; investigate archive layout")
    rows=[]
    for year in range(2008,2026):
        urls=sorted(u for u in p.urls if int(PATH.fullmatch(urlsplit(u).path)[1])==year)
        rows.append({"yearInURL":year,"distinctLinkedPDFs":len(urls),"urls":urls,
                     "status":"linked-candidates" if urls else "no-matching-links-in-index",
                     "reportDatesVerified":False,"pdfAvailabilityVerified":False,
                     "districtCoverageVerified":False})
    return {"status":"official-index-link-inventory-only","indexUrl":INDEX,
            "indexSHA256":hashlib.sha256(raw).hexdigest(),"indexBytes":len(raw),
            "retrievedAt":datetime.now(timezone.utc).isoformat(),"years":rows,
            "reportPDFsDownloaded":0}

def fetch():
    with build_opener(NoRedirect()).open(Request(INDEX,headers={"User-Agent":"GRRR public-data verification"}),timeout=25) as res:
        if res.status!=200 or res.headers.get_content_type()!="text/html":
            raise ValueError("Unexpected archive response")
        return inventory(res.read(MAX_BYTES+1))

class Tests(unittest.TestCase):
    def test_link_inventory(self):
        a="/sites/default/files/Statistics_by_State/Kansas/Publications/Crop_Progress_and_Condition/2025/KS-weekly0609.pdf"
        raw=("<title>Historical Crop Progress and Condition Reports</title>"+
             f'<a href="{a}">08</a><a href="{a}">duplicate</a>'+
             f'<a href="https://example.com{a}">wrong host</a>'+
             f'<a href="{a}?foo=1">query</a>').encode()
        d=inventory(raw)
        self.assertEqual(d["years"][-1]["distinctLinkedPDFs"],1)
        self.assertEqual(d["years"][0]["distinctLinkedPDFs"],0)
        self.assertFalse(d["years"][-1]["pdfAvailabilityVerified"])
    def test_wrong_or_empty_page(self):
        for raw in (b"<html>wrong</html>",b"<title>Historical Crop Progress and Condition Reports</title>"):
            with self.assertRaises(ValueError):
                inventory(raw)

if __name__=="__main__":
    import sys
    if sys.argv[1:]==["--test"]:
        unittest.main(argv=[sys.argv[0]],verbosity=2)
    elif sys.argv[1:]==["--inventory"]:
        print(json.dumps(fetch(),indent=2,allow_nan=False))
    else:
        raise SystemExit("Use --test or --inventory")
