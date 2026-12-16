"""Compute differences of printed terrain residuals, retaining original pair IDs."""
import hashlib
import itertools
import json
import math
from pathlib import Path
import runpy
import statistics
import subprocess
import sys

CHECK = runpy.run_path(str(Path(__file__).with_name('check-project-points.py')))
METRES_PER_FOOT = 0.3048
REPORT = ('https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/metadata/'
          'KS_StatewideFordGray_2018_A18/KS_StatewideFordGray_1_2018/reports/18073_Project%20Report.pdf')


def checkpoints(path: Path):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != CHECK['DIGEST']:
        raise ValueError('Unexpected source PDF')
    text = subprocess.run(['pdftotext','-layout','-f','25','-l','30','-','-'],
                          input=data, capture_output=True, check=True, timeout=20).stdout.decode('utf-8')
    CHECK['summarize'](text)  # including duplicate, arithmetic and published aggregate checks
    points = {}
    for line in text.splitlines():
        r = line.split()
        if r and r[-1] in ('NVA','VVA'):
            points[r[0]] = (r[-1], *map(float, r[1:-1]))
    return points


def stats(points):
    pairs, almost, farther = [], [], []
    for a, b in itertools.combinations(sorted(points), 2):
        x, y = points[a], points[b]
        d = math.dist(x[1:3],y[1:3])
        if d < 1:
            almost.append([a,b])
        elif d <= 250:
            pairs.append(dict(ids=[a,b], types=[x[0],y[0]], separationM=d,
                              absoluteDifferenceErrorFt=abs(x[-1]-y[-1])/METRES_PER_FOOT))
        else:
            farther.append(d)
    errors = [p['absoluteDifferenceErrorFt'] for p in pairs]
    ds = [p['separationM']/METRES_PER_FOOT for p in pairs]
    dz = [x[-1] for x in points.values()]
    if len(errors) < 2:
        raise ValueError('Insufficient project pair evidence')
    return dict(report=REPORT, reportSHA256=CHECK['DIGEST'], table=13, uniquePoints=len(points),
                shortPairs=len(errors), uniqueShortPairIDs=len({k for p in pairs for k in p['ids']}),
                excludedBelowOneMetre=almost, observedPairSpacingFt=[min(ds),max(ds)],
                closestLongerPairFt=min(farther)/METRES_PER_FOOT if farther else None,
                rmsFt=math.sqrt(statistics.mean(x*x for x in errors)),
                p95Ft=statistics.quantiles(errors, n=20, method='inclusive')[-1],
                maximumFt=max(errors), fullProjectResidualSpreadFt=(max(dz)-min(dz))/METRES_PER_FOOT,
                pairs=pairs, source='Contractor DEM relative to surveyed differences, all pairs 1–250 m',
                accuracyVerifiedForRoad=False, standardGridTested=False)


def fetch(path):
    reader = runpy.run_path(str(Path(__file__).with_name('terrain-pilot.py')))
    a = reader['fetch_asset'](REPORT, path, 2*1024*1024)
    if a['sha256'] != CHECK['DIGEST']:
        raise ValueError('Project report changed')


if __name__ == '__main__':
    path = Path(sys.argv[1])
    if sys.argv[2:] == ['--fetch']:
        fetch(path)
    print(json.dumps(stats(checkpoints(path)), sort_keys=True, indent=2, allow_nan=False))
