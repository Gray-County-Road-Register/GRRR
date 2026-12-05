# Road registry source and import gate

Candidate source: Kansas NG911 public-release road centerlines, ArcGIS item a922f0fa907845a19c4e664055347c61. https://www.arcgis.com/home/item.html?id=a922f0fa907845a19c4e664055347c61

Reference schema: https://services.kansasgis.org/arcgis4/rest/services/NG911/NG911/MapServer/1 . The statewide reference service documents NGSEGID, COUNTY_L/R, LABEL, RD, SURFACE, STATUS, TRAVEL and polyline geometry. Public-release dataset coverage, schema and permission must be verified before harvesting it. Do not assume the statewide reference service and public-release extract are equivalent.

## Candidate preparation
1. Export the approved public-release layer for Gray County including segments bordering Gray on either side. Preserve source ID, label, county-side fields and WGS84 geometry. Record source URL, extraction date, item version and feature count. Check pagination/coverage and duplicate IDs.
2. Use `node backend/prepare-road-candidates.mjs input.geojson > candidates.json` for a first-pass local candidate manifest. Input must be GeoJSON FeatureCollection in WGS84 and contain NGSEGID, COUNTY_L/R and LABEL or RD. The helper refuses malformed/duplicate IDs, missing geometry, or unexpected geometry types and never connects to a database.
3. Compare coverage against KDOT county maps and the county-maintained road inventory: https://www.ksdot.gov/about/our-organization/divisions/planning-and-development/kansas-maps-and-gis-resources . NG911 centerlines are approximate, and presence is not proof of public right of way or county maintenance. Separate state highways, city streets, private drives, and county roads; resolve boundary roads and discrepancies.
4. Keep candidate IDs stable using source identifiers, not object IDs or road name alone. Preserve historic registry IDs through source updates and splits; do not overwrite referenced roads. Verify source ID uniqueness and continuity.
5. Add provenance/geometry storage and reviewed import migration after sample inspection. Stage records inactive, then activate only owner-reviewed public segments. No real roads have been imported.

The initial candidate manifest is not a legal road inventory, survey, or maintenance responsibility determination.
