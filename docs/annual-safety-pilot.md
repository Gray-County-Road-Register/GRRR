# Gray County annual crash and crop pilot

[Issue #56](https://github.com/Gray-County-Road-Register/GRRR/issues/56) · [Analysis code](../safety-preview/research/) · [Aggregate reference](../safety-preview/research/baseline.json) · [Input checksums](../safety-preview/research/inputs.json)

## Offline dashboard

Download the **GRRR-safety-dashboard** artifact from the latest successful Annual safety research check on [draft PR #62](https://github.com/Gray-County-Road-Register/GRRR/pull/62). Extract all six files to one folder and open [safety-dashboard.html](../safety-preview/research/safety-dashboard.html). The dashboard reads aggregate values embedded in the page. The linked model uses hypothetical inputs. No server or network is required. Run `node safety-preview/research/dashboard-data.mjs` to refresh the embedded values after reviewing a change to the reference files.

- [Independent review of the sight-line calculation](sight-screening-review.md) records the numerical fixes and the limits on use.
- [Countywide direction inventory](direction-inventory.md) measures how many mapped road arms support geometry checks across three distances.
- [Corn timing coverage](crop-timing-audit.md) counts two-year comparisons with enough regional evidence and bounds days missed by fixed seasons.
- [Traffic sensitivity](traffic-exposure-sensitivity.md) shows how assumed daily traffic changes the comparison. In the dashboard, choose **Intersection flag** and open **What if seasonal traffic changed?** Actual traffic is unknown.

**Expanded pilot** — [Five terrain tiles, additional 2025 harvest evidence and an interactive sight-line model](seasonal-visibility.md).

**Follow-up** — [Compare the same junctions across crop rotations and examine terrain at road corners](rotation-screen.md).

## Findings from the December 14, 2026 release

The weekly public KDOT release contains 1,012 reports across all severities from 2016 through partial 2026. Five were outside the public map extent. We checked the remaining **1,007 mapped reports** against 955 candidate junctions and 1,985 NG911 segments. The map and weekly refresh continue to use their existing display rules. No private archive or second collector is needed.

**301 reports have multiple possible junctions** under the base assumptions. Selecting the nearest intersection for each of those reports would conceal genuine uncertainty. An additional 59 fall near the edge of just one search area.

| Geographic test | One inside | One near boundary | Multiple possible | Outside all | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Junction, 250 m | 263 | 59 | 301 | 384 | 1,007 |
| Junction, 250 m with 50 m extra uncertainty | 225 | 104 | 321 | 357 | 1,007 |
| Road segment, 100 m | 191 | 167 | 646 | 3 | 1,007 |
| Road segment, 100 m with 50 m extra uncertainty | 0 | 339 | 666 | 2 | 1,007 |

Each report contributes to one column per row. “One inside” means the full modeled uncertainty disc fits within one search area and touches no other. “One near boundary” means a single candidate intersects the disc but does not contain it. Counts describe proximity only. No unique crash attribution, road ownership, driver movement or legal intersection status follows.

### What the one-tile pilot can support

We selected 24 candidate junctions from the central 1 m USGS tile, based on geometry alone. All **87 directed road approaches** had raw cell coverage over the first 250 grid metres. The profile reader evaluated 22,252 intervals. This test measures elevation data availability. It cannot establish visibility.

All 240 candidate-year windows from 2016 through 2025 had complete native crop-class coverage. **232 had no potentially nearby mapped report.** The eight other windows can overlap and do not represent eight distinct crashes. Comparing 188 adjacent same-resolution pairs with unique modal classes, 76 changed their most common land cover. That may include changes between non-crop classes or classification differences. We excluded two tied modes and did not compare across the 2023–24 resolution change.

The pilot is too small for a crop-specific crash estimate. Annual imagery cannot tell us which crop was standing, its height, or whether it blocked a particular driver's view on a crash date. The public release has year alone. Each year uses the same December 2026 candidate road geometry, which may differ from earlier road layouts.

### Land cover around pilot junctions

Percent of all native cell centres inside the 24 circular windows. Four selected [USDA CDL classes](https://www.nass.usda.gov/Research_and_Science/Cropland/metadata/metadata_CDL25_FGDC-STD-001-1998.htm) are shown. Other classes remain in the denominator. Each window counts independently, so overlap is retained. These percentages describe pilot surroundings and cannot be extrapolated to county acreage.

| Year | Cell size (m) | Corn (1) | Sorghum (4) | Soybeans (5) | Winter wheat (24) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2016 | 30 | 10.1% | 8.3% | 0.5% | 15.6% |
| 2017 | 30 | 12.9% | 6.5% | 1.1% | 12.0% |
| 2018 | 30 | 5.9% | 11.4% | 1.4% | 20.6% |
| 2019 | 30 | 16.3% | 6.0% | 1.1% | 17.0% |
| 2020 | 30 | 11.1% | 9.5% | 0.5% | 17.2% |
| 2021 | 30 | 10.9% | 11.5% | 1.1% | 14.6% |
| 2022 | 30 | 11.7% | 8.6% | 1.3% | 16.5% |
| 2023 | 30 | 9.8% | 16.8% | 0.1% | 12.7% |
| 2024 | 10 | 2.2% | 16.7% | 0.0% | 12.4% |
| 2025 | 10 | 13.2% | 7.7% | 0.0% | 16.4% |

A displayed 0.0% may reflect rounding. The 2026 release remains partial, with no matching crop raster in the pinned series. No 2025 classes were carried forward. The source is a verified readback of a CDL mirror. Independent USDA pixel equivalence and classification accuracy remain open.

## Methods and limits

1. **Input.** The adapter reads [release.json](../safety-preview/release.json) through the existing validator. It checks the road file against its recorded SHA-256, reuses the shared candidate derivation and preserves stable NG911 keys. Repeated public rows stay separate because rounding can collapse different reports into the same display values. The collector already checks private source IDs before redaction. No fresh request for crash records is made.
2. **Location.** Project longitude and latitude into NAD83(2011) Kansas South grid metres (EPSG 6468), with explicit XY order and no ballpark transformation. Enclose the four corners of each 0.001° rounding cell, round the largest distance up to whole metres and add one nominal 2 m operation allowance per layer. This gives a 75 m base scenario here. The extra 50 m is a sensitivity test. Neither allowance is a statistical confidence bound on KDOT or NG911 accuracy. Ground scale and coordinate epoch remain unverified.
3. **Matching.** For radius R, distance d and budget b, a candidate is possible when d ≤ R + b and inside when d + b ≤ R. The radii follow the existing map scales. Segment distance uses the closest point on any part. A report can contribute to several local bounds, never several times to the county total. Zero means no nearby mapped report under the scenario. Missing years remain unavailable. Partial years are excluded from pooled comparisons.
4. **Context.** Use only candidates at least 300 native grid metres inside the pilot tile with no conflicting elevation codes. Walk along each NG911 part from its endpoint, truncating at 250 m or the end of the part. No extension across gaps. To check the raw pixel coverage we use the embedded EPSG 26914 hypothesis only. The [project report](https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/metadata/KS_StatewideFordGray_2018_A18/KS_StatewideFordGray_1_2018/reports/18073_Project%20Report.pdf) cites EPSG 3744. The vertical units, datum lineage and historical applicability require verification. Raw elevations cannot enter a field clearance result.
5. **Crop pairing.** Recheck each archived ZIP, plan, manifest, tile, mask and histogram using the pinned [#61](https://github.com/Gray-County-Road-Register/GRRR/pull/61) verifier. Use pixel centres inside a 250 m disc in the native EPSG 5070 grid. Missing coverage, background and cloud cells stay unknown. Join in memory by candidate ID and year. Export aggregate coverage only. Suppress estimates by crash severity or crop at individual locations.
6. **Sight geometry.** The controlled test adapter calls the [#57](https://github.com/Gray-County-Road-Register/GRRR/pull/57) ray kernel. Stopping scenarios station targets along a directed path. Departure scenarios place the eye on a separate setback path and test each conflicting direction separately. Station distances use an explicit grid-to-ground ratio. Sight lines follow the straight eye-to-target chord even on curves. A blocked, missing or uncertain target ends the sampled clear prefix. This is a discrete test with synthetic heights and historical reference speeds. Thin objects and gaps between rays can escape sampling. No measured continuous distance or compliance finding is produced.

## Repeat the checks

[Hosted pilot run](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49391697000) used analysis commit `695c8baedeb348c407feaa75fbc0600286f2d6b4` with main at `b73421a8e09ed4d19e9db13c70b78dbe76a563b6`. Both the complete weekly accounting and the aggregate pilot results are preserved in the reference file. The pilot summary file SHA-256 was `3617b1cfb328847e58ded32e20c5f71c3b2064fef6836acbe10066954b87d5d8`.

Use Node 22, Python 3.12, NumPy 2.2.6 and pyproj 3.7.2. For the directional tests set WP2_DIR to a checkout of the wp2 revision in inputs.json. For the live pilot use rasterio 1.4.3, GitHub CLI with read access to Actions artifacts and a matching wp1 checkout. Use an empty, disposable staging location outside every checkout. Example commands from the repository root follow.

```sh
export WP2_DIR=../grrr-wp2
node --test safety-preview/research/*.test.mjs safety-preview/*.test.mjs "$WP2_DIR"/safety-preview/sight-screening.test.mjs
python -m unittest discover -s safety-preview/research -v
python safety-preview/research/check.py

# Optional live readback
python safety-preview/research/stage.py ../annual-staging
python safety-preview/research/pilot.py ../annual-staging ../grrr-wp1
python safety-preview/research/check.py ../annual-staging/pilot-summary.json
```

The standard PR checks run without external raster downloads. The optional live job uses read-only GitHub permissions and temporary runner storage. The original #61 ZIPs have seven-day retention, due to expire December 21, 2026. Preserve verified staging separately for future replay or reacquire the county series under #61 and review new digests before updating the pins. Missing inputs must fail the live check. The aggregate reference alone cannot reconstruct a raster.

## Before any field or public use

Resolve the tile datum conflict, verify vertical control and road geometry, and establish dated obstacle evidence. Obtain detailed permitted crash dates, movement, coverage and traffic counts through [#60](https://github.com/Gray-County-Road-Register/GRRR/issues/60). Test a wider set of flat, crest, crop-adjacent and otherwise obstructed sites against field observations. Require independent review and owner acceptance before changing the public map or drawing risk conclusions.
