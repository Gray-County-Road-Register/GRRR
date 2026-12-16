# Relative road elevations on D Road

This research pilot uses a local zero. An unknown constant vertical offset cancels from height differences on the same surface. The analysis still needs compatible units, horizontal alignment, source continuity and valid data throughout each modeled line. No road classification or public map layer is produced.

## What the numbers mean

The NG911 segment `ng911:1413247728342` is represented by the straight projected chord retained in #71. Station 0 is its west end. Distance is in international grid feet (0.3048 m per ft), with no grid-to-ground correction. Each offset uses its own west reference. Positive lateral offsets are left looking east. The five offsets test sensitivity to alignment. They do not locate lanes or bound all possible road positions.

The nominal centerline falls about **6.26 ft in 4,761.1 grid ft**. The end-to-end drop across all five profiles spans about 5.37–7.03 ft before an allowance. With an assumed ±2 ft error in the height difference, the combined interval is approximately 3.36–9.04 ft, rounded outward. The direction of the overall fall survives that test. Shorter sections can rise.

| Assumed error in a difference | 3.5 ft eye to 2 ft object | 3.5 ft eye to 3.5 ft eye |
| --- | --- | --- |
| ±0.5 ft | 352 positive, 0 uncertain | 352 positive, 0 uncertain |
| ±1 ft | 351 positive, 1 uncertain | 352 positive, 0 uncertain |
| ±2 ft | 0 positive, 352 uncertain | 350 positive, 2 uncertain |

Each column contains the same 352 observer, direction and length combinations. Each must have positive lower clearance at all five offsets to count as positive. The two uncertain eye-to-eye cases run east from station 100 to 745 ft and west from 761.1 to 116.1 ft. Both test much of the same ground. No case is conclusively negative. At ±2 ft the conservative lower bound reaches zero or below even at the 2 ft object endpoint. Uncertain does not mean obstructed.

## Evidence for the scenarios

The [FordGray report](https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/metadata/KS_StatewideFordGray_2018_A18/KS_StatewideFordGray_1_2018/reports/18073_Project%20Report.pdf), Table 13, supplies 137 unique project checkpoints. Out of all pairs, 20 fall between 1 and 250 metres, covering 40 points at spacings of 29–188 ft. Four near-coincident pairs under 1 m were excluded. The next spacing exceeds 4,453 ft. No surveyed pair directly checks a 250–645 ft example or the D Road endpoints.

| Elevation changes compared with surveyed changes | Pairs | RMS error (ft) | Largest absolute error (ft) |
| --- | ---: | ---: | ---: |
| Contractor DEM, printed residuals | 20 | 0.162 | 0.414 |
| USGS 1 m grid, containing cell | 12 | 0.160 | 0.471 |
| USGS 1 m grid, bilinear interpolation | 12 | 0.136 | 0.381 |

The grid test covers the 12 eligible pairs on ten catalog tiles, spaced 42–188 ft apart. The eight other short pairs are retained with exclusion reasons. A full-tile read independently matches the sample for BE033 and HG003. These observations are project evidence. The two extraction methods illustrate pixel sensitivity. The road model retains touched-cell bounds.

The scenarios range from just above the observed short-pair maxima through a stress test wider than the 1.652 ft spread of all published project residuals. They are assumptions. No local confidence level or guaranteed accuracy can be assigned. Survey coordinates are labeled EPSG:3744 and the distributed grid is labeled EPSG:26914. The grid comparison uses the same numeric XY values. The road projection reports 4 m operation accuracy, which gives no bound on lane location. The vertical band lacks an explicit unit tag. Metres are assumed from the USGS 1 m product specification.

## Calculation

Use the pinned [FordGray x37y421 raster](https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x37y421_KS_StatewideFordGray_2018_A18.tif). Its SHA-256 and each interval sequence are checked. No second source is spliced across gaps. The 1,476 intervals per offset retain minima and maxima of the touched cells. A missing reference suppresses relative heights. A missing cell anywhere on a ray leaves its clearance unknown.

For interval [L,H] and reference [L0,H0], use [L−H0,H−L0] before the allowance. For observer A, target B and terrain P at fraction u, signed clearance in common units is

    (1−u) × (zA−zP + eye height) + u × (zB−zP + target height).

Use both ends of each intersected closed interval and retain the minimum lower bound and minimum upper bound. If each endpoint-to-terrain difference has error at most E, nonnegative weights summing to one bound the total error by E. Expand once by ±E. Elevation differences across a vertical step, source seam, horizontal displacement or a change in grading cannot be corrected by choosing a local zero.

The 100 ft station spacing starts at each travel origin. The model tests 250, 360, 495 and 645 ft along the same nominal chord. It cannot establish continuous available sight distance, intersection visibility, obstructions from crops or structures, design compliance or crash causation.

## Reproduce

Run the read-only workflow in `.github/workflows/road-relative-elevation.yml` for the pinned report, raster, range reads and browser checks. To replay the retained evidence without network access, run these commands at the repository root with Python 3.12 and the extracted evidence path in EVIDENCE.

```sh
python -m unittest discover -s safety-preview -p 'test_relative_*.py'
mkdir -p replay
cp "$EVIDENCE/checkpoints.json" "$EVIDENCE/samples.json" replay/
python safety-preview/relative_profile.py "$EVIDENCE/raw" replay/model
python safety-preview/relative_view.py replay/model replay/viewer.html
python safety-preview/relative_plan.py "$EVIDENCE/county/road-terrain-plan.json" --roads data/gray-roads.geojson > replay/same_project.json
```

The county plan finds 1,774 of 1,985 segments with a whole-segment candidate rectangle and 211 requiring a split across the 35 FordGray products. Check masks and continuous support before extending calculations, then test overlap differences before combining tiles. To validate a stated local tolerance, compare independent paired elevations along the actual travel path at the modeled distances and across crests. Keep observed errors, assumed allowances and unresolved locations separate.
