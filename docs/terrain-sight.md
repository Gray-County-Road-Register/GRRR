# Gray County terrain and sight lines

**December 19, 2026** · [Open the terrain map](https://gray-county-road-register.github.io/GRRR/safety/#terrain)

The model flagged **290 road segments and 30 possible junctions** for a closer look. At each location, historical ground rose more than a foot above a modeled sight line at all five tested positions. Nearby tests can flag the same hill several times.

The ground survey dates from **December 2018 through March 2019**. Construction may have changed the grade. The model omits crops, trees, buildings, parked vehicles, glare and other obstructions. It supplies no field ratings, safety certification or finding of compliance. The analysis uses no crash records and draws no conclusions about crash risk or cause.

## Reading the map

The screen covers 1,985 mapped road segments and 955 junction candidates. A case is one direction, observer position and target distance. Each road can have a mix of results. A **hold** means the case was set aside because data were missing or a source, alignment or construction question needs checking.

| Cases | Attempted | Held | Screened | Above ground with margin | Uncertain | Terrain intrusion |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Roads | 527,380 | 70,155 | 457,225 | 411,555 | 41,699 | 3,971 |
| Junctions | 18,599 | 4,070 | 14,529 | 13,536 | 936 | 57 |
| Total | 545,979 | 74,225 | 471,754 | 425,091 | 42,635 | 4,028 |

**P1** prioritizes terrain intrusions, major changes, measured discrepancies and unresolved source gaps. **P2** covers other crossings, work, distance or position sensitivity, alignment issues and missing tests. **P3** covers remaining uncertainty or limited distance. **Base** means no extra review flag. These labels set the order for checking records. Even a line above ground with margin can be obstructed today.

**Terrain grade** shows the steepest sampled change in either direction per screened road and selected distance. Divide the absolute endpoint change by the distance along the road, then multiply by 100. The displayed line connects those endpoints. Each grade uses a nominal centerline sample. The color breaks at 1% and 3% help distinguish slopes and carry no safety threshold.

**Sight lines** shows the straight paths that crossed historic ground with more than 1 ft or 2 ft of penetration. **Field verification** has its own filters for roadwork, structures, lane discrepancies, source gaps and priority records. These apply across distances. Site records can overlap. A road or junction review marker locates a segment midpoint or node. Use the sight line or project layer to locate the actual span. A project or bridge marker can be some distance from the actual work. Check the source records and both ends of the line. Only observe from a safe, lawful location. Never use a phone while driving or stand in a traffic lane.

## How the lines were tested

- **Roads.** Starting from each end and every 100 ft along the segment, the model looks from a 3.5 ft eye height toward a 2 ft object at 250, 360, 495 and 645 ft, where the distance fits. The line runs straight between endpoints. On a curve it can be shorter than the distance along the road.
- **Junctions.** A 3.5 ft eye sits 30 ft back from a shared endpoint. The target is 3.5 ft high on another arm at one of the four distances measured from the junction. Arm angles must be 45° to 135°. This assumes no particular traffic control. Connections away from shared endpoints may be missed. Short segments or unsuitable angles left 106 roads and 11 junctions without eligible tests.
- **Clearance.** The model checks each crossed 1 m ground cell on the center line and four parallel lines shifted 2 m and 4 m to either side. It compares the lowest clearance on each line with a 1 ft allowance. All five minima above +1 ft give margin. All five below −1 ft give an intrusion. All other results are uncertain. The allowance is a screening choice. Four test lengths cannot establish continuous visibility or a suitable driving speed.

## What was held

Of 74,225 holds, **9,153 lacked usable terrain**. In 6,885 cases the five lines could not fit on one tile. Another 2,268 used a segment with a prior coverage gap. The remaining 65,072 had values but raised concerns about alignment, structures, construction, conflicting measurements or distance sensitivity.

The screen allows half the listed structure length plus 50 m around a crossing, increasing to 100 m beyond half length for recent or altered sites. Typical project buffers are 60 m for reconstruction and bridge work and 35 m for other work. East of Cimarron, a 180 m buffer covers the gap between mapped U.S. 50 alignments. Future plans alone do not trigger a hold. Lane comparisons and selected source checks use 25 m. Each line test adds 4.01 m for lateral shifts and rounding. These distances approximate areas to review.

## Checks on elevation and distance

The check compares the elevation change between two endpoints in the terrain model with the change in the reference record. A common elevation offset cancels. A persistent slope difference grows with distance.

Of 40,775 comparisons with 2023 KDOT lane data over 250–645 ft, **167 differed by at least 1 ft**. Another 205 would reach 1 ft if the same slope difference continued to 645 ft. That second group is a sensitivity test. At 5,120 shared starts, comparing the shortest span of at most 325 ft with the longest of at least 570 ft gave a median increase in absolute difference of 0.0071 ft. Eight crossed upward through 1 ft and seven crossed downward. Pairs share endpoints and mostly cover state routes. Countywide accuracy remains uncertain.

Across 106 overlapping tile pairs, the largest difference in 6,704,220 matched ground cells was about 0.20 ft. This measures agreement between tiles. Both can share an error. Historical plan checks found differences under 1 ft for 71 bridge approach pairs and 21 U.S. 50 pairs. The plans describe older ground and proposed changes. Present deck and pavement elevations still need verification.

## Public sources

- [Kansas NG911 road centerlines](https://www.arcgis.com/home/item.html?id=a922f0fa907845a19c4e664055347c61), supplied by Kansas public safety answering points, the NG911 Coordinating Council and DASC. The [December 5, 2026 snapshot](../data/gray-roads-manifest.json) includes overlapping lines. Counts do not establish mileage, ownership or maintenance responsibility.
- [USGS 3DEP Ford and Gray County project report](https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/metadata/KS_StatewideFordGray_2018_A18/KS_StatewideFordGray_1_2018/reports/18073_Project%20Report.pdf#page=6) and [one-meter terrain tiles](https://prd-tnm.s3.amazonaws.com/index.html?prefix=StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/). Calculations use 35 native NAD83 UTM zone 14N tiles (EPSG 26914). Elevations are treated as NAVD88 meters per project documentation. One grid foot equals 0.3048 m.
- [KDOT mobile lidar](https://www.ksdot.gov/about/our-organization/divisions/planning-and-development/kdot-lidar-project-data-portal), [2023 lane geometry](https://services1.arcgis.com/q2CglofYX6ACNEeu/ArcGIS/rest/services/Lanes_2023/FeatureServer/1) and [lane definitions](https://kdotapp.ksdot.gov/Lidar/2023/lanesdatadictionary.asp).
- KDOT [local bridges](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Structures/Non_State_Bridges/FeatureServer/0), [state bridges](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Structures/State_Bridges/FeatureServer/0), [state culverts](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Structures/Culverts/FeatureServer/0) and the [National Bridge Inventory](https://www.arcgis.com/home/item.html?id=bd1b6ee967134ea68fac351cef461b5e). The 99 Gray County IDs include historical records. Positions can disagree and short local culverts may be missing.
- KDOT [bridge plans 106 C-5034-01, sheets 5–7](https://kdotapp.ksdot.gov/burconsmain/contracts/Proposals/Plans/521094696p.pdf#page=5), [U.S. 50 plans 50-35 KA-2383-01](https://kdotapp.ksdot.gov/burconsmain/contracts/Proposals/Plans/521122636p.pdf#page=2), [project records](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Projects_KHUB/MapServer/2) and [grading records](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Strip_Map/MapServer/3).

## Reproducing the map

The [Rust and Python workflow](../safety-preview/county-sight/README.md) includes tile checksums, public review inputs and steps to compare a fresh build against the stored map data.
