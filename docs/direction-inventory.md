# Countywide approach geometry

The December 5, 2026 NG911 extract has 1,985 segments. Its 955 candidate junctions include 463 with three arms, 479 with four and 13 with five. All remain unverified. Of the 3,370 mapped arm endpoints, **2,110 have a potential cross-road arm on the same side at all three distances**. That covers 604 candidates. At 575 of them every arm has at least one such counterpart. The other 351 candidates have no pair that meets all three geometry checks.

## What the counts mean

At each junction, take every ordered pair of distinct arms. The first arm represents a hypothetical driver facing the junction. The second represents another road extending left or right of that inward chord. Each corner can appear twice with the roles reversed. The 8,786 ordered pairs include opposite arms and pairs that will be excluded. Of those, 3,640 pairs (1,820 unordered) meet all three geometry checks on the same side.

| Along each arm, grid m | Arms reaching distance | Complex junction | Short part | Chord or angle excluded | Left | Right |
|---:|---:|---:|---:|---:|---:|---:|
| 125 | 2,465 | 260 | 2,648 | 2,140 | 1,869 | 1,869 |
| 150 | 2,366 | 260 | 2,780 | 2,064 | 1,841 | 1,841 |
| 175 | 2,298 | 260 | 2,846 | 2,038 | 1,821 | 1,821 |

The last five columns count ordered pairs. We exclude conflicting grade codes first (zero here), then junctions outside the three- or four-arm pilot, then pairs where either NG911 part ends early. A short part may reflect a break in the data. We never extend it onto another segment. The remaining pairs use the pilot's chord screen. Each endpoint must be at least 90% of the walked distance from the candidate, and the angle between chords must be within 20° of perpendicular. Side uses the signed cross product in grid east and north. The calculation tracks identical arm pairs across stations.

The calculation uses Kansas South State Plane grid metres (EPSG:6468) and the existing source validation, endpoint topology and projection checks. It does not apply a ground scale. Station distances are sensitivity checks. They have no assigned speed or required sight distance. A candidate's mapped arms do not establish at-grade connectivity, permitted movements, lane position, control, terrain, obstructions or visibility. Follow-up requires field verification and validated terrain. No crash records enter the pairing logic.

## Reproduce

Run `python safety-preview/research/direction_inventory.py` with the annual research dependencies. The [aggregate reference](../safety-preview/research/direction-inventory-reference.json) includes the road digest and coordinate operation. The annual Python tests check every station's totals and replay the frozen inventory when the road digest matches. The program exports counts only.
