# WP1 source verification and terrain catalog probe — 2026-12-13

Parent #56, work package #58. No production writes, paid requests or external records submissions.

- USDA CDL official national archive: https://www.nass.usda.gov/Research_and_Science/Cropland/Release/ lists annual continental US rasters for 2008–2025. Native 30 m through 2023 and 10 m in 2024–25; 2024–25 also have resampled 30 m versions. Prefer native resolution and retain edition. 2025 released Feb 27, 2026. 2025 national 10 m ZIP is 9.8 GB; avoid blind bulk download. County export via https://croplandcros.scinet.usda.gov/ (county/area selector) preferred. Developer guide https://www.nass.usda.gov/developer/ and FAQ https://www.nass.usda.gov/Research_and_Science/Cropland/sarsfaqs2.php document REST access, potentially requiring token. No token bypass. County extract endpoint not validated.
- USDA CSB: https://www.nass.usda.gov/Research_and_Science/Crop-Sequence-Boundaries/ lists eight-year windows from 2008–2015 through 2018–2025, latest released March 27, 2026. Metadata https://www.nass.usda.gov/Research_and_Science/Crop-Sequence-Boundaries/metadata_Crop-Sequence-Boundaries-2025.htm identifies synthetic crop polygons, not surveyed boundaries, not ownership or direct producer records. Maintain edition/window identity and avoid treating overlapping windows as independent observations.
- USGS Kansas 3DEP fact sheet https://pubs.usgs.gov/publication/fs20243053/full reports statewide QL2 coverage, mostly collected 2010–2018. This is not confirmation of Gray County 1 m raster coverage, current vintage or QL1. Query official TNM Access https://tnmaccess.nationalmap.gov/api/v1/docs for candidate 1 m DEM products; investigate actual collection dates, quality, vertical datum, resolution and tile seams through project metadata before use. Publication date is not collection date.
- FHWA reference table confirmed at https://highways.dot.gov/safety/local-rural/intersection-safety-manual-local-rural-road-owners/3-safety-analysis, with 2004 AASHTO and limited assumptions. No independent approval implied.
- KDOT: see #60 source schema correction and request draft; do not add detailed crash records to Pages.

## Read-only inventory

From repo root with Node 22:
```sh
node --test safety-preview/terrain-catalog.test.mjs
node safety-preview/terrain-catalog.mjs > /tmp/grrr-gray-terrain-candidates.json
```

The provisional bbox is borrowed from existing safety-preview/data.mjs and must not be mistaken for a validated county polygon or coverage proof. The probe pages a bounded 1 m DEM catalog and fails on malformed/incomplete results, duplicates and transport errors. It performs no raster downloads, identifies no confirmed acquisition dates, and cannot prove complete coverage. Preserve raw catalog response and metadata in the acquisition stage. Run from a network-enabled environment; the coordinator's local runtime could not resolve TNM's host, and browser retrieval of the products URL also failed. No live catalog rows were obtained.

Next: verify exact county geometry and buffer, run probe, examine tiles and project-level collection metadata, verify data/redistribution terms, choose a pilot subset; acquire only required assets into local or approved staging storage, checksum and clip preserving native grid. Add raster/geometry adapter only after these gates. Public site, existing safety refresh and anonymous intake unchanged.


## County pilot (Dec 13)

The successful county-boundary inventory is recorded in #58 and run 49175700632; the older provisional/local-failure statements above describe the initial probe only. USGS collection-level specification (https://data.usgs.gov/datacatalog/data/USGS%3A77ae0551-c61e-4979-aedd-d797abdcde0e) describes 1 m CONUS DEMs in NAD83 UTM, metre elevations referenced to NAVD88, and public-domain status; it does not establish project-specific vintage, accuracy or validity. Textual source metadata guidance: https://www.usgs.gov/ngp-standards-and-specifications/3dep-product-metadata.

```sh
python -m pip install --only-binary=:all: rasterio==1.4.3 numpy==2.2.6
python safety-preview/terrain-pilot-test.py
node safety-preview/county-terrain-inventory.mjs > /tmp/gray-terrain-candidates.json
python safety-preview/terrain-pilot.py /tmp/gray-terrain-candidates.json /tmp/gray-terrain-pilot
```

