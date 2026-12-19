"""Explicit conditional crop-height scenarios; not observed obstruction.

Neither a CDL class nor a regional crop-progress percentage sets a parcel's
stage, height, planting date or harvest date. Missing scenario inputs remain
unknown; even the high case is not a guaranteed field maximum.
"""
from datetime import date
import math
import re
import unittest

# Single study reference only, no automated assignment to fields or dates.
WHEAT_TRIAL = {
    "crop": "winter-wheat", "site": "Hutchinson, Kansas",
    "cropYear": 2025, "management": "grain-only", "varieties": 16,
    "reportedMinIn": 26.8, "reportedMaxIn": 39.3,
    "sourceUrl": "https://bookstore.ksre.ksu.edu/pubs/dual-purpose-wheat-variety-performance-2025_MF3312.pdf",
    "sourceLocator": "MF3312, page 3, Table 3, GO minimum/maximum",
    "sourceStatus": "table-visually-inspected; original bytes not hashed",
    "scope": "trial-specific plant height, not a Gray County bound"
}
# Only single-crop CDL codes; double-crop and other codes are intentionally
# unsupported pending explicit mapping and season-specific evidence.
CROPS = {1:"corn",4:"sorghum",5:"soybeans",24:"winter-wheat",6:"sunflowers"}
FIELDS = {"crop","year","start","end","lowM","highM","basis","sourceReference"}


def day(value):
    if not isinstance(value,str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}",value):
        raise ValueError("Require ISO date")
    return date.fromisoformat(value)


def validate(s):
    if not isinstance(s,dict) or set(s)!=FIELDS:
        raise ValueError("Unexpected scenario schema")
    if s["crop"] not in CROPS.values() or type(s["year"]) is not int or not 2008<=s["year"]<=2025:
        raise ValueError("Unsupported crop or year")
    a,b=day(s["start"]),day(s["end"])
    if a>b or b.year!=s["year"] or (a.year!=s["year"] and not
            (s["crop"]=="winter-wheat" and a.year==s["year"]-1)):
        raise ValueError("Scenario interval inconsistent with crop year")
    lo,hi=s["lowM"],s["highM"]
    if not all(type(v) in (int,float) and math.isfinite(v) for v in (lo,hi)) or not 0<=lo<=hi<=10:
        raise ValueError("Invalid explicit screening height interval in metres")
    if s["basis"] not in ("analyst-assumption","trial-informed-assumption"):
        raise ValueError("Only explicit assumptions supported")
    if not isinstance(s["sourceReference"],str) or not s["sourceReference"].strip():
        raise ValueError("Missing assumption rationale/source")
    return s


def conditional_height(cdl_code, raster_year, query_date, scenario=None):
    """Return a conditional input to future geometry analysis, never clearance."""
    d=day(query_date)
    if type(raster_year) is not int or not 2008<=raster_year<=2025:
        raise ValueError("Invalid raster year")
    if type(cdl_code) is not int or not 0<=cdl_code<=255:
        raise ValueError("Invalid native class code")
    result={"status":"unknown","lowM":None,"highM":None,"crop":CROPS.get(cdl_code),
            "rasterYear":raster_year,"date":query_date,"fieldHeightObserved":False,
            "fieldStageObserved":False,"obstructionObserved":False,
            "clearanceVerified":False,"scenarioIsConfidenceInterval":False}
    if scenario is None:
        return dict(result,reason="no-explicit-scenario")
    s=validate(scenario)
    if s["year"]!=raster_year or s["crop"]!=CROPS.get(cdl_code):
        return dict(result,reason="crop-or-year-mismatch")
    if not day(s["start"])<=d<=day(s["end"]):
        return dict(result,reason="outside-assumed-window")
    return dict(result,status="conditional-height-scenario",lowM=s["lowM"],highM=s["highM"],
                basis=s["basis"],sourceReference=s["sourceReference"],
                assumedWindow=[s["start"],s["end"]])


class Tests(unittest.TestCase):
    def fixture(self,**kw):
        s=dict(crop="winter-wheat",year=2025,start="2025-05-01",end="2025-06-30",
               lowM=.6,highM=1.0,basis="analyst-assumption",sourceReference="synthetic fixture")
        s.update(kw);return s

    def test_no_assumption_is_unknown(self):
        self.assertIsNone(conditional_height(24,2025,"2025-06-01")["highM"])

    def test_explicit_assumption_only(self):
        r=conditional_height(24,2025,"2025-06-01",self.fixture())
        self.assertEqual(r["status"],"conditional-height-scenario")
        self.assertEqual((r["lowM"],r["highM"]),(.6,1.0))
        self.assertFalse(r["fieldHeightObserved"])
        self.assertFalse(r["clearanceVerified"])

    def test_other_or_unknown_classes(self):
        for code in (0,81,1,26,255):
            self.assertEqual(conditional_height(code,2025,"2025-06-01",self.fixture())["status"],"unknown")

    def test_date_and_year_mismatch(self):
        for year,d in ((2024,"2024-06-01"),(2025,"2025-07-01"),(2025,"2024-06-01")):
            r=conditional_height(24,year,d,self.fixture())
            self.assertIsNone(r["lowM"])

    def test_wheat_prior_year_requires_explicit_assumption(self):
        r=conditional_height(24,2025,"2024-10-01",self.fixture(start="2024-09-01"))
        self.assertEqual(r["status"],"conditional-height-scenario")
        self.assertFalse(r["fieldStageObserved"])

    def test_bad_bounds_and_inference(self):
        for kw in (dict(lowM=True),dict(highM=float("nan")),dict(lowM=2),
                   dict(basis="observed"),dict(sourceReference=""),dict(end="2024-06-01"),
                   dict(crop="corn",start="2024-09-01"),dict(highM=11)):
            with self.assertRaises(ValueError):
                validate(self.fixture(**kw))

    def test_trial_not_default(self):
        self.assertEqual(WHEAT_TRIAL["cropYear"],2025)
        self.assertIsNone(conditional_height(24,2025,"2025-06-01")["highM"])


if __name__=="__main__":
    unittest.main(verbosity=2)
