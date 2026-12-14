"""Statewide and Southwest district USDA crop-stage evidence, never field-level obstruction observations.

Rows are manually transcribed or imported only after report identity review.
A regional threshold bracket is NOT a crop height, field probability or season
for an individual parcel. No interpolation, missing-value filling or release.
"""
from datetime import date
import re
import unittest
from urllib.parse import urlparse

STAGES = {
    "corn": ("planted","emerged","silking","dough","dent","mature","harvested"),
    "sorghum": ("planted","emerged","headed","coloring","mature","harvested"),
    "soybeans": ("planted","emerged","blooming","setting-pods","dropping-leaves","harvested"),
    "winter-wheat": ("planted","emerged","headed","coloring","mature","harvested"),
    "sunflowers": ("planted","blooming","ray-flowers-dried","bracts-yellow","bracts-brown","harvested"),
}
DISCONTINUED = {("sorghum","emerged"),("sunflowers","blooming"),
    ("sunflowers","ray-flowers-dried"),("sunflowers","bracts-yellow"),("sunflowers","bracts-brown")}
STATES = {"reported","not-reported","suppressed","not-in-program"}
HOSTS = {"www.nass.usda.gov","data.nass.usda.gov","nass.usda.gov","sb.nass.usda.gov"}
FIELDS = {"cropYear","weekEnding","publicationDate","crop","stage","geography",
          "status","percent","sourceUrl","sourceSHA256","sourceLocator"}


def iso(value):
    if not isinstance(value,str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}",value):
        raise ValueError("Expected ISO date")
    return date.fromisoformat(value)


def validate(row):
    if not isinstance(row,dict) or set(row)!=FIELDS:
        raise ValueError("Unexpected crop evidence schema")
    year=row["cropYear"]
    crop,stage=row["crop"],row["stage"]
    end,pub=iso(row["weekEnding"]),iso(row["publicationDate"])
    if type(year) is not int or not 2008<=year<=2025 or pub<end:
        raise ValueError("Invalid crop year or report chronology")
    # Winter wheat establishment can occur in the preceding calendar year.
    if end.year!=year and not (crop=="winter-wheat" and stage in ("planted","emerged")
                                and end.year==year-1):
        raise ValueError("Report/crop year mismatch")
    if crop not in STAGES or stage not in STAGES[crop] or row["geography"] not in ("US-KS","US-KS-ASD-30"):
        raise ValueError("Unexpected crop/stage/geography")
    status,value=row["status"],row["percent"]
    if status not in STATES or (status=="reported" and (type(value)is not int or not 0<=value<=100)) or (status!="reported" and value is not None):
        raise ValueError("Invalid reported/missing percentage")
    if end.year>=2018 and (crop,stage) in DISCONTINUED and status!="not-in-program":
        raise ValueError("Kansas 2018 program discontinuity; distinct reviewed series required")
    url=urlparse(row["sourceUrl"])
    if (url.scheme!="https" or url.hostname not in HOSTS or url.username or url.password
        or url.port not in (None,443) or not url.path or url.fragment):
        raise ValueError("Require official report URL")
    if not isinstance(row["sourceSHA256"],str) or not re.fullmatch(r"[a-f0-9]{64}",row["sourceSHA256"]):
        raise ValueError("Missing exact report bytes digest")
    if not isinstance(row["sourceLocator"],str) or not row["sourceLocator"].strip():
        raise ValueError("Missing table/page/row locator")
    return row


