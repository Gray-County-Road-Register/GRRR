import importlib.util
import pathlib
import tempfile
import unittest

import numpy as np
import rasterio
from rasterio.transform import from_origin
from rasterio.warp import transform_geom

path = pathlib.Path(__file__).with_name("terrain-pilot.py")
spec = importlib.util.spec_from_file_location("pilot", path)
pilot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pilot)


class PilotTests(unittest.TestCase):
    def test_urls(self):
        self.assertEqual(pilot.checked_url("https://prd-tnm.s3.amazonaws.com/a.tif"),
                         "https://prd-tnm.s3.amazonaws.com/a.tif")
        for url in ("http://prd-tnm.s3.amazonaws.com/a", "https://example.com/a",
                    "https://s3.amazonaws.com/wrong/a", "https://x@rockyweb.usgs.gov/a"):
            with self.assertRaises(ValueError):
                pilot.checked_url(url)

    def test_candidate_selection(self):
        p = {"bounds": [-101, 37, -100, 38], "sizeInBytes": 1000,
             "sourceId": "B", "downloadURL": "https://prd-tnm.s3.amazonaws.com/a.tif",
             "metadataURL": "https://prd-tnm.s3.amazonaws.com/a.xml"}
        m = {"countyFips": "20069", "countyBoundary": {"bounds": [-100.7, 37.5, -100.3, 37.9]},
             "products": [p, dict(p, sourceId="A"), dict(p, sourceId="0", sizeInBytes=pilot.MAX_TILE+1)]}
        self.assertEqual(pilot.select_candidate(m)["sourceId"], "A")
        m["products"] = []
        with self.assertRaises(ValueError):
            pilot.select_candidate(m)

    def test_live_catalog_central_tile_size_and_metadata_link(self):
        p = {"bounds": [-100.476, 37.667, -100.360, 37.760],
             "sizeInBytes": 256981704, "sourceId": "63e73027d34efa0476ae83d9",
             "downloadURL": "https://prd-tnm.s3.amazonaws.com/a.tif",
             "metadataURL": "https://www.sciencebase.gov/catalog/item/63e73027d34efa0476ae83d9"}
        m = {"countyFips": "20069", "countyBoundary": {"bounds": [-100.665172, 37.474608, -100.214637, 38.002533]},
             "products": [p]}
        self.assertEqual(pilot.select_candidate(m), p)
        self.assertEqual(pilot.sciencebase_json_url(p), p["metadataURL"] + "?format=json")
        with self.assertRaises(ValueError):
            pilot.sciencebase_json_url(dict(p, sourceId="0"*24))
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "item.json"
            path.write_text('{"id":"63e73027d34efa0476ae83d9","title":"Test item","dates":[{"type":"Publication","dateString":"2023"}]}')
            r = pilot.inspect_sciencebase(path, p)
            self.assertFalse(r["collectionVintageVerified"])
            with self.assertRaises(ValueError):
                pilot.inspect_sciencebase(path, dict(p, sourceId="0"*24))

    def test_metadata_not_date_certification(self):
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d) / "meta.xml"
            p.write_text("<metadata><begdate>20181201</begdate><altdatum>NAVD88</altdatum></metadata>")
            r = pilot.inspect_metadata(p)
            self.assertEqual(r["sourceMetadataFields"]["begdate"], ["20181201"])
            self.assertFalse(r["collectionVintageVerified"])

    def test_real_fixture_nodata(self):
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d) / "tile.tif"
            with rasterio.open(p, "w", driver="GTiff", width=4, height=4, count=1,
                               dtype="float32", crs="EPSG:26914",
                               transform=from_origin(400000, 4200000, 1, 1), nodata=-9999) as ds:
                a = np.full((4, 4), 800, dtype="float32")
                a[0,0] = -9999
                ds.write(a, 1)
            geom = {"type": "Polygon", "coordinates": [[(399999,4199995),(400005,4199995),
                        (400005,4200001),(399999,4200001),(399999,4199995)]]}
            county = transform_geom("EPSG:26914", "EPSG:4326", geom)
            r = pilot.inspect_raster(p, county)
            self.assertEqual(r["validCountyPixels"], 15)
            self.assertEqual(r["countyPixelCenters"], 16)
            self.assertFalse(r["countywideCoverageVerified"])


if __name__ == "__main__":
    unittest.main()
