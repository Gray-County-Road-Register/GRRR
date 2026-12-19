# County road terrain candidate inventory

Stacked on #63 for #56. This is a read-only acquisition plan, not a visibility result.
Each ordered vertex pair of the current registry centerlines is intersected with
the catalog's reported geographic rectangles. The output retains source IDs,
original endpoints, gaps, overlaps, corner-only touches and source file hashes.
No raster pixels are read. A complete catalog-rectangle match cannot prove valid
DEM coverage, lane geometry, coordinate accuracy, real-world distance or sight clearance.

Run:
```sh
node --test safety-preview/terrain-road-coverage.test.mjs
node safety-preview/county-terrain-inventory.mjs > /tmp/catalog.json
node safety-preview/terrain-road-coverage.mjs data/gray-roads.geojson /tmp/catalog.json > /tmp/road-terrain-plan.json
```

Next gate: verify actual native raster footprints and masks, project lineage and
independent control; stage deterministic candidate batches rather than bulk
publishing raw files. Retain all overlapping tiles until seams and provenance
are verified. Then transform independently verified lane/approach geometry
through the approved EPSG:6468 analysis reference, record grid-to-ground and
vertical reference evidence, extract road-aligned profiles and directional rays
with uncertainty, and run the synthetic and independent field checks.
The existing unresolved 26914/3744 source lineage is not overridden.
No road classification, public release or raw terrain acquisition is authorized
by this inventory. The public simulator remains hypothetical.
