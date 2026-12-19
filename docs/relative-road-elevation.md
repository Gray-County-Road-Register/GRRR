# Relative road elevation workflow

This internal research workflow uses a local zero. A constant vertical offset cancels in height differences on the same surface. Comparisons still require consistent units, horizontal alignment, source continuity and valid data throughout each line. Keep all road results and viewer outputs in the evidence archive.

## Inputs and limitations

Use the checkpoints in Table 13 of the [FordGray project report](https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/metadata/KS_StatewideFordGray_2018_A18/KS_StatewideFordGray_1_2018/reports/18073_Project%20Report.pdf). Deduplicate checkpoint IDs, verify the reported residuals and record actual horizontal separations. Compare surveyed height changes with the corresponding DEM changes. Keep containing-cell samples and bilinear interpolation separate. Verify horizontal reference frames and vertical units before interpreting errors. The checkpoint and published raster labels differ. Using the same numeric XY coordinates tests sensitivity only.

Use international grid feet (0.3048 m per ft) without a grid-to-ground correction. Each trial offset has its own origin. Lateral shifts test sensitivity to alignment. They cannot establish a lane position. Each error allowance is a scenario assumption. Pair spacing, surface type and source lineage limit inference from project checkpoints.

## Calculation

Use the pinned [FordGray x37y421 raster](https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/KS_StatewideFordGray_2018_A18/TIFF/USGS_1M_14_x37y421_KS_StatewideFordGray_2018_A18.tif). Its SHA-256 and each interval sequence are checked. No second source is spliced across gaps. The intervals per offset retain minima and maxima of the touched cells. A missing reference suppresses relative heights. A missing cell anywhere on a ray leaves its clearance unknown.

For interval [L,H] and reference [L0,H0], use [L−H0,H−L0] before the allowance. For observer A, target B and terrain P at fraction u, signed clearance in common units is

    (1−u) × (zA−zP + eye height) + u × (zB−zP + target height).

Use both ends of each intersected closed interval and retain the minimum lower bound and minimum upper bound. If each endpoint-to-terrain difference has error at most E, nonnegative weights summing to one bound the total error by E. Expand once by ±E. Elevation differences across a vertical step, source seam, horizontal displacement or a change in grading cannot be corrected by choosing a local zero.

The 100 ft station spacing starts at each travel origin. The model tests 250, 360, 495 and 645 ft along the same nominal chord. It cannot establish continuous available sight distance, intersection visibility, obstructions from crops or structures, design compliance or crash causation.

## Reproduce

Pull request checks run offline tests. Repeating the historical acquisition requires a manual dispatch of `.github/workflows/road-relative-elevation.yml` with `replay_sources` explicitly enabled. To replay the retained evidence without network access, run these commands at the repository root with Python 3.12 and the extracted evidence path in EVIDENCE.

```sh
python -m unittest discover -s safety-preview -p 'test_relative_*.py'
mkdir -p replay
cp "$EVIDENCE/checkpoints.json" "$EVIDENCE/samples.json" replay/
python safety-preview/relative_profile.py "$EVIDENCE/raw" replay/model
python safety-preview/relative_view.py replay/model replay/viewer.html
python safety-preview/relative_plan.py "$EVIDENCE/county/road-terrain-plan.json" --roads data/gray-roads.geojson > replay/same_project.json
```

Check masks and continuous support before extending calculations. Test overlapping tiles before combining sources. To validate a local tolerance, compare independent paired elevations along the actual travel path at the modeled distances and across crests. Keep observed errors, assumed allowances and unresolved locations separate.
