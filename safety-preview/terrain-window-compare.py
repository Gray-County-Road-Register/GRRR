"""Compare two GRRR research windows as raw digital values only.

The standard tile is sampled at its own pixel centers. The independent
horizontal grid maps those centers into the original 0.5 m raster. Exclude
edges and any sample whose four bilinear neighbors are not all valid.
Neither vertical datum nor ground truth can be established by this test.
"""
import hashlib
import json
from pathlib import Path
import runpy
import sys
import tempfile
import unittest

import numpy as np

STANDARD_URL = ("https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/"
                "KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x37y418_KS_StatewideFordGray_2018_A18.tif")
STANDARD_HASH = "a0de67ad2e6962b15334032346c23a36f65a9b3b872f538048e49ce60fec13e9"
VRT_HASH = "23b8a918171f568024c1fadae62d9553224def1476c5bcdfcbed43a66109db15"
NATIVE_HASH = "76ebc65297cbfaca2b4bdb8965a9cb7c3a43fb64655e1df20bb99c81ec4ee750"
NATIVE_WINDOW_HASH = "c5ce2879b8a611790bef1f90b465677ba0ef50af2d7ae4401450487f12484737"
NODATA = -999999


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def raw(array):
    a = np.ma.asarray(array, dtype='float64').filled(np.nan)
    return np.where((a == NODATA) | ~np.isfinite(a), np.nan, a)


def interpolate(native, row, col):
    """Coordinates are floating-point pixel indices with first center (0,0)."""
    a = raw(native)
    row, col = np.asarray(row), np.asarray(col)
    if row.shape != col.shape or a.ndim != 2 or min(a.shape) < 2:
        raise ValueError('Inconsistent sample dimensions')
    valid = (row >= 0) & (col >= 0) & (row < a.shape[0]-1) & (col < a.shape[1]-1)
    r, c = np.where(valid, row, 0), np.where(valid, col, 0)
    i, j = r.astype(int), c.astype(int)
    y, x = r-i, c-j
    # IEEE NaN propagation excludes even a zero-weight missing neighbor.
    z = ((1-y) * ((1-x)*a[i, j] + x*a[i, j+1]) +
         y * ((1-x)*a[i+1, j] + x*a[i+1, j+1]))
    return np.where(valid, z, np.nan), valid


def summarize(standard, sampled):
    a, b = raw(standard), raw(sampled)
    if a.shape != b.shape:
        raise ValueError('Window shape mismatch')
    valid = np.isfinite(a) & np.isfinite(b)
    differences = (a-b)[valid]
    if not differences.size:
        raise ValueError('No valid paired pixels')
    return {'targetPixels': a.size, 'pairedPixels': differences.size,
            'excludedPixels': a.size - differences.size,
            'mean': float(np.mean(differences)), 'median': float(np.median(differences)),
            'rmse': float(np.sqrt(np.mean(differences**2))),
            'p95Absolute': float(np.percentile(abs(differences), 95)),
            'maxAbsolute': float(np.max(abs(differences)))}


def inspect_tile(ds, epsg, size, pixel):
    if (ds.driver != 'GTiff' or ds.count != 1 or ds.shape != (size, size)
            or ds.dtypes != ('float32',) or ds.nodata != NODATA
            or ds.crs is None or ds.crs.to_epsg() != epsg
            or (ds.transform.a, ds.transform.b, ds.transform.d, ds.transform.e)
            != (pixel, 0, 0, -pixel)):
        raise ValueError('Unexpected raster header')


