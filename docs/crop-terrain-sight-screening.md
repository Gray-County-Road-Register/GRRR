# Crop, terrain and sight-distance screening

Owner-approved scope: [#56](https://github.com/Gray-County-Road-Register/GRRR/issues/56). Extend the existing safety-preview pipeline and its release checks, not a second crash collector. No public-facing change in this foundation PR.

## Source inventory (catalog links verified; county acquisition pending)

| Source | Coverage / role | Refresh |
| --- | --- | --- |
| [USDA CDL](https://www.nass.usda.gov/Research_and_Science/Cropland/SARS1a.php) | Annual crop classification, 2008–2025; 30 m through 2023, 10 m from 2024 | Annual |
| [USDA CSB](https://www.nass.usda.gov/Research_and_Science/Crop-Sequence-Boundaries/) | Synthetic field polygons and rotations in eight-year windows; not ownership or surveyed crop edges | Annual |
| [Kansas NASS historical progress](https://www.nass.usda.gov/Statistics_by_State/Kansas/Publications/Crop_Progress_and_Condition/historic.php) | Regional/state crop stage and harvest priors, not field-specific observations | Weekly in season |
| [USGS 3DEP](https://www.usgs.gov/the-national-map-data-delivery/gis-data-download), [LidarExplorer](https://www.usgs.gov/tools/lidarexplorer) | Prefer original lidar and 1 m bare-earth DEM; 10 m fallback for coarse screening only; Gray County project coverage and vintage not yet verified | On new releases |
| [KDOT Safety Data](https://www.ksdot.gov/about/our-organization/divisions/transportation-safety/safety-data) | Reuse existing weekly KDOT release; detailed deidentified records needed for date/season analyses | Existing weekly job; request additional records |
| [FHWA rural intersection manual](https://highways.dot.gov/safety/local-rural/intersection-safety-manual-local-rural-road-owners/3-safety-analysis) | Reference example Table 3; not adopted local engineering criteria | Versioned |
| [Kansas DASC](https://www.kansasgis.org/) | Road geometry and imagery discovery; validate coverage, acquisition date and terms | On release |

For every acquired asset: retain catalog ID, download URL, source release/acquisition date, retrieval date, license, checksum, spatial coverage, native resolution, horizontal CRS, vertical datum, units and no-data coverage. Use FIPS 20069 plus a buffer sufficient for every tested approach; retain adjacent county data where required. Never publish raw precise crash points or giant raster files to Pages. Reuse reviewed road IDs; no inferred ownership or legal ROW. Do not resample a crop class into an apparent fine-resolution boundary.

## Analysis design

Use a common local metric projected coordinate system and verified vertical datum. Build road lane paths and eye/target locations from reviewed control, geometry and approach assumptions. Bare-earth DEM supplies terrain, not crop or structure heights. Create separate dated obstruction layers for observed features and bounded crop/proposed-development scenarios. Preserve uncertainty in position, height and time. A single sight ray is not a whole sight triangle or a whole road approach.

The initial pure kernel `sight-screening.mjs` evaluates interior samples on one straight eye-to-target ray using lower/upper absolute surface elevation and clearance tolerance. Caller must establish endpoint elevations, sample all relevant terrain/obstacle intersections, provide conservative bounds and a justified sampling interval. A screened-clear result only covers supplied samples; it does not guarantee that an unsampled thin obstruction is absent. Missing samples and excessive gaps cannot yield screened-clear. The kernel does not yet read raster data, determine road geometry, construct rays, perform continuous-distance analysis, or run in the public build.

For full modeling:
1. Inventory actual DEM tiles and acquisition dates; validate the county boundary and road network. Sample a stratified set of junctions including crest, flat, crop and persistent obstruction.
2. Distinguish approach SSD (along vehicle path) from departure ISD (direction and maneuver). Reference scenario 55 mph = 495 ft SSD / 610 ft ISD, 65 mph = 645 / 720 ft, from FHWA historical example assuming level grade, stop control on minor road, passenger-car left turn, undivided two-lane major road. Verify current criteria before applying; assess grades, gravel braking, trucks, controls, lane offsets and skew independently. Never label a generic triangle code-compliant.
3. Sample target positions along approaches; report continuous visible distance from the relevant reference point and gaps, lower/upper scenario clearance, coverage, inputs and uncertainty. Model road crests/curves as well as corner obstructions. A field/survey check is required before treating screening as a measured deficiency.
4. Reconstruct crop scenarios by year/season with regional growth/harvest priors; report possible obstruction days as a range. Separate historical observations from current terrain or hypothetical structures. Confirm vegetation near the road with dated imagery or field evidence where possible.
5. Associate crashes only at the available coordinate precision, flag ambiguous joins, preserve no-crash periods, compare like-for-like exposure and account for traffic, weather, control, season, surface and geometry. Request detailed crash data with codebook and coverage; no records request submitted by this PR. No individual crash detail publication or causal claims from proximity.
6. Add map layers and profiles only after a reproducible pilot, independent review and privacy/release tests. Existing weekly safety job remains unchanged.

## Run kernel fixtures

`node --test safety-preview/sight-screening.test.mjs`

Independent review, real county data acquisition, raster/geometry adapter and field validation are outstanding. This is a screening foundation, not an operational sight-distance assessment.

### Numerical and input limits

The kernel widens the clearance interval before testing its sign. The roundoff allowance is 16 times binary64 machine epsilon times the largest absolute endpoint elevation, surface bound or tolerance in metres, with a 1 m scale floor. This conservative arithmetic allowance keeps near-tangencies indeterminate. It is separate from the caller's physical uncertainty bounds. Nonfinite derived values raise a range error. Consumers must treat failed calculations as unavailable.

The kernel receives elevations after source-specific masking. Convert raster masks and finite NoData codes (including −999999 where specified) to missing values **before** interpolation or adding a height. Withhold rays with unknown endpoints and pass null bounds for missing interior elevations. A finite number alone carries no missing-data semantics. The kernel cannot validate the datum, sampling design or masking of a raster.
