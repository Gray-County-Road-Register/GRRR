"""Recheck the published checkpoint table in the pinned 18073 project report.

Requires Poppler pdftotext. This reads only a pinned local report and emits
aggregate checks. It never registers, calibrates or adjusts a terrain model.
"""
from collections import Counter
from hashlib import sha256
import json
from math import hypot, isfinite, sqrt
from pathlib import Path
from statistics import mean, quantiles
import subprocess
import sys

DIGEST = "d05680849263da28a0855f4c98cb0982d58e01d4d3559cdbaad52c8c76d286cb"


def summarize(text):
    points = {}
    occurrences = Counter()
    for line in text.splitlines():
        row = line.split()
        if not row or row[-1] not in ("NVA", "VVA"):
            continue
        name, x, y, given, dem, dz, group = row
        values = tuple(map(float, (x, y, given, dem, dz)))
        if not all(map(isfinite, values)) or abs(values[3] - values[2] - values[4]) > 0.00011:
            raise ValueError("Inconsistent printed elevation or difference")
        record = (group, *values)
        if name in points and record != points[name]:
            raise ValueError("Conflicting checkpoint rows")
        points[name] = record
        occurrences[name] += 1
    if Counter((r[0], occurrences[key]) for key, r in points.items()) != {
            ("NVA", 1): 69, ("VVA", 2): 68}:
        raise ValueError("Unexpected number or multiplicity of project points")
    nva = [r[-1] for r in points.values() if r[0] == "NVA"]
    vva = [abs(r[-1]) for r in points.values() if r[0] == "VVA"]
    rmse = sqrt(mean(d*d for d in nva))
    p95 = quantiles(vva, n=20, method="inclusive")[-1]
    if (round(rmse, 4), round(p95, 4)) != (0.0982, 0.3198):
        raise ValueError("Printed differences do not reproduce Table 11")
    xy = [(r[1], r[2]) for r in points.values()]
    return {"reportSHA256": DIGEST, "printedRows": sum(occurrences.values()),
            "uniqueIDs": len(points), "nonVegetated": len(nva), "vegetated": len(vva),
            "nonVegetatedRMSEm": rmse, "vegetatedAbsoluteP95m": p95,
            "nominalOriginalTileCount": sum(370000 <= x < 375000 and 4175000 <= y < 4180000
                                              for x, y in xy),
            "nearestToWindowCenterGridM": min(hypot(x-372500, y-4177500) for x, y in xy),
            "localAccuracyVerified": False, "horizontalLineageResolved": False}


def check(path):
    pdf = path.read_bytes()
    if sha256(pdf).hexdigest() != DIGEST:
        raise ValueError("Unexpected source PDF. Review this revision before use.")
    data = subprocess.run(["pdftotext", "-layout", "-f", "25", "-l", "30", "-", "-"],
                          input=pdf, stdout=subprocess.PIPE, check=True, timeout=20)
    return summarize(data.stdout.decode("utf-8"))


if __name__ == "__main__":
    print(json.dumps(check(Path(sys.argv[1])), allow_nan=False, indent=2))
