# How terrain and crops can combine at a road corner

[Interactive model](../safety-preview/research/seasonal-visibility.html) · [Five-tile results](../safety-preview/research/terrain-sample-reference.json) · [Year-paired crash comparison](rotation-screen.md)

**Four of 349 sampled corners** showed both a higher middle and a large change in corn or sorghum cover at the original 150 m test distance. Only one still qualified under the single-pixel test. **None reproduced the combined pattern at all three distances.** The evidence identifies places to check in the field. It cannot establish a sight obstruction or the cause of any crash.

## How to read the model

Download [seasonal-visibility.html](../safety-preview/research/seasonal-visibility.html) and open the saved file in a browser. It runs offline. Imagine driving toward the crossing and looking to your right for a car approaching on the other road.

**Start with the two example buttons below the side view.** Select **Level field · 4 ft crop**, then **Lower field · 4 ft crop**. The first view is blocked. In the second, the field drops 2 ft, but the first row is only partway down the slope. Its soil is 1.2 ft below road level, so the top of a 4 ft crop sits 2.8 ft above the road. That leaves 0.7 ft below the 3.5 ft sight line in this example. Both buttons restore the default vehicle positions and crop setback. Reset restores the original illustration.

| Input | What to enter |
| --- | --- |
| A · Field elevation | The soil elevation relative to the road at 42 ft from the nearer vehicle path. Use −5 to +5 ft. Zero means level. A negative value lowers the field. |
| B · Crop height | Height from the soil to the plant top, from 0 to 10 ft. Use 0 to see the bare ground. |
| C · Distance to crops | Perpendicular distance from each vehicle path to the first crop row, from 10 to 75 ft. Both roads use the same offset. |
| D · Your distance back | Distance from the driver's eyes to the crossing along the approach, from 10 to 100 ft. |
| Other car’s speed | Places the other car at the example distance printed under the selected speed. |

In the overhead drawing, the crossing is where the two car paths meet. The blue line joins the driver and the other car. A red portion marks contact with the soil or crops. The side view looks along that same line from left to right. The dashed line is road level. Brown shows the ground, and green shows the crop. Both drawings have exaggerated scales. Use the measured labels for distances.

The comparison below the drawings moves the other car outward from the crossing. **First touch** is the distance along that road where the line first meets either surface. **Visible through** means no contact occurred up to the displayed distance. Distances beyond that point are untested. A tangent at the selected target is reported separately.

The default example puts the driver **45 ft** from the crossing. The field begins **30 ft** from both vehicle paths. Driver and target are each 3.5 ft above level roads. For this example, the ground rises 2 ft over 30 horizontal feet, starting 12 ft in from the nearer path. Assume 2 ft of solid vegetation during the selected season.

| Surface | View toward the 610 ft example target | First contact along the crossing road |
| --- | --- | ---: |
| Ground rise alone | Visible | None through 610 ft |
| Vegetation alone on flat ground | Visible | None through 610 ft |
| Both | Intercepted | About 148 ft |

## How the signed elevation works

Both assumed road paths are level. Soil stays at road level for 12 ft, then changes linearly over 30 ft toward the signed elevation in A. At 42 ft and beyond it stays at that elevation. For inward depth *d* from the nearer path, soil height is **A × clamp((d − 12) / 30, 0, 1)**. The crop adds B where *d* is at least C.

For a driver at (0, D) and the other car at (T, 0), the greatest inward depth along the line is **D × T / (D + T)**. A raised field has its highest planted surface at that maximum depth or on a level plateau. In a lower field the highest planted surface occurs at the first row. Even with a clear middle, the line can touch crops at both edges. The solver checks the edges, slope and road endpoints. Both drawings mark the same contact intervals, including single-point touches.

For the shallowest depth *d* reaching the sight line, the corresponding cross-road distance is **T = D × d / (D − d)** when *d* is below D. If *d* is at or beyond D, no finite target reaches that depth. These relationships apply only to the simplified geometry.