def compare(directory, work):
    import rasterio
    import pyproj
    from rasterio.windows import Window
    from pyproj import Transformer, network
    network.set_network_enabled(False)
    manifest = json.loads((directory/'manifest.json').read_text())
    path = directory/'native-window.tif'
    if (manifest.get('status') != 'native-sample-only'
            or manifest['sourceVrtSHA256'] != VRT_HASH
            or manifest['window']['sha256'] != NATIVE_WINDOW_HASH
            or digest(path) != NATIVE_WINDOW_HASH
            or manifest['tile']['sha256'] != NATIVE_HASH):
        raise ValueError('Unverified native sample')
    with rasterio.open(path) as ds:
        inspect_tile(ds, 3744, 256, 0.5)
        if tuple(ds.bounds) != (372436, 4177436, 372564, 4177564):
            raise ValueError('Unexpected native sample location')
        native, nt = ds.read(1, masked=True), ds.transform
    base = Path(__file__).resolve().parent
    grids = runpy.run_path(str(base/'stage-nadcon.py'))
    name = grids['NAMES'][0]
    grid = work/name
    grid.write_bytes(grids['fetch'](name, 3522682))
    grids['validate_bytes']({'name': name, 'bytes': 3522682,
                             'sha256': grids['PINNED'][name]}, grid.read_bytes())
    pipeline = ('+proj=pipeline +step +inv +proj=utm +zone=14 +ellps=GRS80 '
                '+step +proj=gridshift +no_z_transform +grids=' + str(grid) +
                ' +step +proj=utm +zone=14 +ellps=GRS80')
    op = Transformer.from_pipeline(pipeline)
    standard = work/'standard.tif'
    pilot = runpy.run_path(str(base/'terrain-pilot.py'))
    info = pilot['fetch_asset'](STANDARD_URL, standard, 256981704)
    if info['sha256'] != STANDARD_HASH or info['bytes'] != 256981704:
        raise ValueError('Standard tile changed')
    with rasterio.open(standard) as ds:
        inspect_tile(ds, 26914, 10012, 1)
        row, col = ds.index(372500, 4177500)
        win = Window(col-65, row-65, 130, 130)
        target = raw(ds.read(1, window=win, masked=True))
        if target.shape != (130, 130):
            raise ValueError('Incomplete comparison window')
        st = ds.window_transform(win)
    yy, xx = np.indices(target.shape, dtype='float64')
    x, y = st * (xx + 0.5, yy + 0.5)
    east, north = op.transform(x, y, errcheck=True)
    native_x, native_y = (~nt) * (east, north)
    sampled, in_bounds = interpolate(native, native_y-0.5, native_x-0.5)
    delta = summarize(target, sampled)
    samples = directory/'paired-raw.npz'
    np.savez_compressed(samples, standard=target, originalBilinear=sampled,
                        standardX=x, standardY=y, originalX=east, originalY=north)
    return {'status': 'raw-window-diagnostic', 'engineeringApproved': False,
            'verticalDatumVerified': False, 'groundControlVerified': False,
            'countywideCoverageVerified': False, 'verticalAdjustmentApplied': False,
            'sourceEPSG': 26914, 'targetEPSG': 3744, 'axisOrder': 'xy',
            'operation': pipeline.replace(str(grid), name),
            'projVersion': pyproj.proj_version_str, 'pyprojVersion': pyproj.__version__,
            'gridSHA256': digest(grid), 'standardTile': info, 'nativeTileSHA256': NATIVE_HASH,
            'nativeWindowSHA256': digest(path), 'pairedRawSHA256': digest(samples),
            'standardWindowTransform': list(st), 'nativeWindowTransform': list(nt),
            'outsideSupport': int((~in_bounds).sum()),
            'missingInsideSupport': int(in_bounds.sum()) - delta['pairedPixels'],
            'method': 'Standard pixel centers, four finite original neighbors, bilinear interpolation',
            'units': 'unverified native values, no offset or vertical transformation',
            'standardMinusOriginal': delta}


class Tests(unittest.TestCase):
    def test_planar(self):
        z, _ = interpolate([[0, 2], [4, 6]], [0.25], [0.75])
        self.assertEqual(z[0], 2.5)

    def test_no_extrapolation(self):
        z, ok = interpolate(np.ones((2, 2)), [0, -0.1, 1, np.nan], [2, 0, 0, 0])
        self.assertTrue(np.isnan(z).all() and not ok.any())

    def test_no_nodata_bridge(self):
        for missing in (NODATA, np.nan, np.inf):
            z, ok = interpolate([[1, 2], [3, missing]], [0], [0])
            self.assertTrue(ok[0] and np.isnan(z[0]))

    def test_paired_only(self):
        s = summarize([2, 4, NODATA, 0], [1, 2, 4, np.nan])
        self.assertEqual((s['pairedPixels'], s['excludedPixels'], s['mean']), (2, 2, 1.5))
        self.assertAlmostEqual(s['rmse'], np.sqrt(2.5))

    def test_all_missing(self):
        with self.assertRaises(ValueError):
            summarize([1], np.ma.array([1], mask=True))

    def test_wrong_shape(self):
        with self.assertRaises(ValueError):
            summarize([1, 2], [1])


if __name__ == '__main__':
    if sys.argv[1:] == ['--test']:
        unittest.main(argv=sys.argv[:1])
    elif len(sys.argv) == 2:
        out = Path(sys.argv[1])
        with tempfile.TemporaryDirectory() as temp:
            result = compare(out, Path(temp).resolve())
        encoded = json.dumps(result, indent=2, allow_nan=False)
        (out/'comparison.json').write_text(encoded+'\n')
        print(encoded)
    else:
        raise SystemExit('Supply a staged native sample directory or --test')
