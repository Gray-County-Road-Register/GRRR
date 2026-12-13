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
