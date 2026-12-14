# Do summer crash counts change when the crops around a junction change?

**Gray County, Kansas, 2016–2025** · [County seasonal comparison](seasonal-crash-screen.md) · [Aggregate results](../safety-preview/research/rotation-reference.json) · [Input checksums](../safety-preview/research/inputs.json)

**Expanded pilot** — [Five terrain tiles, additional 2025 harvest evidence and an interactive sight-line model](seasonal-visibility.md).

## What changed at the same junctions

At 467 candidate junctions, **10 crashes were reported nearby in July–September of years with more corn and sorghum, compared with 14 in years with less**. The rest of the year showed a similar difference. The data do not show a distinct summer increase in the broad crop comparison. They are too sparse to rule out a meaningful increase at particular corners.

| Reports within 250 m | Higher cover | Lower cover | Higher / lower per site-day | Approximate 95% interval |
| --- | ---: | ---: | ---: | ---: |
| July–September | 10 | 14 | 0.71 | 0.32–1.61 |
| Remaining months | 24 | 35 | 0.69 | 0.41–1.15 |
| Full year | 34 | 49 | 0.69 | 0.45–1.07 |
| Full year, intersection flag only | 13 | 27 | 0.48 | 0.25–0.93 |

**The seasonal comparison is the key test.** Divide the summer ratio by the rest-of-year ratio to ask whether the higher-cover years look different specifically in summer. The answer was **1.04**. A value of 1 would mean the same pattern in both seasons. The approximate interval of **0.40–2.73** spans large changes in either direction. Omitting any one of the five two-year periods left fewer summer reports per site-day in the higher-cover years. The full-year direction also held.

The narrower intersection-flagged subset had fewer reports in higher-cover years over the full year. Its seasonal breakdown fell below the reporting threshold. The full-year difference alone cannot isolate a growing-season effect or establish that crops protect drivers. The earlier [county comparison](seasonal-crash-screen.md) included all intersection-flagged reports countywide and asked about the time of year regardless of local crops. This analysis asks a different question in a selected set of locations.

## How locations and years were paired

