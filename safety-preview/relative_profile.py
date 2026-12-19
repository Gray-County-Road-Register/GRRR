"""Relative terrain and sampled line-of-sight sensitivity on one nominal grid chord.

The vertical allowance is a bound assumed on *differences* within a ray.
A common vertical translation cancels. No absolute elevations or site clearances
are published. All feet here are international feet. Distances are grid lengths.
"""
from bisect import bisect_left, bisect_right
from collections import Counter
from hashlib import sha256
import json
import math
import os
from importlib.util import find_spec
from pathlib import Path
import sys

M_PER_FT = 0.3048
ROAD = 'ng911:1413247728342'
SOURCE = '63e73019d34efa0476ae83d3'
TIFF = '80fce28756bc67e50642e72f46261a20c7e86e7d41e1cd4455de397a1e7430d4'
PROFILE_SHA = '781c4f6aaa050e60a088e639459359f9121ceb506eab3fd31705f9d9b0bfa12d'
DISTANCES = (250, 360, 495, 645)
RANGES = (0.5, 1.0, 2.0)
EPS = 1e-9
# Repeated, independently downloaded pilot artifacts have identical interval
# lists. Pin the alternatives as well as the archived #71 centerline.
OFFSET_DIGESTS = {
    -4: '7cb87613eb85d096a465aec3741d07f65ae0f6417294452c5f7dc4fe10fc7541',
    -2: 'dd2b47547205ad7f7d14107e21e6d6e413af13f90bc4b7dbe109c59613f07176',
     2: 'cb2c843a2296d742c95cf26f089a7f4653eeb0c15fbc6108ccbc697ae82900df',
     4: 'd2a04e8b3361321dd68814d8a833c7008a419bae52bdd4fa03b7d0322fbc48e9',
}


def finite(x):
    return type(x) in (int, float) and math.isfinite(x)


def read_spans(raw):
    """Read only the pinned FordGray observation. Never patch it from source B."""
    if (raw.get('roadId') != ROAD or not raw.get('assets')
            or raw['assets'][0]['sourceId'] != SOURCE
            or raw['assets'][0]['asset']['sha256'] != TIFF
            or raw.get('mosaicCreated') is not False):
        raise ValueError('Unexpected road, terrain source or mosaic')
    spans = raw['spans']
    length = raw['lengthGridM']
    if (not finite(length) or not 0 < length <= 2000 or not spans
            or raw['intervalCount'] != len(spans)):
        raise ValueError('Invalid profile length or count')
    cells, prev = [], 0.
    for s in spans:
        a, b, v = s['startGridM'], s['endGridM'], s['a']
        if (not finite(a) or not finite(b) or a != prev or b <= a
                or a != v['startM'] or b != v['endM'] or not 1 <= v['touchedCellCount'] <= 12):
            raise ValueError('Noncontiguous or inconsistent pixel intervals')
        prev = b
        lo, hi = v['rawCellMinZ'], v['rawCellMaxZ']
        if v['status'] == 'unknown' and s['support'] in ('neither', 'b-only'):
            if lo is not None or hi is not None:
                raise ValueError('Missing interval carries values')
        elif (v['status'] != 'raw-pixels' or s['support'] not in ('both', 'a-only')
              or not finite(lo) or not finite(hi) or lo > hi or lo <= -9999):
            raise ValueError('Invalid or inconsistent pixel support')
        cells.append((a / M_PER_FT, b / M_PER_FT, lo, hi))
    if prev != length:
        raise ValueError('Incomplete profile extent')
    return cells


def relative_rows(cells):
    """Enclose differences using the first touched-cell range as reference."""
    rlo, rhi = cells[0][2:]
    rows = []
    for a, b, lo, hi in cells:
        known = lo is not None and rlo is not None
        rows.append(dict(startFt=a, endFt=b, lowFt=(lo-rhi)/M_PER_FT if known else None,
                         highFt=(hi-rlo)/M_PER_FT if known else None))
    return rows


def relation(low, high):
    if low is None or high is None:
        return 'missing'
    return 'positive' if low > EPS else 'negative' if high < -EPS else 'includes-zero'


