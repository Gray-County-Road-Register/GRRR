"""Offline tests for the bounded Table 13 raster sample."""
from hashlib import sha256
from importlib.util import find_spec
from io import BytesIO
import unittest
from unittest.mock import patch

import relative_samples as s


class Response(BytesIO):
    def __init__(self, tile, start=0, status=206, tag='"'+'a'*32+'"'):
        size = min(s.PAGE, tile.size-start)
        super().__init__(bytes([start//s.PAGE % 256])*size)
        self.status = status
        self.headers = {"Content-Length": str(size), "ETag": tag,
                        "Content-Range": f"bytes {start}-{start+size-1}/{tile.size}"}

    def getheader(self, name, default=None):
        return self.headers.get(name, default)


class RangeTests(unittest.TestCase):
    def setUp(self):
        self.t = s.Tile("x37y421", s.Budget())
        stub = patch.object(s, "HTTPSConnection")
        self.conn = stub.start().return_value
        self.addCleanup(stub.stop)

    def test_clone_cache_and_pinned_identity(self):
        t = self.t
        self.conn.getresponse.side_effect = [Response(t), Response(t, s.PAGE)]
        a = s.Reader(t)
        b = a.fs.open(a.path, a.mode)
        a.seek(s.PAGE-2)
        self.assertEqual(a.read(4), bytes([0, 0, 1, 1]))
        self.assertEqual(b.tell(), 0)
        self.assertEqual(b.read(2), bytes(2))
        self.assertEqual(self.conn.request.call_count, 2)
        self.assertEqual(self.conn.request.call_args.kwargs["headers"]["If-Match"], t.meta["etag"])
        self.assertEqual(t.budget.reserved, 2*s.PAGE)
        self.assertEqual(t.meta["ranges"][0]["sha256"], sha256(bytes(s.PAGE)).hexdigest())
        with self.assertRaises(ValueError):
            a.fs.open("other", "rb")

    def test_eof_short_page(self):
        t = self.t
        self.conn.getresponse.return_value = Response(t, t.size - t.size % s.PAGE)
        a = s.Reader(t)
        self.assertEqual(a.seek(-3, 2), t.size-3)
        self.assertEqual(len(a.read(10)), 3)
        self.assertEqual(a.read(10), b"")
        self.assertEqual(t.meta["ranges"][0]["endInclusive"], t.size-1)

    def test_reject_redirect_full_response_and_bad_headers_before_read(self):
        for status, changes in ((301, {}), (200, {}), (206, {"Content-Range": "bytes 0-1/2"}),
                                (206, {"ETag": 'W/"123"'}), (206, {"Content-Length": "1"}),
                                (206, {"Content-Encoding": "gzip"}), (206, {"Transfer-Encoding": "chunked"})):
            t = s.Tile("x37y421", s.Budget())
            res = Response(t, status=status)
            res.headers.update(changes)
            with patch.object(res, "read") as read:
                self.conn.getresponse.return_value = res
                self.assertEqual(s.Reader(t).read(1), b"")
                self.assertTrue(t.error)
                self.assertFalse(t.cache)
                read.assert_not_called()

    def test_changed_etag_or_short_transfer_invalidates_entire_tile(self):
        for changed in (True, False):
            t = s.Tile("x37y421", s.Budget())
            second = Response(t, s.PAGE)
            if changed:
                second.headers["ETag"] = '"'+32*"b"+'"'
            else:
                second.truncate(10)
            self.conn.getresponse.side_effect = [Response(t), second]
            a = s.Reader(t)
            a.seek(s.PAGE-1)
            self.assertEqual(a.read(2), b"")
            self.assertTrue(t.error)
            self.assertEqual(s.Reader(t).read(1), b"")
            self.assertIsNone(t.meta["ranges"][-1]["sha256"])

    def test_shared_cap_and_whole_object_denied(self):
        t = self.t
        self.assertLess(s.CAP, min(size for _, size in s.TILES.values()))
        self.assertEqual(s.Reader(t).read(), b"")
        u = s.Tile("x35y420", t.budget)
        t.budget.reserved = s.CAP - s.PAGE + 1
        self.assertEqual(s.Reader(u).read(1), b"")
        self.assertIn("budget", u.error)
        self.conn.request.assert_not_called()

    @unittest.skipUnless(find_spec("rasterio"), "Requires pinned rasterio for FilePath smoke test")
    def test_gdal_reads_from_virtual_clone(self):
        from rasterio.io import FilePath, MemoryFile
        from rasterio.transform import from_origin
        import numpy as np

        with MemoryFile() as mem:
            with mem.open(driver="GTiff", width=32, height=32, count=1,
                          transform=from_origin(100, 150, 1, 1), dtype="float32",
                          crs="EPSG:26914", nodata=-999999) as ds:
                ds.write(np.full((32, 32), 3., dtype="float32"), 1)
            mem.seek(0)
            t = self.t
            t.cache[0] = mem.read()
            t.size = len(t.cache[0])
            with FilePath(s.Reader(t), filename="fixture.tif") as fp, fp.open(driver="GTiff") as ds:
                self.assertEqual(ds.read(1)[2, 8], 3.)
            self.assertIsNone(t.error)
            self.conn.request.assert_not_called()


class CohortTests(unittest.TestCase):
    def test_exclusions_boundaries_and_tile_edges(self):
        for distance, category in ((0.999, "excludedBelowOneMetre"), (1, None),
                                   (250, None), (250.01, "excludedBeyond250m")):
            points = {"a": ("NVA", 370100, 4201000), "b": ("VVA", 370100+distance, 4201000)}
            selected, exc = s.select(points)
            if category:
                self.assertTrue(exc[category])
            else:
                self.assertEqual(selected, {"x37y421": [("a", "b")]})
        for x, reason in ((379999, "different-tiles"), (420001, "outside-catalog")):
            a, b = s.select({"a": ("NVA", x, 4201000), "b": ("VVA", x+5, 4201000)})
            self.assertEqual(a, {})
            self.assertEqual(b["excludedWithinDistance"][0]["reason"], reason)

    def test_no_interpolation_or_summary_fill(self):
        pts = {"a": ("NVA", 1, 2, 10, 10.2, .2), "b": ("VVA", 2, 2, 11, 11.1, .1)}
        src = {"a": dict(singleCellZ=12, bilinearZ=10), "b": dict(singleCellZ=14, bilinearZ=None)}
        r = s.compare(("a", "b"), pts, src)
        self.assertAlmostEqual(r["comparison"]["publishedDEMZM"]["errorM"], -.1)
        self.assertEqual(r["comparison"]["singleCellZ"]["errorM"], 1)
        self.assertIsNone(s.summarize([r], "bilinearZ")["maximumFt"])
        self.assertEqual(s.summarize([r], "bilinearZ")["missing"], 1)
        self.assertEqual(s.summarize([r], "singleCellZ")["rmsFt"], 1/.3048)


if __name__ == "__main__":
    unittest.main()
