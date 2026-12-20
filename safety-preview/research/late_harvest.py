"""Bound a regional timing proxy while preserving the gap between reports."""
from datetime import date,timedelta
import importlib
import json
from pathlib import Path
import sys

from crop_calendar import fetch_evidence, window
from stage import ROOT

LATE = (("2025-11-23","Corn Harvested",[90,93,98,94,99,98,98,95,100,95]),)


def bounds(rows, extra, evidence, year):
    original = window(rows,evidence,"corn","silking",year)
    if original.get("months") is None:
        raise ValueError("Unverified district observations")
    first = date.fromisoformat(original["earliestStart"])
    latest = date.fromisoformat(original["latestStart"])
    through = date.fromisoformat(original["through"])
    end = original["latestEndInclusive"]
    if end is None:
        if len(extra)!=1:
            raise ValueError("Expected one later observation")
        later = evidence.validate(extra[0])
        upper = date.fromisoformat(later["weekEnding"])
        if (later["cropYear"]!=year or later["geography"]!="US-KS-ASD-30" or
                later["crop"]!="corn" or later["stage"]!="harvested" or
                later["status"]!="reported" or later["percent"]<50 or upper<=through):
            raise ValueError("No upper harvest bound")
        end = (upper-timedelta(days=1)).isoformat()
    last = date.fromisoformat(end)
    if not first<=latest<=through<=last:
        raise ValueError("Inverted stage bounds")
    return {"year":year,"earliestStart":first.isoformat(),"latestStart":latest.isoformat(),
            "through":through.isoformat(),"lastPossible":end,"minDays":(through-latest).days+1,
            "maxDays":(last-first).days+1,"harvestGapDays":(last-through).days+1,
            "observedPlantHeight":None,"observedObstructionDays":None}


def calculate(pilot,live=False):
    path = ROOT/"district-late-reference.json"
    saved = json.loads(path.read_text()) if path.exists() else None
    rows = json.loads((ROOT/"season-reference.json").read_text())["evidence"]
    extra = fetch_evidence(pilot,LATE) if live else saved["observation"]
    evidence = pilot.load_evidence()
    result = {"observation":extra,"bounds":[bounds(rows,extra,evidence,y) for y in (2024,2025)]}
    if saved and saved!=result:
        raise ValueError("Regional timing evidence changed")
    return result


if __name__=="__main__":
    sys.path.insert(0,str(Path(sys.argv[1])/"safety-preview"))
    print("Harvest bounds",json.dumps(calculate(importlib.import_module("crop-progress-pilot"),
                                               sys.argv[2:]==["--live"])))