class Chord:
    """Closed intervals retain both sides at a boundary, including exact touches."""
    def __init__(self, cells):
        if not cells:
            raise ValueError('Empty chord')
        previous = 0.
        for a,b,lo,hi in cells:
            if (not finite(a) or not finite(b) or a != previous or b <= a
                    or ((lo,hi) != (None,None) and
                        (not finite(lo) or not finite(hi) or lo > hi))):
                raise ValueError('Invalid or noncontiguous chord')
            previous = b
        self.cells = cells
        self.starts = [c[0] for c in cells]
        self.ends = [c[1] for c in cells]
        self.length = self.ends[-1]

    def overlap(self, a, b):
        i = bisect_left(self.ends, a - EPS)
        j = bisect_right(self.starts, b + EPS)
        return self.cells[i:j]

    def endpoint(self, x):
        touched = self.overlap(x, x)
        if not touched or any(c[2] is None for c in touched):
            return None
        return min(c[2] for c in touched), max(c[3] for c in touched)

    def ray(self, direction, offset, distance, allowance, eye=3.5, target=2.0):
        """Return interval for minimum signed clearance in a piecewise cell model."""
        if (direction not in ('forward', 'reverse')
                or not all(map(finite, [offset, distance, allowance, eye, target]))
                or offset < 0 or distance <= 0 or offset + distance > self.length
                or min(eye, target) <= 0 or allowance < 0):
            raise ValueError('Invalid direction, station, height, distance or range')
        x = offset if direction == 'forward' else self.length - offset
        y = x + distance if direction == 'forward' else x - distance
        start, end = self.endpoint(x), self.endpoint(y)
        out = dict(direction=direction, offsetFt=offset, distanceFt=distance,
                   baseLowFt=None, baseHighFt=None, lowFt=None, highFt=None,
                   relation='missing')
        if start is None or end is None:
            return out
        left, right = sorted((x, y))
        low = high = math.inf
        for a, b, zlo, zhi in self.overlap(left, right):
            if zlo is None:
                return out
            # Both clearance bounds are linear over this pixel interval.
            # Subtract the raw terrain value before weighting. The arbitrary
            # profile zero cancels and its cell width is never counted twice.
            for pos in (max(a, left), min(b, right)):
                u = min(1., max(0., (pos - x) / (y - x)))
                h = (1-u)*eye + u*target
                low = min(low, h + ((1-u)*(start[0]-zhi) + u*(end[0]-zhi))/M_PER_FT)
                high = min(high, h + ((1-u)*(start[1]-zlo) + u*(end[1]-zlo))/M_PER_FT)
        if not (finite(low) and finite(high) and low <= high + EPS):
            raise ValueError('Invalid clearance bounds')
        # Pairwise difference error, once per ray. Do not add the same
        # allowance independently to both endpoints and the terrain.
        return dict(out, baseLowFt=low, baseHighFt=high, lowFt=low-allowance,
                    highFt=high+allowance, relation=relation(low-allowance, high+allowance))


# Prefer the locally built accelerator. A broken native installation or a
# calculation error must remain visible rather than silently switching engines.
_engine = os.environ.get("GRRR_TERRAIN_ENGINE", "auto")
if _engine not in {"auto", "python", "rust"}:
    raise ValueError("Unknown GRRR_TERRAIN_ENGINE")
if _engine == "rust" or (_engine == "auto" and find_spec("grrr_terrain") is not None):
    from grrr_terrain import Chord, relative_rows


def counts(rays, allowance):
    c = Counter('missing' if r['baseLowFt'] is None else
                relation(r['baseLowFt']-allowance, r['baseHighFt']+allowance) for r in rays)
    return {k: c[k] for k in ('positive', 'negative', 'includes-zero', 'missing')}


def evaluate(raw, allowance=2., target=2.):
    cells = read_spans(raw)
    chord = Chord(cells)
    rows = relative_rows(cells)
    rays = [chord.ray(d, offset, distance, allowance, target=target)
            for d in ('forward', 'reverse') for distance in DISTANCES
            for offset in range(0, int(chord.length - distance) + 1, 100)]
    end = rows[-1]
    end_bounds = ([end['lowFt']-allowance, end['highFt']+allowance]
                  if end['lowFt'] is not None else [None, None])
    return dict(schemaVersion=1, roadId=ROAD, roadLabel='D Rd', lengthFt=chord.length,
                sourceId=SOURCE, rasterSHA256=TIFF, rangeFt=allowance,
                sourceUnitBasis='USGS 1 m collection specification, nominal metres',
                rangeBasis='Assumed pairwise difference sensitivity, no local confidence limit',
                coordinateOperationAccuracyM=raw.get('operationAccuracyM'),
                nominalGridEndpoints=raw['nominalGridEndpoints'], gridToGroundApplied=False,
                absoluteElevationRequired=False, localRelativeAccuracyVerified=False,
                laneGeometryVerified=False, continuousTerrainVerified=False,
                visibilityAssessmentAuthorized=False, publicRelease=False,
                model='Straight nominal grid chord. Terrain only. Forward west to east.',
                origin='First interval touched-cell range. Difference bounds include reference spread.',
                observerFt=3.5, targetFt=target, spacingFt=100, profile=rows, rays=rays,
                summary={'intervals':len(rows), 'knownRawIntervals':sum(c[2] is not None for c in cells),
                         'knownRelativeIntervals':sum(r['lowFt'] is not None for r in rows),
                         'originAvailable':rows[0]['lowFt'] is not None,
                         'endChangeWithAllowanceFt':end_bounds,
                         'endChangeBeforeAllowanceFt':[rows[-1]['lowFt'], rows[-1]['highFt']],
                         'rayCount':len(rays),
                         'sensitivity':{str(v):counts(rays, v) for v in RANGES}})


