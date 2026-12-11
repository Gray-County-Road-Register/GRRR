# Road safety acquisition — draft, not deployed

A separate scheduled Cloudflare Worker, independent of the intake gateway. No public HTTP API, no changes to the existing road registry, and no production database writes. Use a private R2 bucket for versioned research snapshots until a reviewed PostGIS import is authorized.

## Sources and initial evidence
- NG911 public release: https://www.arcgis.com/home/item.html?id=a922f0fa907845a19c4e664055347c61
- Road source pinned to the same feature layer as data/gray-roads-manifest.json (1,985 candidate features, 2026-12-05).
- KDOT fatal and suspected serious injury crashes: https://services1.arcgis.com/q2CglofYX6ACNEeu/ArcGIS/rest/services/Highest_Severity_by_Crash/FeatureServer/1 (2016–2020 source; user-provided export contains 38 unique records, 34 georeferenced; live count not confirmed).
- Comparison source: https://services1.arcgis.com/q2CglofYX6ACNEeu/ArcGIS/rest/services/Intersections_2023/FeatureServer (state highway and some connecting routes, not full county network).
- Investigate RuralIntersectionPoints and SHSP_Crash_summary_2023 in the KDOT public services directory; layer schemas and countywide coverage not yet verified. Do not mix overlapping datasets without crosswalk and deduplication. Request all-severity 2016–2025 KDOT records and available later updates.
- Check source terms and 23 USC 407 applicability with counsel before external publication or legal use. KDOT dashboard data is not a substitute for engineering investigation.

## Intersection candidates
Exact shared endpoint after rounding coordinates to 7 decimal places in WGS84, at least three legs and two distinct segment IDs. Baseline analysis of the repository snapshot yielded 954 candidates (463 three-leg, 478 four-leg, 13 five-leg); after the duplicate-vertex fix (3 segments end in a repeated vertex) the live 2026-12-11 acquisition yields 955 (463 three-leg, 479 four-leg, 13 five-leg). This is not a surveyed inventory. NG911 topology can include grade-separated crossings; proximity is not proof of an intersection or crash causation. Interior crossings, imperfectly snapped endpoints, missing roads, actual traffic control and ownership require separate verification. Do not treat the reported crash city as a municipal boundary; use authoritative municipal polygons and jurisdiction records before rural classification.

## Local runtime check

Run these commands from the repository root with Node 22. The second suite loads the configured entry module in workerd, intercepts ArcGIS requests with synthetic features and checks the scheduled run's manifest in temporary local R2.

```sh
node --test safety-worker/worker.test.mjs
npm install --no-save --no-package-lock --ignore-scripts --no-audit --no-fund wrangler@4.173.1 miniflare@5.20261208.1
node --test safety-worker/runtime.test.mjs
```

## Acceptance and deployment
1. Run `node --test safety-worker/worker.test.mjs` with Node 22. Confirm live source identity, schema, counts, all returned IDs, historical coverage, null coordinates and the known upload. Review privacy/data terms and candidate limitations.
2. Provision private R2 bucket `grrr-road-safety-private` within the GRRR Cloudflare account. Keep R2 public access disabled, no public route. Do not reuse the intake gateway's credentials.
3. Deploy using `npx wrangler deploy --config safety-worker/wrangler.toml` from repository root after review. Cron: Sunday 11:00 UTC. No production deployment by this PR.
4. Verify an actual scheduled collection succeeds and inspect the private manifest and checksums. The Worker rejects missing historical years, fewer than 38 crashes or 34 located crashes, and road counts more than 10% below the previous snapshot (initial baseline 1,985). On repeat runs it verifies the previous crash file against its SHA-256 digest and checks each accepted ACCIDENT_KEY for removal or loss of geometry. Review legitimate corrections manually. If the previous file is missing or damaged, restore it from a verified copy matching the manifest before retrying.
5. Plan controlled PostGIS ingestion with stable source keys, immutable source history, road crosswalk and candidate review; compare road ownership, municipal boundaries, intersection control, and crash points. Do not publish raw records, report links or personal attributes; expose only reviewed fields/aggregates. A public map and all-severity crash analysis are separate follow-up work.

The worker retrieves direct ArcGIS REST JSON/GeoJSON rather than scraping the dashboard. It checks ID inventory before and after paging, county filters, source identity and geometry; it retains null crash geometry. It does not certify source completeness, classify municipal vs rural crashes, import to production Supabase, or calculate safety risk. The source coverage is historical and may never update; a new current source must be validated before adding it.

The Worker writes three payloads and a run manifest before publishing `latest.json`. The first publication requires an absent pointer. Later publications require the ETag read at the start of the run. If another run wins, retry the entire acquisition against the new baseline. Partial or conflicting runs can leave unreferenced objects. Preserve accepted snapshots and check manifest references before cleanup.

## Operating requirements and cost
- Use Workers Paid and measure CPU on the first scheduled run. The [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) allow 10 ms on Free and 15 minutes for weekly Paid cron invocations. Local Node timings are estimates. At current volumes each run makes 32 ArcGIS requests (3 metadata, 8 inventory and 21 feature requests), 1 R2 read on the first run or 2 thereafter, and 5 R2 writes.
- Enable R2 before provisioning. At about 1.8 MB per run, 52 successful runs add about 93 MB and 260 writes per year. Confirm account-wide usage before estimating charges. No lifecycle rule is set. Snapshots accumulate until a retention policy is approved.
- The stored crash records include all source fields (including REPORT_IMAGE_LINK, DRIVER_AGES and dates). Keep the bucket private and never expose it through a public route or r2.dev URL.
