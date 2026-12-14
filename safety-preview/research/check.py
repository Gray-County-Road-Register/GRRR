"""Reconcile the current release and, for matching inputs, repeat the frozen check."""
import json
import sys
from pathlib import Path

from panel import ROOT, analyze, get_inputs


def check(summary, baseline, pilot=None):
    inv = summary["inventory"]
    if sum(r["mapped"] or 0 for r in summary["years"]) != inv["mapped"]:
        raise ValueError("Year counts do not reconcile")
    for row in summary["years"]:
        if row["mapped"] is not None and sum(row["junctions"].values()) != inv["nodes"]:
            raise ValueError("Junction-year accounting mismatch")
    if sum(summary["severity"].values()) != inv["mapped"]:
        raise ValueError("Severity counts do not reconcile")
    if pilot is not None:
        if pilot["terrain"]["datum"]["status"] != "blocked" or pilot["terrain"]["sightDistance"] is not None:
            raise ValueError("Invalid engineering qualification")
        for row in pilot["cdl"]["annual"]:
            if row["completeWindows"] + row["missingOrPartialWindows"] != row["candidates"]:
                raise ValueError("Incomplete pilot accounting")
    if summary["source"] != baseline["weekly"]["source"]:
        return "Different source revision. Inventory checked, historical totals not applied."
    for key in ("inventory", "years", "severity", "additionalUncertaintyM",
                "baseBudgetRangeM", "radiiGridM", "qualifications"):
        if summary[key] != baseline["weekly"][key]:
            raise ValueError(f"Frozen weekly result changed at {key}")
    if pilot is not None:
        if (pilot["cdl"]["annual"] != baseline["annual"]
                or pilot["cdl"]["pairedCoverage"] != baseline["pairedCoverage"]
                or pilot["terrain"]["approaches"] != baseline["terrain"]["approaches"]):
            raise ValueError("Frozen annual pilot differs")
    return "Matched frozen pilot" if pilot else "Matched frozen weekly aggregate"


if __name__ == "__main__":
    pilot = json.loads(Path(sys.argv[1]).read_text()) if len(sys.argv) > 1 else None
    summary = pilot["weekly"] if pilot else analyze(get_inputs())[0]
    baseline = json.loads((ROOT / "baseline.json").read_text())
    print(json.dumps(summary, indent=2, allow_nan=False))
    print(check(summary, baseline, pilot))
