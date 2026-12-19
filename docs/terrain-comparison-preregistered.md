# Terrain product sensitivity pilot — preregistration, 2026-12-15

Scope: #56 WP1/WP3, stacked draft #63. This is a protocol, not a completed terrain study. No real intersection classification, datum override, field accuracy claim, or release approval.

## Retained evidence verified

The coordinator retrieved the following ZIPs directly via GitHub Actions and computed their SHA-256 digests; all matched GitHub's recorded digests and passed ZIP CRC checks.

| Artifact | ZIP SHA-256 |
| --- | --- |
| [WESM selection 16918348165](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49622819962/artifacts/16918348165) | 8f8c4cd70bcfd3eb54b0652488bef41dca8b3af0e8fa8ee140d202540ee30f09 |
| [Standard tile metadata 16917389521](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49622819875/artifacts/16917389521) | 07ec81f44123e2b91af9ccf95d439aea9fc5b600a301a6ddae425e28564e4ce5 |
| [Project documents 16920415348](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49622819821/artifacts/16920415348) | b556dda2c9ad117a7634ab50f86ec6a6fa290f1accaff7441fe79927ba413e2a |
| [Original window and paired arrays 16885925517](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49552970557/artifacts/16885925517) | 4ca6780a6ac2373294f2f17dabe825cea691a25fc709464883229af868a4a72d |

Both WESM JSON member hashes, all manifest-listed standard and project metadata file lengths/hashes, the native window hash, and the paired array hash were checked against their manifests. The full WESM CSV and full source rasters were not retained in these ZIPs and were not independently rehashed this run. Artifact retention is finite; preserve these identifiers and digests even after expiry.

WESM target: work unit 300051, project 300049, QL1, 0.5 m, EPSG:3744/5703, GEOID12B, collection 2018-12-30–2019-03-18. Original tile sidecar names NAD83(HARN) / UTM 14N and says original resolution and spatial reference; its current TIFF header agrees horizontally. Standard x37y418 sidecar names NAD83 / UTM 14N, same collection dates, publication 2023-02-06; it does not resolve the standard tile's realization or conversion operation. The earlier delivered IMG header discrepancy and old QA ID 193478 remain unresolved. Refer to [project evidence](gray-terrain-validation.md) and [USGS product definitions](https://www.usgs.gov/3d-elevation-program/about-3dep-products-services). Shared lineage prevents treating inter-product differences as independent ground accuracy.

## Freeze before acquiring additional rasters

Use existing standard x37y418 and its checksum. Inventory original tiles intersecting the following candidate windows plus a 5 m support margin using authoritative listings and headers, not inferred filenames. Keep a maximum of four native tiles and one standard tile in temporary staging, no production assets. Set a 512 MiB per-tile and 2.5 GiB aggregate download ceiling; stop and record any missing or changed inputs. Record exact sizes, digests, ETags where present, sidecars, native transforms, masks, coordinate operation, library versions and manifest of candidate windows. Do not silently switch acquisition dates or fill gaps.

Fixed original control window: center (372500, 4177500), 128 m square in the native grid, already observed; this is a reproduction case, not independent validation. Additional checkpoint-neighborhood windows: center on the published BE003 and HG007 positions in the contractor report (Table 13; pin PDF hash d05680849263da28a0855f4c98cb0982d58e01d4d3559cdbaad52c8c76d286cb; deduplicate HG007). Verify the table CRS before choosing tile centers. These are control-neighborhood comparisons only. A checkpoint is not necessarily a road surface or a sight-line endpoint; do not use the project report's DEM residual as a newly surveyed observation.

For additional contrasting terrain within common verified coverage: lay out nonoverlapping 128 x 128 m standard-grid windows, anchored to the standard raster's upper-left pixel center grid (stride 128 pixels); exclude a 5 m border of each native tile and any window with incomplete three-by-three gradient support. Compute slope from centered differences on the **standard product alone**, before computing paired residuals. Select one lowest and one highest median-slope window (ties by row then column), excluding the original and checkpoint neighborhoods. For crest behavior, use a verified road-aligned profile if available; otherwise select a terrain-only ridge proxy using maximum positive center-minus-mean-of-endpoints at +/- 25 m along either grid axis, choosing the largest score with row/column/axis tie order. Label as terrain curvature proxy, not road crest. If no positive score, report no eligible proxy. Do not use crash counts or residuals to select any window. Persist the chosen window coordinates and gradient/curvature scores before running comparisons.

## Comparison and interpretation

- H1: standard EPSG:26914 numeric positions interpreted as NAD83(1986), transformed to EPSG:3744 by the previously pinned NADCON5 grid and explicit pipeline (no network grids, no vertical adjustment).
- H0: identical numeric east/north values used to sample the original grid as a diagnostic; not an assertion of CRS equivalence.
- For both, standard pixel centers, native four-neighbor bilinear interpolation, original masks and finite values. Compare on the intersection of valid support from BOTH hypotheses. Report each individual support count and common-support count; do not substitute missing cells or extrapolate. Same data, same locations, same output precision; no fitted offsets or parameter search.
- Report signed mean, median, RMSE, absolute P95 and max by window, and horizontal shift magnitude; include directional slope components, local curvature, and counts. Report pooled results separately from equally weighted window summaries. Do not use pixel independence for confidence intervals or infer a datum from lower RMSE. Compare whether the result varies with slope orientation and curvature.
- If checkpoint CRS/height definition is established, report native and standard residuals to the *published* heights separately as historical project consistency checks, not fresh ground truth. If unverified, omit residuals and retain the blocker.
- No pass/fail threshold for selecting a datum from these data. Retain competing hypotheses until USGS conversion records and independent field control are available. No actual directional SSD/ISD classification, public risk ranking or historical crash causal attribution.

## Unsent source clarification for owner review

Ask USGS NGP for the standard x37y418 production record: source tile list and edition, horizontal realization and coordinate operation (or confirmation that only labels changed), vertical reference and geoid, resampling kernel and pixel registration, handling of NoData and seams, original IMG to GeoTIFF conversion history, and relationship if any between QA work-unit 193478 and current WESM 300051. Ask for source documentation, not a suitability endorsement. No contact initiated.

Coordinator owns bounded acquisition and diagnostics; independent GIS reviewer checks exact commit, masks, operation and results; owner/field team verifies roadway geometry and survey control. Formal review and methodology/release approval remain required. Selection procedure, download caps and diagnostic strata are coordinator choices; no new comparison windows have been acquired or executed at preregistration.
