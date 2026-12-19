# Independent review of the sampled sight line

A separate code review agent checked [PR #57](https://github.com/Gray-County-Road-Register/GRRR/pull/57) for [issue #59](https://github.com/Gray-County-Road-Register/GRRR/issues/59) on December 15, 2026. The reviewer accepted the corrected single-ray calculation at [9558a61](https://github.com/Gray-County-Road-Register/GRRR/commit/9558a61ae0e62301bd3945c5d8a87378cfbd2c82) within its documented scope. This is an automated code review. GitHub approval, field validation and professional engineering review are separate.

## What went wrong

The [original calculation](https://github.com/Gray-County-Road-Register/GRRR/blob/0148f4aa97bde31fce1c7a6c599afbe8318d8c1a/safety-preview/sight-screening.mjs#L27-L34) compared both clearance limits directly with zero. At decimal tangencies, rounding could move a limit to either side of zero. Each example below has a 10 m ray, an eye elevation of 850 m, one sample, a 6 m maximum gap and equal surface bounds. All four should be indeterminate.

| Target elevation (m) | Along ray (m) | Surface elevation (m) | Tolerance (m) | Original result |
| ---: | ---: | ---: | ---: | --- |
| 850.10 | 6 | 850.06 | 0 | Clear |
| 850.14 | 5 | 850.07 | 0 | Blocked |
| 850 | 5 | 849.90 | 0.10 | Clear |
| 850 | 5 | 850.10 | 0.10 | Blocked |

The other finding concerned arithmetic overflow. Finite but extreme inputs could produce infinite clearance, which became null in JSON. The new kernel rejects nonfinite calculations and includes a roundoff allowance in the limits used for classification.

## Verification

The reviewer verified the kernel, tests and guide against their GitHub contents. The [12 native fixtures](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49552770567) and ten separate review groups passed. The independent tests included 34,587 exactly representable combinations and their reversed rays. The nine historical table entries matched [FHWA Table 3](https://highways.dot.gov/safety/local-rural/intersection-safety-manual-local-rural-road-owners/3-safety-analysis) under its assumptions of level roads, passenger cars and a left turn from a stop-controlled minor road onto a two-way undivided two-lane road without turn lanes.

The [repeatable decimal test](../safety-preview/research/ray-boundary.test.mjs) constructs 9,376 exact tangencies. In the original forward run 891 were classified clear and 1,060 blocked. All 18,752 forward and reverse cases now return indeterminate with zero inside the clearance interval. All 37,504 tests with a small upward or downward surface perturbation give the expected direction. These are constructed cases and say nothing about the frequency of errors in the field.

Run `WP2_DIR=../wp2 node --test safety-preview/research/ray-boundary.test.mjs` with the pinned revision checked out at `../wp2`.

## Integration limits

Mask each raster's NoData codes before elevation interpolation or height addition. Withhold unverified endpoints and preserve missing intervals. Features between samples can be missed. The kernel treats the surface as filled from below, so it cannot model an opening under an elevated panel. The separate hypothetical simulator uses its own obstruction geometry. No actual site clearance follows from this review.