The reference speed selects a target from [FHWA’s historical intersection example, Table 3](https://highways.dot.gov/safety/local-rural/intersection-safety-manual-local-rural-road-owners/3-safety-analysis). Driver position is a separate scenario variable. This is a crossing view, distinct from forward stopping distance. The example provides no engineering criterion for a particular intersection. The separate [directional tests](../safety-preview/research/seasonal-visibility.test.mjs) check the analytic results against sampled rays for 36 combinations at 35, 45, 55 and 65 mph.

## District timing

The calendar spans the first date at least 50% of Southwest Kansas corn reached silking through the day before at least 50% was harvested. The dates bound a regional timing proxy. The illustrative height applies inside the window and zero outside. The days shown are conditional on that assumption and on whether adding vegetation hides the selected target. Field growth and harvest do not switch uniformly across the district.

| Year | Narrowest span | Widest span | Possible duration |
| --- | --- | --- | ---: |
| 2024 | July 21–Sept 22 | July 15–Sept 28 | 64–76 days |
| 2025 | July 27–Sept 28 | July 21–Nov 22 | 64–125 days |

The [additional USDA report](https://data.nass.usda.gov/sites/default/files/Statistics_by_State/Kansas/Publications/Crop_Progress_and_Condition/2025/KS-weekly1124.pdf) shows 98% of Southwest corn harvested by November 23, 2025, following a reading of 17% on September 28. The 56-day interval between these observations remains unresolved. We do not interpolate across it. The new [late observation](../safety-preview/research/district-late-reference.json) supplements the [original eight observations](../safety-preview/research/season-reference.json). No corn timing was assigned to sorghum.

## Five-tile sample

We retained the original central USGS 1 m product. For the north, east, south and west samples we selected the nearest unused eligible product centre to the corresponding 80% or 20% position along one axis of the county bounding box, holding the other at 50%. Distances for selection use fractions of the box dimensions. Selection used the same project and a 256 MiB per-tile limit before analyzing crop changes. This convenience sample covers part of Gray County.

| Tile | Eligible junctions | Junctions with usable corners | Corners | Higher middle | Lower middle | Mixed or tied |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Central | 24 | 24 | 76 | 6 | 11 | 59 |
| North | 23 | 23 | 66 | 0 | 28 | 38 |
| East | 19 | 19 | 60 | 1 | 15 | 44 |
| South | 103 | 31 | 83 | 1 | 23 | 59 |
| West | 24 | 23 | 64 | 2 | 17 | 45 |
| **Total** | **193** | **120** | **349** | **10** | **94** | **245** |

The southern tile exceeded the first pilot’s 100-junction processing limit. We increased it to 200, retained all five tiles and repeated the analysis on well-separated sites. Requiring more than 700 Kansas South grid metres to every other candidate retained **335 corners at 111 junctions**. All ten higher-middle corners and the same four crop-change candidates remained.

Only three- and four-leg candidates with unverified grade and 300 m of tile margin were eligible. The geometry check excluded 530 of 879 arm pairs. It required two road parts long enough to reach the test distance, an angle of 70°–110° and a straight-line offset at least 90% of that distance. Matching used the same road legs in each native grid. The raw terrain test requires every cell touching the middle half of the connecting line to be higher than both endpoint intervals. Even a small rise can pass this test.

The crop test used 50 m discs centred at the midpoints. In each of five nonoverlapping two-year periods from 2016 through 2025, the share of native cell centres classified as corn or sorghum had to change between at most 10% and at least 50%, in either direction. All 1,745 comparisons had complete mapped coverage. The original central tile’s 76-corner results reproduced. Across all profiles, 191 distinct corners showed a qualifying rotation. Four were higher-middle corners, with nine qualifying periods among them.

## Do the same corners qualify when the points move?

We repeated the geometry at **125 m and 175 m** along the same two road parts. We required the same year pair, the same direction of crop change and the same higher-middle pattern at all three distances. The test tracks only the original ten higher-middle corners. A different location or year pair cannot replace a lost match.

| Check | At 150 m | At all three distances |
| --- | ---: | ---: |
| Comparable geometry among the original ten | 10 | 10 |
| Higher middle | 10 | 2 |
| Higher middle and a qualifying crop change | 4 | 0 |
| Both conditions after a one-pixel change | 1 | 0 |

All original qualifying crop periods had complete alternate samples. Moving the endpoints changes the terrain line and the midpoint of the crop disc. A failure to repeat therefore shows that the conclusion depends on the geometry. A real obstruction could still affect only a particular approach position.

**Why the pixel test is strict.** In the 30 m rasters, the lower-share disc contained fewer than ten cell centres in all 40 comparisons among the original ten corners. Changing one cell to corn or sorghum therefore exceeded 10% even from zero. The one-pixel test was mathematically impossible to pass for those pairs. Eight of the nine qualifying crop changes came from that period. Treat those eight as unresolved at the available resolution. In the 10 m rasters, the one qualifying 2024/25 change passed at 150 m. It did not repeat across distances. Corn alone never reached 50% in either year at that particular corner. Applying the regional corn calendar there would be unjustified.

For the two years with regional timing, 14 of 349 corners in 2024 and 45 in 2025 had at least half their sampled cells classified as corn alone. Respectively zero and one had a higher middle at 150 m. These are mapped crop classes. Ground height, crop location on the actual sight line and the date of a crash remain separate questions.

## Verification and field work

The terrain file headers identify EPSG:26914. The project reference in the [prior pilot](annual-safety-pilot.md) indicates EPSG:3744. No tile supplied a band unit. The [Ford–Gray report](https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/metadata/KS_StatewideFordGray_2018_A18/KS_StatewideFordGray_1_2018/reports/18073_Project%20Report.pdf) describes underlying products including a 0.5 m DEM. It does not by itself resolve the final 1 m grid lineage. The five-tile code uses the embedded geotag provisionally, compares raw pixel order only and keeps the datum check blocked. The interactive model uses hypothetical inputs throughout.

Before interpreting a location, check the coordinate reference, vertical control, approach paths, traffic controls, field edges and crop height. Compare the same views before canopy growth, at peak growth and after harvest. Include similar corners with contrasting terrain and cover. The [earlier matched comparisons](rotation-screen.md) found no clear additional summer increase. No individual crash or approach is attributed to a sampled corner.

[Five-tile run](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49408514942) · [Distance sensitivity and checksum replay](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49409085841)

The default research checks replay saved observations and aggregate arithmetic. For live reproduction use the [pilot environment](annual-safety-pilot.md#repeat-the-checks), pypdf 5.9.0, and a crop-evidence checkout at `8f7fb64f61c626e8a60092463c09d2d853bd687c`. Use a fresh staging location outside the repository. The catalog archive expires December 20 UTC and the crop archives December 21 UTC. After expiry, preserve or reacquire verified inputs and review any changes before updating checksums.

```sh
python safety-preview/research/stage.py ../annual-staging
python safety-preview/research/terrain_sample.py ../annual-staging --catalog
python safety-preview/research/late_harvest.py ../crop-evidence --live
python safety-preview/research/terrain_sample.py ../annual-staging ../grrr-wp1
```
