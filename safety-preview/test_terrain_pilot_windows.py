"""Offline checks of the acquisition boundary and raster-to-statistics path."""

import unittest
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
import terrain_pilot_windows as pilot
from rasterio.io import MemoryFile
from rasterio.transform import from_origin


class Shift:
    def __init__(self, dx):
        self.dx = dx

    def transform(self, x, y, errcheck):
        return x + self.dx, y


class Tests(unittest.TestCase):
    def test_accepted_and_rejected_virtual_paths(self):
        pilot.path_checks()

    def test_limit_and_pins(self):
        rows = {key + ".tif": (0, 0, 200, 200) for key in pilot.PINS}
        rows["edge"] = (195, 0, 400, 200)
        self.assertEqual(len(pilot.restrict_tiles(rows, (0, 0, 200, 200))), 4)
        with self.assertRaises(ValueError):
            pilot.restrict_tiles(rows, (0, 0, 400, 200))
        for key, (raster, metadata) in pilot.PINS.items():
            self.assertRegex(raster, r"^[0-9a-f]{64}$")
            self.assertRegex(metadata, r"^[0-9a-f]{64}$")
            rec = {"raster": {"sha256": raster}, "metadata": {"sha256": metadata}}
            pilot.verify_pin(key + ".tif", rec)
            for kind in ("raster", "metadata"):
                with self.assertRaises(ValueError):
                    pilot.verify_pin(key + ".tif", {**rec, kind: {"sha256": "changed"}})

    def make_raster(self, pixel, missing=()):
        mem = self.stack.enter_context(MemoryFile())
        n = int(160 / pixel)
        ds = self.stack.enter_context(
            mem.open(
                driver="GTiff",
                width=n,
                height=n,
                count=1,
                transform=from_origin(0, 160, pixel, pixel),
                dtype="float32",
                nodata=-999999,
            )
        )
        row, col = np.indices((n, n))
        z = (col + 0.5) * pixel + 2 * (160 - (row + 0.5) * pixel)
        for i, j in missing:
            z[i, j] = -999999
        ds.write(z.astype(np.float32), 1)
        return ds

    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.sd = self.make_raster(1)
        self.rec = {"row": 16, "col": 16, "key": "native"}

    def test_plane_masks_and_shift(self):
        nd = self.make_raster(0.5, [(32, 32)])
        a, meta = pilot.sample(self.sd, nd, Shift(0.5), self.rec)
        self.assertEqual(meta["nativeKey"], "native")
        self.assertEqual(a["standardHaloMask"].shape, (130, 130))
        self.assertEqual((a["nativeMask"] == 0).sum(), 1)
        self.assertFalse(a["common"][0, 0])
        w = pilot.summarize({"plane": a})["pooled"]
        self.assertEqual((w["supportH0"], w["supportH1"], w["common"]), (16383, 16384, 16383))
        self.assertEqual(w["H0"]["rmse"], 0)
        self.assertEqual(w["H1"]["mean"], -0.5)

    def test_reject_incomplete_support(self):
        nd = self.make_raster(0.5)
        with self.assertRaisesRegex(ValueError, "Native support"):
            pilot.sample(self.sd, nd, Shift(30), self.rec)
        with self.assertRaisesRegex(ValueError, "Missing gradient"):
            pilot.read_patch(self.sd, 0, 0)

    def test_coincident_roles_are_pooled_once(self):
        rec = self.rec
        selection = {"counts": {}, "selected": {"lowSlope": rec, "highSlope": rec, "ridge": None}}
        with (
            TemporaryDirectory() as tmp,
            patch.object(pilot, "FIXED", {}),
            patch.object(pilot, "select_windows", return_value=selection),
        ):
            m = {}
            chosen = pilot.freeze(self.sd, {}, Shift(0), Path(tmp), m)
            self.assertEqual(list(chosen), ["lowSlope"])
            self.assertEqual(
                m["roles"], {"lowSlope": "lowSlope", "highSlope": "lowSlope", "ridge": None}
            )
            self.assertEqual(m["selectionSHA256"], pilot.compare["digest"](Path(tmp) / "selection.json"))
