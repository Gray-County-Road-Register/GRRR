# How much would seasonal traffic change the comparison?

**Gray County, Kansas · 2016–2025 · sensitivity analysis**

July–September had **19.2% more intersection-flagged reports per day** than the other months. If daily intersection entries were also 19.2% higher, the two periods would have the same number of reports per entry. We do not know how many vehicles entered these intersections.

The county comparison includes every road system. The local intersection sample remains too small for this July–September comparison. The separate crop analysis counts reports near candidate junctions, including reports without an intersection flag. Neither comparison identifies a crash caused by a crop or terrain feature.

## County intersection reports

[County aggregates](../safety-preview/research/season-reference.json) include 63 reports in 920 July–September days and 157 in the other 2,733 days. Let F be the assumed ratio of daily vehicle entries in the selected months to daily entries the rest of the year. The hypothetical report ratio per entry is `(63 / 920) ÷ (157 / 2733) ÷ F`.

| Assumed change in daily entries | Hypothetical ratio per entry | Approximate 95% interval at that assumption |
| --- | ---: | ---: |
| −10% | 1.3245 | 0.9888–1.7742 |
| Equal | 1.1920 | 0.8899–1.5968 |
| +10% | 1.0837 | 0.8090–1.4516 |
| +20% | 0.9934 | 0.7416–1.3306 |

The daily volume increase that would put the point estimate at one depends on the [calendar window](seasonal-crash-screen.md). It is 14.3% for August–September, 24.0% for July–October and 32.9% for June–August. The windows overlap. The observed report counts are already consistent with equal rates under the simple model assuming unchanged daily traffic.

## Crop rotations at the same sites

For the [paired analysis](rotation-screen.md), use the same calculation twice, first for higher-cover years and then for lower-cover years. Divide the first seasonal report ratio by the second. Here F is also a ratio of ratios. It equals the summer-to-other-months ratio of daily traffic in higher-cover years divided by that ratio in lower-cover years. A uniform seasonal increase in both groups cancels. For example, a 26% increase versus 20% gives F = 1.26 ÷ 1.20 = 1.05.

| Hypothetical F | Broad crop sample | Corner crop sample |
| ---: | ---: | ---: |
| 0.80 | 1.3016 | 1.0663 |
| 0.90 | 1.1570 | 0.9478 |
| 1.00 | 1.0413 | 0.8530 |
| 1.05 | 0.9917 | 0.8124 |
| 1.10 | 0.9466 | 0.7755 |
| 1.20 | 0.8677 | 0.7109 |

The broad result moves through one at F ≈ 1.0413 and the corner result at F ≈ 0.8530. All paired intervals include one at every assumption shown. The [samples overlap](../safety-preview/research/rotation-reference.json). Both use all reports within 250 m. Traffic measurements would need to represent travel within those search areas or the analysis would need to restrict reports to verified intersection movements before using entering vehicles as the denominator.

These are illustrative traffic differences. No claim is made about their likelihood. Each interval scales the original approximate independent Poisson interval by the same fixed factor as the point estimate, using unrounded values. It excludes uncertainty in traffic, repeated sites, weather, movement mix and reporting changes. This exercise cannot establish individual risk or a causal effect.

## Traffic records needed

The [draft KDOT request](https://github.com/Gray-County-Road-Register/GRRR/issues/60#issuecomment-7681300487) already asks for directions, classes, counts, turns and measurement dates. Annual average daily traffic alone cannot recover a seasonal pattern. [KDOT traffic reports](https://www.ksdot.gov/about/our-organization/divisions/planning-and-development/traffic-data-reports/traffic-facts-and-trends) and [FHWA traffic monitoring methods](https://www.fhwa.dot.gov/policyinformation/tmguide/tmg_2022/traffic-data-methodologies.cfm) are starting points for checking temporal coverage and adjustment factors. Coverage at candidate junctions remains unverified.

Suggested addition for owner review before sending the request

> Where already maintained for the requested years, please include unadjusted hourly or daily counts, or monthly totals with valid observation days, for continuous and short-duration sites. Please include station locations and effective dates, changes in station or segment identifiers, direction of travel, units, missing periods, quality flags, and any records identifying imputed values. For annualized counts, please include available seasonal and day-of-week factors, factor group assignments and source station identifiers. Please identify any known closures or detours affecting count periods where recorded.

Retain periods with zero reported crashes. Keep missing traffic observations distinct from measured zero. Check site, approach, direction, year and season alignment before estimating rates. Report matched coverage separately for each comparison group.

## Reproduce offline

Run from the repository root. The script checks all six ratios and intervals against the frozen summaries, respects the minimum count of ten in every cell, and reads no individual records.

```sh
python safety-preview/research/exposure_sensitivity.py
python -m unittest discover -s safety-preview/research -p 'test_exposure_sensitivity.py'
```
