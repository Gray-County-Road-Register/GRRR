"""Replay the 12 FordGray Table 13 same-tile pairs from the #73 evidence.

The surveyed delta is compared with the last touched-cell range minus the
first, with no extra allowance. Those ranges describe pixels only. They
are not confidence limits or a validation of road or lane elevations.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import runpy
import statistics

import numpy as np
import rasterio

import grrr_terrain as rust

os.environ["GRRR_TERRAIN_ENGINE"] = "python"
BASE = Path(__file__).resolve().parents[1]
python_profile = runpy.run_path(str(BASE / 'terrain-profile.py'))['pixel_profile']
relative = runpy.run_path(str(BASE / 'relative_profile.py'))
M_PER_FT = relative['M_PER_FT']
SAMPLES_SHA = 'af29fc1360d13dd67f3a8d53edaf80f688e08f4b248de175aefaa3f63162ba11'


def verify(path, asset):
    """Check published size and every range retained for the original point reads."""
    if path.stat().st_size != asset['sizeInBytes']:
        raise ValueError(f'Unexpected tile size for {path}')
    with path.open('rb') as f:
        for page in asset['ranges']:
            f.seek(page['start'])
            block = f.read(page['endInclusive'] + 1 - page['start'])
            if hashlib.sha256(block).hexdigest() != page['sha256']:
                raise ValueError(f'Changed sample range in {path}')
        f.seek(0)
        digest = hashlib.sha256()
        while block := f.read(1024 * 1024):
            digest.update(block)
        return digest.hexdigest()


def model(ds, xy, profile, relative_rows):
    raw = profile(ds, *xy)
    cells = [(i['startM'] / M_PER_FT, i['endM'] / M_PER_FT,
              i['rawCellMinZ'], i['rawCellMaxZ']) for i in raw['intervals']]
    return raw, relative_rows(cells)


def check_pair(ds, pair):
    first, last = pair['points']
    xy = [tuple(p['xy']) for p in pair['points']]
    observations = list(ds.sample(xy, masked=True))
    if any(np.ma.is_masked(v) for v in observations):
        raise ValueError(f"Missing containing cell for {pair['ids']}")
    z = [float(v[0]) for v in observations]
    if z != [first['singleCellZ'], last['singleCellZ']]:
        raise ValueError(f"Changed containing cell for {pair['ids']}")
    baseline = model(ds, xy, python_profile, relative['relative_rows'])
    candidate = model(ds, xy, rust.pixel_profile, rust.relative_rows)
    if baseline != candidate:
        raise ValueError(f"Python and Rust disagree for {pair['ids']}")
    raw, rows = candidate
    if any(i['status'] != 'raw-pixels' for i in raw['intervals']):
        raise ValueError(f"Unexpected data gap for {pair['ids']}")
    delta = (last['givenZM'] - first['givenZM']) / M_PER_FT
    lo, hi = rows[-1]['lowFt'], rows[-1]['highFt']
    miss = max(0., lo - delta, delta - hi)
    return dict(tile=pair['tile'], ids=pair['ids'], intervals=len(rows),
                spacingFt=raw['lengthM'] / M_PER_FT, surveyChangeFt=delta,
                touchedChangeFt=[lo, hi], inside=miss == 0, outsideFt=miss,
                containingCellErrorFt=(z[1] - z[0]) / M_PER_FT - delta)


def replay(samples, tiles):
    data = samples.read_bytes()
    if hashlib.sha256(data).hexdigest() != SAMPLES_SHA:
        raise ValueError('Expected samples.json from the frozen #73 evidence')
    source = json.loads(data)
    pairs, hashes = [], {}
    for asset in source['assets']:
        tile = asset['tile']
        path = tiles / asset['url'].split('/')[-1]
        hashes[tile] = verify(path, asset)
        with rasterio.open(path) as ds:
            if ds.crs.to_epsg() != 26914 or list(ds.transform) != asset['header']['transform']:
                raise ValueError(f'Unexpected grid on {tile}')
            pairs.extend(check_pair(ds, p) for p in source['pairs'] if p['tile'] == tile)
    if len(pairs) != 12:
        raise ValueError('Incomplete checkpoint replay')
    spacing = [p['spacingFt'] for p in pairs]
    errors = [abs(p['containingCellErrorFt']) for p in pairs]
    return dict(warning=source['warning'], report=source['report'], table=source['table'],
                samplesSHA256=SAMPLES_SHA, tileSHA256=hashes, pairs=pairs,
                summary=dict(exactMatchingPairs=len(pairs), tiles=len(hashes),
                             intervals=sum(p['intervals'] for p in pairs),
                             spacingFt=[min(spacing), max(spacing)],
                             insideTouchedRange=sum(p['inside'] for p in pairs),
                             insideWithHalfFootAllowance=sum(p['outsideFt'] <= 0.5 for p in pairs),
                             maximumOutsideFt=max(p['outsideFt'] for p in pairs),
                             containingCellMaxAbsFt=max(errors),
                             containingCellRmsFt=math.sqrt(statistics.mean(e*e for e in errors))))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('samples', type=Path)
    parser.add_argument('tiles', type=Path)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    report = replay(args.samples, args.tiles)
    if args.output:
        args.output.write_text(json.dumps(report, indent=2, allow_nan=False) + '\n')
    print(json.dumps(report['summary'], indent=2, allow_nan=False))
    print(report['warning'])