1. Start with all 955 GRRR junction candidates. Keep 550 with three or four legs, unverified grade and no other candidate within 700 Kansas South grid metres. This separates the 250 m search areas, even with the 75 m allowance used for checking rounded map points. Controls, jurisdiction and actual movements remain unverified.
2. At each site measure the share of **all** native crop raster cell centres within 250 grid metres classified as [corn or sorghum](https://www.nass.usda.gov/Research_and_Science/Cropland/SARS1a.php) (codes 1 and 4). This counts annual mapped classes. A lower-cover year can still include tall crops. Crop height and field boundaries remain unknown.
3. Compare 2016/17, 2018/19, 2020/21, 2022/23 and 2024/25 separately. Both years in each pair use the same resolution, 30 m through 2023 and 10 m thereafter. Require a change of at least 15 percentage points, chosen before retrieving proximity counts. Partial 2026 is excluded.
4. Of 2,750 possible pairs, 1,391 qualified and 1,359 fell below the threshold. No pair lacked complete crop coverage. Eligible pairs by period were 290, 276, 270, 278 and 277. The average shares were 47.5% and 15.9%. The higher-cover year came first 559 times. The later year was more often the higher-cover year, so trends in traffic, reporting or crops could influence the comparison.
5. Keep every matching pair, including years with zero crashes. Each side contributed 1,391 site-years and 127,972 July–September site-days. For the rest of the year the denominators were 380,088 and 380,235 site-days, accounting for leap days.

Only pooled spatial counts were requested from the [KDOT service](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Accidents/FeatureServer/0). The query used 250 m around groups of public junction coordinates. The existing public rounded points supplied a separate consistency check. All 20 annual group counts fell inside their expected ranges. Pooled bounds were 32–39 and 47–55. These checks cannot verify the approach or the accuracy of a reported crash point. Three runs produced the same count digest.

A site-day counts a location observed for one day. We have no daily vehicle counts. The descriptive intervals use independent Poisson counts with log-ratio variance equal to the sum of the reciprocal counts. Repeated sites, shared years, multiple comparisons, weather, road changes and farm traffic limit this approximation. We suppress seasonal splits on both sides when a component contains fewer than ten reports. We retain no individual crash records from these queries.

## Does the result change if we focus on corners?

The second test measured crops only in 50 m discs between road approaches, using the geometry described below in the crop grid. It retained 544 of 550 sites with at least two qualifying discs and no overlaps among them. The 1,678 discs were fixed across years. At each junction, we pooled cell centres across these discs before applying the same 15-point threshold. **The 250 m crash search remained unchanged.** No individual report was linked to a specific movement or corner.

This left **1,527 paired comparisons at 477 junctions**. The average higher and lower crop shares were 56.2% and 12.3%. Each side contributed 140,484 summer site-days. All 20 annual spatial counts reconciled. The broad and corner samples overlap, so their counts cannot be added together.

| Reports near junctions with a change in corner cover | Higher cover | Lower cover | Higher / lower per site-day | Approximate 95% interval |
| --- | ---: | ---: | ---: | ---: |
| July–September | 12 | 15 | 0.80 | 0.37–1.71 |
| Remaining months | 30 | 32 | 0.94 | 0.57–1.54 |
| Full year | 42 | 47 | 0.89 | 0.59–1.36 |
| Full year, intersection flag only | 20 | 24 | 0.83 | 0.46–1.51 |

The summer ratio relative to the remaining months was **0.85** (approximate interval **0.34–2.11**). Neither the summer nor the full-year direction held through every omission of one two-year period. The apparent full-year difference in the intersection subset of the broad comparison also weakened. There is too little evidence to conclude either a summer increase or a protective effect. This sensitivity test was added after the broad comparison.

## Where terrain and a crop change coincide

On one elevation tile, 24 candidate junctions yielded 117 possible arm pairs. We excluded 41 for geometry, leaving **76 corners**. Following each road part for 150 grid metres, we joined the two endpoints across the corner. The two arms had to form an angle from 70° to 110°, and each endpoint had to be at least 135 grid metres from the junction. We applied the geometry test independently in each native grid, matching by the two road parts.

We compared the raw elevation cells along the middle half of that line with both endpoint intervals. A higher middle requires every included middle cell to exceed both endpoint intervals. The lower-middle rule is the reverse. Other profiles include mixed or tied values. The crop test used a 50 m disc at the line midpoint, requiring corn and sorghum to move between at most 10% and at least 50% of cells in a paired period, in either direction.

| Raw elevation pattern | Corners | Corners with at least one crop change | Changes across paired years |
| --- | ---: | ---: | ---: |
| Middle higher than both ends | 6 | 2 | 3 |
| Middle lower than both ends | 11 | 6 | 10 |
| Other | 59 | 22 | 35 |
| Total | 76 | 30 | 48 |

All 380 corner comparisons had complete crop coverage. A 50 m disc contains few cell centres at 30 m resolution. Requiring both thresholds to hold even if one cell in either year were reclassified reduced the qualifying corners from **30 to 15**. Of the two higher-middle corners with a large crop change, **one** still qualified. This simple sensitivity check does not account for multiple classification errors, positioning errors or differences between annual land cover and conditions on a crash date.

**What to verify in the field.** The two original higher-middle corners with a crop change are sensitive to the test distance. The [expanded pilot](seasonal-visibility.md) also found that the 30 m imagery is too coarse for the one-pixel rule at these higher-middle corners. Use paired observations before and during canopy growth to test the hypothesis. Include comparable higher-middle corners without a crop change and lower or mixed corners with a change. Check actual lanes, control, grade, crop height, setbacks and visibility in both directions. A higher middle can be a very small elevation difference. These groups do not classify any corner as obstructed or safe.

The [terrain pilot](annual-safety-pilot.md) uses the embedded EPSG:26914 geotag provisionally. Project documentation reports EPSG:3744. Vertical reference, units, timing and field control require verification. This diagnostic assigns no crash to a particular corner. The geometry, crop windows and thresholds are exploratory choices. Estimating a combined effect requires verified terrain, dated vegetation, approach movements, exposure and the [additional records](https://github.com/Gray-County-Road-Register/GRRR/issues/60).

## Reproduction

[First matched run](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49404602537) · [Repeat and terrain run](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49405458434) · [Corner sensitivity run](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49406106411)

Use the [pilot prerequisites](annual-safety-pilot.md#repeat-the-checks) and the pinned wp1 checkout. The default checks test the stored aggregates without downloading rasters. For live verification, run the following once from the repository root with a fresh staging directory outside the checkout.

```sh
python safety-preview/research/stage.py ../annual-staging
python safety-preview/research/rotation.py ../annual-staging ../grrr-wp1
python safety-preview/research/corners.py ../annual-staging ../grrr-wp1
python safety-preview/research/corner_rotation.py ../annual-staging ../grrr-wp1
python safety-preview/research/check_rotation.py ../annual-staging
```

The pinned archives expire December 21, 2026. Retain verified inputs separately or reacquire and review new checksums before repeating after expiry. The KDOT feed rolls forward. The live comparison stops on changed inputs or inconsistent counts. The public map and scheduled acquisition remain unchanged.