def threshold_bracket(rows, threshold):
    """Bracket a regional cumulative stage threshold between reported dates.
    No field-level meaning. Missing observations break the bracket; corrections
    or nonmonotone reported values must be adjudicated, not silently smoothed.
    """
    if type(threshold)is not int or not 1<=threshold<=100 or not rows:
        raise ValueError("Invalid threshold or empty series")
    rows=sorted((validate(r) for r in rows),key=lambda r:r["weekEnding"])
    keys={(r["cropYear"],r["crop"],r["stage"],r["geography"]) for r in rows}
    if len(keys)!=1 or len({r["weekEnding"] for r in rows})!=len(rows):
        raise ValueError("Mixed series or unresolved duplicate/revision")
    out={"status":"unresolved","thresholdPercent":threshold,"lowerExclusive":None,
         "upperInclusive":None,"geography":rows[0]["geography"],"fieldDateObserved":False,
         "heightObserved":False,"interpolated":False}
    previous=None
    prior_value=None
    first_cross=None
    for row in rows:
        if row["status"]!="reported":
            previous=None
            continue
        value=row["percent"]
        if prior_value is not None and value<prior_value:
            return dict(out,status="nonmonotone-review-required")
        prior_value=value
        if first_cross is None and value>=threshold:
            if previous is None:
                first_cross=dict(out,status="left-censored-or-gap",upperInclusive=row["weekEnding"])
            else:
                first_cross=dict(out,status="regional-observation-bracket",
                    intervalDays=(iso(row["weekEnding"])-iso(previous["weekEnding"])).days,
                    interveningWeeksUnverified=(iso(row["weekEnding"])-iso(previous["weekEnding"])).days>7,
                    lowerExclusive=previous["weekEnding"],upperInclusive=row["weekEnding"],
                    evidenceSHA256=[previous["sourceSHA256"],row["sourceSHA256"]])
        previous=row
    return first_cross or out


class Tests(unittest.TestCase):
    def row(self,**changes):
        r=dict(cropYear=2025,weekEnding="2025-06-08",publicationDate="2025-06-09",
             crop="corn",stage="emerged",geography="US-KS",status="reported",percent=30,
             sourceUrl="https://www.nass.usda.gov/example.pdf",sourceSHA256="a"*64,
             sourceLocator="page 1 crop progress table")
        r.update(changes)
        return r
    def later(self,**changes):
        return self.row(**dict(dict(weekEnding="2025-06-15",publicationDate="2025-06-16",percent=65),**changes))
    def test_bracket(self):
        d=threshold_bracket([self.later(),self.row()],50)
        self.assertEqual(d["status"],"regional-observation-bracket")
        self.assertEqual(d["lowerExclusive"],"2025-06-08")
        self.assertFalse(d["heightObserved"])
    def test_gap_not_filled(self):
        gap=self.later(status="not-reported",percent=None)
        third=self.later(weekEnding="2025-06-22",publicationDate="2025-06-23")
        d=threshold_bracket([self.row(),gap,third],50)
        self.assertIsNone(d["lowerExclusive"])
    def test_no_smoothing(self):
        self.assertEqual(threshold_bracket([self.row(),self.later(percent=10)],50)["status"],
                         "nonmonotone-review-required")
    def test_invalid(self):
        for changes in (dict(percent=True),dict(status="suppressed",percent=0),
                        dict(geography="Gray County"),dict(sourceSHA256="bad"),
                        dict(publicationDate="2025-06-01"),dict(sourceUrl="https://example.com")):
            with self.assertRaises(ValueError):
                validate(self.row(**changes))
    def test_discontinuity(self):
        with self.assertRaises(ValueError):
            validate(self.row(crop="sorghum"))
        validate(self.row(crop="sorghum",status="not-in-program",percent=None))
    def test_duplicate_or_mixed(self):
        for rows in ([self.row(),self.row()], [self.row(),self.later(stage="silking")]):
            with self.assertRaises(ValueError):
                threshold_bracket(rows,50)
    def test_wheat_crop_year(self):
        validate(self.row(crop="winter-wheat",stage="planted",weekEnding="2024-10-06",
                          publicationDate="2024-10-07"))
        with self.assertRaises(ValueError):
            validate(self.row(weekEnding="2024-10-06",publicationDate="2024-10-07"))
    def test_district_scope_and_sparse_interval(self):
        a=self.row(geography="US-KS-ASD-30",percent=40)
        b=self.later(geography="US-KS-ASD-30",weekEnding="2025-06-22",publicationDate="2025-06-23")
        d=threshold_bracket([a,b],50)
        self.assertEqual(d["geography"],"US-KS-ASD-30")
        self.assertEqual(d["intervalDays"],14)
        self.assertTrue(d["interveningWeeksUnverified"])
        with self.assertRaises(ValueError):
            threshold_bracket([a,self.later()],50)

    def test_first_cross_censored(self):
        self.assertEqual(threshold_bracket([self.later()],50)["status"],"left-censored-or-gap")


if __name__=="__main__":
    unittest.main(verbosity=2)
