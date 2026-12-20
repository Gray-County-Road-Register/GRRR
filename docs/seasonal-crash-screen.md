# Do more reported crashes occur during the growing season?

**Gray County, Kansas · 2016–2025 · exploratory screen**

**Expanded pilot** — [Five terrain tiles, additional 2025 harvest evidence and an interactive sight-line model](seasonal-visibility.md).

**Follow-up** — [Compare the same junctions across crop rotations and examine terrain at road corners](rotation-screen.md).

Intersection-flagged reports were about **19% more frequent per day in July through September** than during the rest of the year. Countywide reports were about 1% less frequent per day. The intersection estimate is imprecise. It is consistent with anything from about 11% fewer to 60% more reports per day under a simple count model. This comparison cannot separate crops, terrain, traffic volume, harvest activity or other seasonal factors.

[Annual pilot](annual-safety-pilot.md) · [Aggregate results and verified regional observations](../safety-preview/research/season-reference.json) · [Analysis code](../safety-preview/research/season.py) · [Read-only source check](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49394856346)

[How seasonal traffic assumptions change the county and crop comparisons](traffic-exposure-sensitivity.md)

## County reports

The [public KDOT service](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Accidents/FeatureServer/0) returned 1,012 Gray County reports. We excluded 37 reports from partial 2026. The **975** remaining reports include five outside the map extent. This analysis uses county attribution and the source's intersection flag. The [annual map analysis](annual-safety-pilot.md) uses rounded spatial proximity. Its 1,007 mapped reports include partial 2026 and exclude the five outside the extent.

| Group | July–September, 920 days | Other months, 2,733 days | Reports per 100 days, window vs. other | Ratio (approx. 95% interval) |
| --- | ---: | ---: | ---: | ---: |
| All reports | 244 | 731 | 26.52 vs. 26.75 | 0.99 (0.86–1.15) |
| Intersection flag set | 63 | 157 | 6.85 vs. 5.74 | 1.19 (0.89–1.60) |
| Intersection flag unset | 181 | 574 | 19.67 vs. 21.00 | 0.94 (0.79–1.11) |

Counts are for all severities. The primary contrast is July–September against all remaining months of the same years. All four windows were specified before retrieving the counts. A calendar day is the denominator. Actual vehicle entries, turning movements and miles traveled are unknown. The other months include harvest, winter wheat and different weather conditions. They cannot be treated as a crop-free control.

| Intersection flag set | Reports in window | Reports outside | Ratio | Approx. 95% interval | Years higher in window |
| --- | ---: | ---: | ---: | ---: | ---: |
| July–September | 63 | 157 | 1.192 | 0.890–1.597 | 6 of 10 |
| August–September | 41 | 179 | 1.143 | 0.814–1.604 | 6 of 10 |
| July–October | 85 | 135 | 1.240 | 0.946–1.627 | 7 of 10 |
| June–August | 68 | 152 | 1.329 | 0.998–1.769 | 7 of 10 |

Dropping one year at a time gave a primary ratio of 1.09–1.25. The overlapping windows reuse the same records. Treat them as sensitivity checks. All intervals include 1. The intervals use the independent Poisson approximation on the log scale with standard error √(1/n₁ + 1/n₂). Clustering, unusual years and reporting changes may widen uncertainty. There is no correction for multiple comparisons.

The intersection group uses `EA_INTERSECTIONS = 1`. We checked that both intersection and local flags were binary. Only one value of `URBAN_INDICATOR` appeared among the 220 intersection-flagged reports. That variable cannot separate towns from open countryside in this set. Only 30 reports had both intersection and local-road flags. The primary local comparison failed the minimum of ten per period. The visibility flag also had a sparse category. Neither flag establishes that a crop obscured a driver's view.

## Southwest Kansas corn timing

The [USDA Kansas archive](https://www.nass.usda.gov/statistics-by-state/kansas/publications/crop-progress-and-condition/historic) provides regional observations. Eight dated reports were checked for title, publication week, district ordering and all ten entries in the selected row. The Southwest column is distinct from the statewide column. Each URL and file digest is preserved in the [evidence](../safety-preview/research/season-reference.json).

| Corn stage | Southwest district in 2024 | Southwest district in 2025 |
| --- | --- | --- |
| Silking | 47% on July 14, 65% on July 21 | 38% on July 20, 67% on July 27 |
| Harvested | 40% on Sept 22, 57% on Sept 29 | 14% on Sept 21, 17% on Sept 28 |
| September days inside the regional proxy | 22–28 | 28–30 |

For a timing example we count days from the first date at least 50% of district corn had reached silking up to, but excluding, the first date at least 50% was harvested. We bracket each crossing between consecutive weekly reports. The eight observations available for this initial check left the 2025 end date open. The [later November observation](seasonal-visibility.md#district-timing) now bounds the range while preserving the gap after September. The [calendar adapter](../safety-preview/research/crop_calendar.py) retains that uncertainty and pairs each interval only with the same year's annual pilot composition. Corn accounted for about 2.2% of pooled pilot cell centres in 2024 and 13.2% in 2025. These fractions include overlapping 250 m windows and all land classes.

A district threshold cannot establish crop height, planting dates or a blocked ray at an individual corner. The eight source checks cover two crop years. The remaining pilot years have no assigned seasonal calendar. The ten-year county comparison above uses fixed months throughout. It does not assign district stages to crashes or weight county crashes by the 24 pilot junctions.

## Reproduction and next test

The code requests server-side counts only. It reads no individual crash records, coordinates or driver information. The query checks county totals before and after retrieval, independently reconciles grouped annual counts and repeats the monthly query. The two live comparisons produced the same aggregate digest. The published GRRR data and its weekly refresh are unchanged.

With the pinned crop-evidence checkout from [PR #61](https://github.com/Gray-County-Road-Register/GRRR/pull/61) at `8f7fb64f61c626e8a60092463c09d2d853bd687c`, run the following from the research branch root. The first command replays source-checked regional observations offline. The other two commands issue live requests. The final command requires pypdf 5.9.0.

```sh
python safety-preview/research/crop_calendar.py ../crop-evidence
python safety-preview/research/season.py
python safety-preview/research/crop_calendar.py ../crop-evidence --live
```

The rolling KDOT feed will eventually drop 2016. Review any change in coverage before comparing a new run. The frozen summary supports arithmetic checks after that point.

To test the actual hypothesis, compare the **same approach at the same junction** during similar weeks across years when the adjacent field rotated between tall crops and shorter cover. Classify the terrain-only sight line first, then measure the change when a dated crop scenario is added. Compare these changes across terrain groups, including approaches with no reported crashes. Verify jurisdiction and traffic control independently. Use counts of vehicles entering each approach, weather, daylight, harvest traffic and reporting coverage before estimating risk. This requires reviewed terrain references, dated field evidence, better crash locations, movement and traffic data, and the review gates in [#56](https://github.com/Gray-County-Road-Register/GRRR/issues/56) and [#60](https://github.com/Gray-County-Road-Register/GRRR/issues/60).
