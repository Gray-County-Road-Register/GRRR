# Gray County traffic context

Scope for #56 and #60. Build a separate research snapshot using the same road registry as the weekly safety map. No production release, automatic exposure assignments, new crash system or changes to the Cloudflare intake.

## How the inputs differ

| Input | Use | Limit |
| --- | --- | --- |
| [KDOT state AADT](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/AADT_Flow_Map/FeatureServer) | Annual average daily vehicle estimates, route events, truck fields and vintage | Adjusted short counts or permanent stations. Some truck counts are inferred. |
| [KDOT local AADT](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/AADT_NonState/FeatureServer) | Selected county and city arterials and collectors | No blanket gravel-road coverage. Truck factors are statewide and 66 of 67 pilot records lack both truck fields. Retain nulls. |
| [KDOT posted speeds](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Speed_Limits/FeatureServer/0) | Route-specific regulatory values | No measured vehicle speeds, percentile speeds or historical assumption. |
| [BTS truck GPS sample](https://data.bts.gov/d/77a8-zryr) | Experimental 2025 county-to-county movement bands and travel-time percentiles | Origin and destination can involve many routes. No exact flow, through-traffic coverage or road speeds. Preserve move bands as categories. |
| [BTS daily mobility](https://www.bts.gov/daily-travel) | Independent historical county trip estimates from weighted mobile-device samples | Discontinued. Retain gaps. Full months only. No vehicle counts or intersection movements. |
| [FRA crossing inventory](https://data.transportation.gov/d/m2f8-22s6) | Current public at-grade highway crossings, dated traffic estimates and railroad activity | Road counts may reuse state sources. Original count year controls. The latest revision can describe old counts. |
| [FRA crossing reports](https://data.transportation.gov/d/7wn6-i5b9) | Independent railroad reporting since 2008, grouped by incident calendar year at source | Report totals can overlap police files. Do not add to KDOT totals. No microdata. Treat missing years as unknown. |
| [FHWA permanent stations via NTAD](https://services.arcgis.com/xOi1kZaI0eWDREZv/ArcGIS/rest/services/NTAD_Travel_Monitoring_Analysis_System_Stations/FeatureServer/0) | Check station locations within the [Census county polygon](https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1) | State-supplied inventory. No continuous station point mapped in Gray County in this snapshot. Outside stations cannot replace local measurements. |

## Refresh

The read-only workflow runs on relevant PR changes. Scheduled runs start after merge to the default branch, Sundays at 12:35 UTC. A manual run is also available on the default branch. It stages summaries independently of the 13:23 UTC weekly KDOT map. There is no automatic publication, production write, API token or paid service. Use a fresh directory with Python 3.12 and the workflow's pinned dependencies.

```sh
export PROJ_NETWORK=OFF
out=$(mktemp -d)/traffic
(cd safety-preview && python -m unittest -v test_traffic_sources test_tmas_probe test_traffic_count_dates) &&
python safety-preview/traffic_sources.py "$out" &&
python safety-preview/tmas_probe.py "$out" &&
python safety-preview/traffic_analysis.py "$out" data/gray-roads.geojson
```

The local output contains the fetched subsets, per-request metadata and SHA-256 digests, candidate links and review summaries. On Actions only the validated summary, checksums, full-month series and public station diagnostic are retained (21 days). Preserve approved snapshots separately. Failure leaves prior artifacts and the public map untouched. Review any change against the pilot hashes, source terms and codebooks before adopting a new baseline. Plateaus may indicate stale sources. The annual freight dataset is pinned to 2025 and a new annual ID requires deliberate review. The rolling KDOT layer cannot reconstruct earlier years. Compare event IDs and years before any incremental use.

## Spatial and temporal review

Fetch KDOT IDs intersecting the county envelope, retrieve in batches and clip to GEOID 20069. Keep positive-length intersections including potential border fragments. Original route measures refer to source events, even if only part of the geometry survives. A feature count is not a road count or mileage. Confirm jurisdiction against route and county evidence.

Project geometry to EPSG:6468, Kansas South. The configurable research choice in this version is a 15 m corridor with flat ends. A candidate needs at least 50 m and half of a registry segment in that corridor. This drops short segments and can include parallel roads or exclude split events. The calculation tests proximity only. Every match remains unaccepted. Check route identity, alignment, lane direction, event limits, jurisdiction, validity dates and count year before considering any exposure use. Resolve overlaps separately. Keep all unmatched segments unknown. Do not infer statutory speed from missing limits.

For rates, require verified site volumes, date coverage, valid exposure denominators, permission and independent review. Obtain crash timing and movement data through the separate #60 process. Do not multiply county device trips by road AADT to estimate seasonal volumes. Do not expose small crash cells, precise incident locations or movement traces.

## AADT date provenance

KDOT [mileage and travel methodology](https://www.ksdot.gov/about/our-organization/divisions/planning-and-development/traffic-data-reports/mileage-and-travel-in-kansas) describes annual estimates derived from short-duration counts on multi-year cycles and long-term trends. **AADTCountYear is the estimate year**, exposed as `estimateYears` with the legacy `countYears` alias retained. `AADTCountDate` is a separate source-reported integer epoch-millisecond field; the original value remains in the private staged feature. `countDateProvenance` aggregates UTC representations, provider time-reference metadata (null if absent), missing/invalid/future/nominal-candidate/ambiguous counts, and earlier/same/later-year diagnostics. UTC decoding is not a claim about the source's local calendar or physical date.

The December 17 pilot and December 20 native cohort (reconciled via matching recovery hashes; see #56) contain 33 state events encoded at Jan 1 2025 00:00 UTC and 67 non-state events at Jan 1 2025 06:00 UTC. These source-specific patterns are only nominal-year-date candidates. A blanket Central Time conversion would incorrectly move the state marker into 2024. Other valid encodings remain ambiguous, and earlier-year markers are reported separately rather than treated as physical counts. Missing, invalid and future values are not repaired or inferred. Source effective dates, edits, LRS, estimate years and reported dates never constitute physical-count evidence. The production pipeline supplies no reviewed measurement evidence, so verified physical dates remain zero and all physical dates unknown. A future separately reviewed, event/layer/estimate-year-scoped evidence input may establish a measurement date; the fixture tests only demonstrate that interface, not actual KDOT evidence. This does not accept a road link, enable rates, authorize redistribution or change the artifact allowlist. The weekly safety refresh remains separate.
