# GRRR road safety preview

This standalone Leaflet map uses the GRRR road snapshot and shared junction derivation. The offline preview runs locally. The [public safety page](../safety/) uses the reviewed snapshot in `release.json`. Run `node safety-preview/build.mjs --release` after installing dependencies to regenerate the static page and registry segment index. The public build makes no network requests and includes zero observations as of this snapshot. The main registry continues to show current published observations. The build reads public KDOT data once. The resulting file embeds the map libraries and display data and works offline.

## Weekly public refresh

Weekly KDOT map runs Sundays at 13:23 UTC on main. Use Actions → Weekly KDOT map → Run workflow on main to retry. It queries the public all-severity KDOT layer and mapped KDOT highway projects. [Highway work and crashes](../docs/highway-work-zones.md) explains the filters, coverage and comparison. Every successful check updates the UTC retrieval time even when records stay the same. A retrieval time does not indicate when KDOT last processed reports.

The workflow checks source inventories and the previous release, rebuilds locally, and tests the outputs before committing the release, generated map and two public JSON indexes together. It explicitly requests a branch Pages build and compares all three live files with the validated build. A concurrent main update prevents a stale push. Failed retrievals and validation leave the previous files intact. A failed Pages build leaves the prior deployment serving. If verification fails, inspect the run and Pages status before retrying. To undo a bad published snapshot, revert the refresh commit and review the source before enabling further runs.

Review is required for a missing retained year, over 5% overall loss after rolling expiry, over 25% growth, a yearly loss exceeding both two reports and 10%, or over ten additional unmapped records. The rolling comparison allows years older than ten years before the current year to expire. Public observation queries are excluded from the scheduled job.

## Run locally

From the repository root with Node 22 and npm, choose a new output path outside the checkout.

```sh
npm ci --prefix safety-preview --ignore-scripts
npm test --prefix safety-preview
node safety-preview/build.mjs ../GRRR-Road-Safety-Preview.html
```

Open the HTML file in a browser. The initial road network view previews GRRR's road search and section selector. Select the **Road safety map** thumbnail in the right pane (below the map on phones) to open the separate safety view. **Back to roads** restores your road selection. The two maps keep independent zoom and filter state while the file is open. Append `#safety` to jump directly to safety.

Select a cluster to zoom, then select a point for its year, severity, approximate location and nearest road and junction. Use the year bars or selector and severity checkboxes to filter both markers and heatmap. Enable **Candidate intersections** to see road names, approaches and the count of filtered crashes within 250 m. The count is proximity to a rounded point and can include a crash near more than one junction. Heat intensity varies by zoom and does not account for traffic volume.

Select a road line or use either section selector to open the lists below the map. Each rounded crash point is matched to its nearest GRRR segment within 100 m. This estimate can be ambiguous near intersections. More distant points still appear on the map. The safety map list follows the active crash filters. The road network list covers all mapped years.

The builder reads the same public GRRR observation view as the website using the published client configuration. Only exact NG911 segment matches are included. Observation dates, categories, conditions and descriptions are captured at build time and are independent of crash filters. An unavailable feed stops the build to avoid reporting a false zero. The offline file contains no client credentials.

## Gray County source check · December 11, 2026 UTC

The public [KDOT Crashes in Kansas item](https://www.arcgis.com/home/item.html?id=b79862ee9eaa46fa87d8afb8191b3834) points to [Transportation/Accidents, layer 0](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Accidents/FeatureServer/0). The [service description](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Accidents/FeatureServer) describes a rolling ten years plus the current year. KDOT maps reports with estimated locations. Reporting thresholds, late reports and missing locations limit completeness.

- The live county query returned 1,012 distinct keys, 641 state-system and 371 non-state. All had geometry. Five property-damage-only points in 2023–24 fell far west near 101.54° W. A buffered road extent excludes them pending source review. A county polygon and jurisdiction review are still needed for boundary cases.
- Of the 1,007 mapped records, 24 were fatal, 65 suspected serious injury, 152 other injury and 766 property damage only. The 37 records for 2026 represent a partial year. Counts can change on rebuild.
- A separate key comparison against the public [2016–20 high-severity layer](https://services1.arcgis.com/q2CglofYX6ACNEeu/ArcGIS/rest/services/Highest_Severity_by_Crash/FeatureServer/1) matched 35 of its 38 records, including one previously unlocated crash. All 35 comparable fatal or suspected-serious records in the newer layer matched. Combining the two totals would double-count events. The preview uses only the newer layer.
- GRRR's 1,985 public NG911 centerlines yield 955 shared-endpoint candidates. Grade separation, controls, ownership and actual intersection involvement require independent review. Town labels use [Census TIGERweb incorporated places](https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Places_CouSub_ConCity_SubMCD/MapServer/4).

## Review boundary

The builder checks count and ID inventories before and after paging and rejects duplicate keys and unknown severity pairs. The public map retains rounded coordinates, year, severity and derived matches including state-system status, work-zone flags and project associations. The original crash day, source coordinates and keys stay out of the published release. Rounding to 0.001° reduces precision but does not establish anonymity. Keep new previews local until their data has been reviewed for release. No R2 credentials, archive access, production write or publication step is required.

Before refreshing the public snapshot, review KDOT terms and the source item's 23 USC 407 notice, location precision, corrections and small-count disclosure. For complete totals including unlocated records, request a Gray County extract and codebook through [KDOT Safety Data](https://www.ksdot.gov/about/our-organization/divisions/transportation-safety/safety-data). Ask for stable crash identifiers, location quality, year, severity and road system, plus the reporting cutoff and permitted redistribution terms.