def compare_offsets(reports):
    """Compare discrete offsets, retaining any missing trace as unknown."""
    if sorted(reports) != [-4, -2, 0, 2, 4]:
        raise ValueError('Expected five distinct lateral positions')
    def key(r):
        return r['direction'], r['offsetFt'], r['distanceFt']
    keys = [key(r) for r in reports[0]['rays']]
    if not keys or len(set(keys)) != len(keys):
        raise ValueError('Missing or duplicate rays')
    def compatible(r):
        return (r['roadId'], r['rasterSHA256'], r['observerFt'], r['targetFt'], r['spacingFt'])
    for item in reports.values():
        if (compatible(item) != compatible(reports[0])
                or [key(r) for r in item['rays']] != keys
                or abs(item['lengthFt']-reports[0]['lengthFt']) > 1e-6):
            raise ValueError('Mismatched offsets or stations')
    rows = []
    for i, (direction, offset, distance) in enumerate(keys):
        group = [q['rays'][i] for q in reports.values()]
        valid = all(r['baseLowFt'] is not None and r['baseHighFt'] is not None for r in group)
        rows.append(dict(direction=direction, offsetFt=offset, distanceFt=distance,
                         baseLowFt=min(r['baseLowFt'] for r in group) if valid else None,
                         baseHighFt=max(r['baseHighFt'] for r in group) if valid else None))
    return dict(lateralOffsetsM=sorted(reports), rayCount=len(rows),
                coverage='Five separate parallel chords. No interpolation between them.',
                sensitivity={str(v):counts(rows, v) for v in RANGES}, rays=rows)


def save(path, obj):
    path.write_text(json.dumps(obj, allow_nan=False, sort_keys=True, separators=(',', ':'))+'\n')


def verify_offset(raw, i):
    from relative_corridor import ZERO_SHA256, endpoints, interval_digest
    xy = raw['nominalGridEndpoints']
    digest = interval_digest([s['a'] for s in raw['spans']])
    head = raw['headers'][0]
    if (raw.get('lateralOffsetGridM') != i or len(xy) != 2
            or any(not math.dist(a,b) <= 1e-7 for a,b in zip(xy, endpoints(i)))
            or not abs(math.dist(*xy)-raw['lengthGridM']) <= 1e-7
            or raw.get('referenceProfileSHA256') != PROFILE_SHA
            or raw.get('sourceAIntervalsSHA256') != digest
            or digest != (ZERO_SHA256 if i == 0 else OFFSET_DIGESTS[i])
            or raw.get('sourceBExamined') is not False or len(raw['assets']) != 1
            or head.get('shape') != [10012,10012] or head.get('nodata') != '-999999.0'
            or head.get('units') not in ([None], ['m'], ['metre'], ['meter'])
            or '26914' not in head.get('crs','')
            or head['transform'][:2] != [1,0] or head['transform'][3:5] != [0,-1]):
        raise ValueError('Unexpected grid, source, offset or data digest')


def run(source, dest):
    dest.mkdir(parents=True, exist_ok=True)
    reports, eye = {}, {}
    for i in (-4,-2,0,2,4):
        data = (source / f'offset_{i}.json').read_bytes()
        raw = json.loads(data)
        verify_offset(raw, i)
        reports[i] = evaluate(raw)
        eye[i] = evaluate(raw, target=3.5)
        reports[i]['eyeRays'] = eye[i]['rays']
        reports[i]['eyeTargetFt'] = eye[i]['targetFt']
        reports[i]['lateralOffsetGridM'] = i
        reports[i]['inputSHA256'] = sha256(data).hexdigest()
        save(dest / f'relative_{i}.json', reports[i])
    sweep = compare_offsets(reports)
    save(dest / 'lateral.json', sweep)
    equal = compare_offsets(eye)
    equal.update(observerFt=3.5, targetFt=3.5, model='Along the same terrain chords, two equal-height eyes')
    save(dest / 'eye_to_eye.json', equal)
    summary = {'byLateralOffsetM':{str(i):v['summary'] for i,v in reports.items()},
               'combined':sweep['sensitivity'], 'eyeToEye':equal['sensitivity']}
    save(dest / 'summary.json', summary)
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    source, dest = map(Path, sys.argv[1:])
    if source.is_file():
        data = source.read_bytes()
        if sha256(data).hexdigest() != PROFILE_SHA:
            raise ValueError('Unexpected #71 evidence file')
        obj = evaluate(json.loads(data))
        obj['inputSHA256'] = PROFILE_SHA
        save(dest, obj)
        print(json.dumps(obj['summary'], indent=2))
    else:
        run(source, dest)
