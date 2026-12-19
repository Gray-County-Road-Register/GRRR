"""Opt-in GRRR research adapter. All distances are grid distances.

Keep Rasterio's CRS, affine, mask and window semantics and Python's math.dist.
Delegate interval traversal, support, differences and terrain rays to Rust.
"""

import math

import numpy as np
from rasterio.windows import Window

from . import _native


def pixel_profile(ds, start_xy, end_xy):
    """Return terrain-profile.py's one-band raw profile, never a visibility rating."""
    if (ds.count != 1 or not ds.crs or not ds.crs.is_projected
            or ds.crs.linear_units.lower() not in ("metre", "meter")
            or ds.transform.b != 0 or ds.transform.d != 0
            or ds.transform.a <= 0 or ds.transform.e >= 0
            or not all(math.isclose(v, 1, abs_tol=0.01, rel_tol=0) for v in ds.res)):
        raise ValueError("Expected one-band, north-up, 1 m projected DEM")
    if len(start_xy) != 2 or len(end_xy) != 2 or not all(
            math.isfinite(v) for v in (*start_xy, *end_xy)):
        raise ValueError("Invalid projected endpoints")
    length = math.dist(start_xy, end_xy)
    if not 0 < length <= 2000:
        raise ValueError("Ray length exceeds pilot bounds or is zero")
    c0, r0 = ~ds.transform * tuple(start_xy)
    c1, r1 = ~ds.transform * tuple(end_xy)
    if not all(math.isfinite(v) for v in (c0, c1, r0, r1)):
        raise ValueError("Invalid transform")
    left = max(0, math.floor(min(c0, c1)) - 1)
    right = min(ds.width, math.floor(max(c0, c1)) + 2)
    top = max(0, math.floor(min(r0, r1)) - 1)
    bottom = min(ds.height, math.floor(max(r0, r1)) + 2)
    shape, values, mask = (0, 0), b"", b""
    if right > left and bottom > top:
        win = Window(left, top, right-left, bottom-top)
        data = ds.read(1, window=win, masked=True)
        shape = data.shape
        values = np.asarray(data.data, dtype=np.float64).tobytes()
        mask = np.ma.getmaskarray(data).tobytes()

    sampled = _native.sample((c0, r0), (c1, r1), length, (left, top), shape, values, mask)
    intervals = [
        {"startM": a, "endM": b, "touchedCellCount": n,
         "rawCellMinZ": lo, "rawCellMaxZ": hi,
         "status": "unknown" if lo is None else "raw-pixels"}
        for a, b, n, lo, hi in sampled
    ]
    return {"lengthM": length, "horizontalCRS": ds.crs.to_string(),
            "intervals": intervals, "verticalDatumVerified": False,
            "continuousTerrainVerified": False, "status": "raw-profile-only"}


def relative_rows(cells):
    """Stations are in feet, raw Z in metres. Output differences are in feet."""
    return [{"startFt": a, "endFt": b, "lowFt": lo, "highFt": hi}
            for a, b, lo, hi in _native.Chord(cells).rows()]


class Chord:
    """Terrain-only sensitivity on one continuous source. No cross-tile filling."""

    def __init__(self, cells):
        self._chord = _native.Chord(cells)
        self.length = self._chord.length

    def ray(self, direction, offset, distance, allowance, eye=3.5, target=2.0):
        """As in relative_profile.Chord.ray, all numeric arguments are feet."""
        base_lo, base_hi, lo, hi, relation = self._chord.ray(
            direction, offset, distance, allowance, eye, target)
        return dict(direction=direction, offsetFt=offset, distanceFt=distance,
                    baseLowFt=base_lo, baseHighFt=base_hi, lowFt=lo, highFt=hi,
                    relation=relation)
