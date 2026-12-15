"""Reconcile two older USDA district-table layouts against pinned PDF bytes.

Expected rows originate from official legacy URLs' text extraction. This raw
reconciler does not assert visual acceptance; its output remains quarantined.
The separate legacy-evidence converter applies the pinned source-review record.
2011 has two comparison columns after STATE; they are not district values.
"""
import hashlib
import io
import json
import re
import sys
import unittest
from pathlib import Path

BASE="https://data.nass.usda.gov/sites/default/files/Statistics_by_State/Kansas/Publications/Crop_Progress_and_Condition/"
PINS={
    2011:dict(file="wkly0710.pdf",sha="ba48fa1717dcc6f51ab6e9bebeee00c68a81c955593a9ab1059c79113546f54f",
        week="July 10, 2011",published="July 11, 2011",pages=4,width=12,
        rows={"Winter Wheat Harvested":[57,97,100,91,100,100,100,100,100,93,84,91],
              "Corn Silked":[1,2,11,26,46,50,55,82,80,32,14,49]}),
    2015:dict(file="wkly0713.pdf",sha="5b6eced7e73002014fefb5c0aebf23cdfd30383234574461b2361014a417d011",
        week="July 12, 2015",published="July 13, 2015",pages=2,width=10,
        rows={"Winter Wheat Harvested":[90,94,94,92,96,92,91,90,95,93],
              "Corn Silking":[6,10,16,54,82,76,72,83,90,47]})
}
HEADER=r"\bNW\s+WC\s+SW\s+NC\s+C\s+SC\s+NE\s+EC\s+SE\s+STATE\b"


def parse(year,first,table,plain_table=None,*,pin=None,heading_page=2):
    p=PINS[year] if pin is None else pin
    if heading_page not in (1,2):
        raise ValueError("Unexpected district heading page")
    flat=lambda t: " ".join(t.split())
    publication_matches=p["published"] in flat(first)
    if year==2011:
        # The checksum-pinned PDF's layout extraction splits "July" as "Ju l y".
        # Normalize only that known token in the release line; do not strip
        # arbitrary whitespace or accept a date elsewhere on the page.
        release_lines=re.findall(r"(?m)^[ \t]*Released:[ \t]*([^\n]+)",first)
        publication_matches=False
        if len(release_lines)==1:
            release=flat(release_lines[0])
            release=re.sub(r"^Ju l y(?= )","July",release)
            publication_matches=bool(re.match(re.escape(p["published"])+r"(?= |$)",release))
    date_checks={"weekOnFirst":p["week"] in flat(first),
                 "publicationOnFirst":publication_matches,
                 "weekOnTable":p["week"] in flat(table)}
    if not all(date_checks.values()):
        raise ValueError(f"Report identity dates mismatch: {year} {date_checks}")
    title=r"CROP PROGRESS\s*&\s*CONDITION" if year==2011 else r"KANSAS CROP PROGRESS AND CONDITION"
    if not re.search(title,flat(first),re.I) or not re.search(r"Crop Progress\s+by District",flat(first if heading_page==1 else table),re.I):
        raise ValueError("Missing report identity or district table heading")
    # Require exact column width and the comparison-column headers for 2011.
    headers=re.findall(HEADER+r"([^\n]*)",table)
    expected_header="WEEK YEAR" if year==2011 else ""
    suffix=flat(headers[0]) if len(headers)==1 else None
    # Pinned 2011 layout extraction splits WEEK; plain extraction retains
    # the full token and complete physical data rows.
    if year==2011 and suffix=="W EEK YEAR":
        suffix="WEEK YEAR"
    if suffix!=expected_header:
        raise ValueError("Unexpected district column layout")
    if year==2011 and plain_table is not None:
        plain_headers=re.findall(HEADER+r"([^\n]*)",plain_table)
        if (len(plain_headers)!=1 or flat(plain_headers[0])!=expected_header
                or p["week"] not in flat(plain_table)
                or not re.search(r"Crop Progress\s+by District",flat(plain_table),re.I)):
            raise ValueError("Plain extraction district identity mismatch")
        # Both modes must agree on the header and date. Use plain mode for
        # exact complete rows because layout mode can split label glyphs.
        # This is text reconciliation only, not a visual acceptance gate.
        table=plain_table
    result=[]
    for label,expected in p["rows"].items():
        # Match one physical line, not digits across neighbouring table rows.
        matches=re.findall(r"(?m)^[ \t]*"+re.escape(label)+r"[ \t]+((?:\d{1,3}[ \t]+){"+str(p["width"]-1)+r"}\d{1,3})[ \t]*$",table)
        if len(matches)!=1:
            raise ValueError("Missing or ambiguous exact row: "+label)
        numbers=list(map(int,matches[0].split()))
        if numbers!=expected or not all(0<=n<=100 for n in numbers):
            raise ValueError("Reviewed text row mismatch: "+label)
        result.append(dict(label=label,SW=numbers[2],STATE=numbers[9],allColumns=numbers))
    return result