The pilot chooses one bounded central catalog candidate deterministically (smallest declared size, then source ID), validates public HTTPS source and redirect hosts, enforces 256 MiB tile and 4 MiB metadata streaming caps, checksums both downloads, rejects unsuitable raster geometry, and measures valid/no-data coverage within county pixel centers of that one tile. ScienceBase item identity is verified against the TNM source ID and catalog fields are retained as source evidence, not automatic vintage or accuracy certification. No claim of countywide coverage, datum verification or sight-distance readiness. One tile is temporary workflow staging only; report and metadata JSON retained as short-lived artifacts, not raw raster publication. The workflow is read-only and leaves the weekly safety release unchanged. Native fixture results and actual tile download must be verified from the corresponding workflow run, not inferred from implementation. If the catalog does not contain a qualifying central tile or metadata cannot be decoded, stop and inspect source rather than expanding caps automatically. A valid-pixel mask is not a guarantee of accurate terrain elevations.

## Observed catalog mismatch and correction (Dec 13)
Run [49181879573](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49181879573) passed catalog and four raster fixtures but failed before downloading: the only rectangle covering the county bbox center is source ID 63e73027d34efa0476ae83d9, titled USGS 1 Meter 14 x37y418 KS_StatewideFordGray_2018_A18, declared 256,981,704 bytes. Verified directly from downloaded [inventory artifact 16703359631](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49181879573/artifacts/16703359631). The original 128 MiB limit excluded it. Adopted an explicit one-tile 256 MiB ceiling (not automatic cap expansion) and retain byte/pixel/timeout limits. The observed metadata URL is a ScienceBase item page, not XML; use documented ?format=json and verify item ID. See https://www.usgs.gov/sciencebase-instructions-and-documentation/api-and-web-services. Catalog title includes 2018 and publication date is 2023-02-06, neither certifies the exact acquisition dates, datum or accuracy. Actual raster download and metadata response still require live run confirmation. No production or paid services authorized.


## Owner-approved engineering CRS gate (Dec 13)

Use EPSG:6468 (NAD83(2011) Kansas South, metres) for derived engineering analysis, EPSG:6469 for US survey foot exchange and EPSG:5703 for verified NAVD88 orthometric heights in metres. Keep raw rasters native and immutable; GeoJSON publication remains longitude/latitude. No blanket resampling. For a native raster, transform requested analysis geometry to its validated native CRS before sampling, with conservative coverage/error accounting. A horizontal transformation is not a vertical conversion. Grid distance is not ground distance; implement explicit combined scale and ground-distance budget before engineering use.

`spatial-reference.py` adds a fail-closed metadata/operation gate and local PROJ operation inventory. It rejects conflicting native/documented horizontal CRS, missing lineage evidence, unverified elevation datum/units, unavailable best operation, and unknown/excessive operation accuracy. It disables network grid fetching in the diagnostic, excludes ballpark operations and reports candidate definitions, missing grid names and version information. A matching manifest is an operation candidate only; not independent confirmation of metadata, epoch, source accuracy, grid checksums, local control, or grid-to-ground correction. Caller must still document those before integrating real data. The illustrative 0.25 m operation budget is a diagnostic threshold, not an adopted design accuracy standard. No source datum override is authorized.

Local diagnostic using pyproj 3.7.2 / PROJ 9.5.1 with networking off found no non-ballpark available operations for 26914 or 3744 to 6468. Missing candidate NADCON5 grids: us_noaa_nadcon5_nad83_1986_nad83_harn_conus.tif (26914 only), us_noaa_nadcon5_nad83_harn_nad83_fbn_conus.tif, us_noaa_nadcon5_nad83_fbn_nad83_2007_conus.tif, us_noaa_nadcon5_nad83_2007_nad83_2011_conus.tif. CRS84/WGS84 ensemble input had a 2 m nominal operation, not precision survey control. 6469 to 6468 reported 0 m operation accuracy (same realization/unit conversion). These results reflect the local grid installation, not actual ground displacement. Independently resolve the pilot's 26914 vs 3744 lineage and vertical metadata; acquire required grids with documented source/license/checksum under bounded staging; validate against independent control before combining real layers. A round trip alone cannot validate datum lineage.

Run `python safety-preview/spatial-reference.py --test` and `python safety-preview/spatial-reference.py --diagnostic` with pyproj 3.7.2 and PROJ networking disabled. CI is configured to retain the diagnostic alongside existing pilot reports. References: https://epsg.io/6468 ; https://epsg.io/6469 ; https://epsg.io/5703 ; https://pyproj4.github.io/pyproj/stable/api/transformer.html . No real feature reprojection or production change in this increment.