def inspect(manifest,raw_dir):
    from pypdf import PdfReader
    results=[]
    if manifest.get("status")!="historical-layout-sample-only":
        raise ValueError("Unexpected audit manifest")
    for year,p in PINS.items():
        entries=[r for r in manifest["samples"] if r["yearInURL"]==year]
        url=f"{BASE}{year}/{p['file']}"
        if len(entries)!=1 or entries[0].get("url")!=url or entries[0].get("sha256")!=p["sha"]:
            raise ValueError(f"Sample selection or source revision changed: {year}")
        path=raw_dir/f"{year}.pdf"
        if not 0<path.stat().st_size<=2*1024*1024:
            raise ValueError("Unexpected PDF size")
        raw=path.read_bytes()
        if hashlib.sha256(raw).hexdigest()!=p["sha"]:
            raise ValueError("PDF bytes changed")
        pdf=PdfReader(io.BytesIO(raw),strict=True)
        if pdf.is_encrypted or len(pdf.pages)!=p["pages"]:
            raise ValueError("PDF layout changed")
        first,table=[pdf.pages[i].extract_text(extraction_mode="layout") or "" for i in (0,1)]
        try:
            plain_table=(pdf.pages[1].extract_text() or "") if year==2011 else None
            rows=parse(year,first,table,plain_table)
        except ValueError:
            # Bounded diagnostic of public, checksum-pinned USDA reports only.
            # Do not relax identity gates or accept rows based on these excerpts.
            for label, page in (("first",pdf.pages[0]),("table",pdf.pages[1])):
                for mode in ("layout","plain"):
                    lines=(page.extract_text(extraction_mode=mode) or "").splitlines()
                    relevant=[line[:600] for line in lines if re.search(
                        r"July|Released|Week Ending|Crop Progress|\bNW\b|\bSTATE\b|Winter Wheat Harvested|Corn Silk",line,re.I)]
                    print(json.dumps(dict(year=year,page=label,mode=mode,
                                          diagnosticLines=relevant[:24])),file=sys.stderr)
            raise
        results.append(dict(year=year,sourceURL=url,sourceSHA256=p["sha"],page=2,
                            weekEndingText=p["week"],publicationDateText=p["published"],
                            candidateRows=rows))
    return dict(status="quarantined-text-reconciliation",reports=results,
                visualTableReviewComplete=False,acceptedEvidenceRows=0,
                historicalCoverageVerified=False,fieldHeightObserved=False)


class Tests(unittest.TestCase):
    def fixture(self,year):
        p=PINS[year]
        first=("CROP PROGRESS & CONDITION" if year==2011 else "KANSAS CROP PROGRESS AND CONDITION")+" "+p["week"]+"\nReleased: "+p["published"]
        table="Crop Progress\nby District "+p["week"]+"\nNW WC SW NC C SC NE EC SE STATE"+(" WEEK YEAR" if year==2011 else "")+"\n"
        table+="\n".join(k+" "+" ".join(map(str,v)) for k,v in p["rows"].items())
        return first,table
    def test_legacy_columns(self):
        for year in PINS:
            r=parse(year,*self.fixture(year))
            self.assertEqual(len(r),2)
            self.assertEqual(r[0]["STATE"],93)
            self.assertEqual(r[1]["SW"],11 if year==2011 else 16)
    def test_mismatch(self):
        first,table=self.fixture(2011)
        for invalid in (table.replace("STATE WEEK YEAR","STATE"),table.replace("11 26","12 26"),
                        table+"\n"+table,table.replace("SW NC","NC SW")):
            with self.assertRaises(ValueError):
                parse(2011,first,invalid)
    def test_2011_split_release_date(self):
        first,table=self.fixture(2011)
        split=first.replace("Released: July","Released: Ju l y")+"     Volume 11 No. 28"
        self.assertEqual(parse(2011,split,table),parse(2011,first,table))
        for invalid in (split.replace("11, 2011","12, 2011"),
                        split.replace("Released:","Other:"),
                        split.replace("Ju l y","Ju n e"),
                        split+"\nReleased: July 11, 2011"):
            with self.assertRaises(ValueError):
                parse(2011,invalid,table)
    def test_2011_split_layout_header_and_plain_rows(self):
        first,plain=self.fixture(2011)
        layout=plain.replace("STATE WEEK YEAR","STATE W EEK YEAR").replace("Winter Wheat","Winter W heat")
        self.assertEqual(parse(2011,first,layout,plain),parse(2011,first,plain))
        for bad_layout,bad_plain in (
            (layout.replace("W EEK YEAR","YEAR W EEK"),plain),
            (layout,plain.replace("SW NC","NC SW")),
            (layout,plain.replace("11 26","12 26")),
            (layout,plain.replace("July 10","July 9")),
            (layout,plain+"\n"+plain),
        ):
            with self.assertRaises(ValueError):
                parse(2011,first,bad_layout,bad_plain)
    def test_dates(self):
        first,table=self.fixture(2015)
        with self.assertRaises(ValueError):
            parse(2015,first.replace("July 12","July 11"),table)


if __name__=="__main__":
    if sys.argv[1:]==["--test"]:
        unittest.main(argv=[sys.argv[0]],verbosity=2)
    elif len(sys.argv)==4 and sys.argv[1]=="--inspect":
        print(json.dumps(inspect(json.loads(Path(sys.argv[2]).read_text()),Path(sys.argv[3])),
                         indent=2,allow_nan=False))
    else:
        raise SystemExit("Use --test or --inspect AUDIT_JSON RAW_PDF_DIR")

