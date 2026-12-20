# How well does July through September capture regional corn timing?

The [matched crop study](rotation-screen.md) compares fixed calendar months over 2016–2025. Only **2024 and 2025** have enough Southwest Kansas corn observations in the study inputs to bound the time from 50% silking to 50% harvest. July through September includes the whole 2024 interval. In 2025 it could miss **up to 53 days** in October and November. The September 28 and November 23 harvest reports leave the exact end date unresolved.

## Coverage of paired years

| Matched sample | Eligible site pairs | Both years have regional corn timing | One or both years lack timing |
| --- | ---: | ---: | ---: |
| Within 250 m of junctions | 1,391 | 277 (19.9%) | 1,114 |
| Between road approaches | 1,527 | 298 (19.5%) | 1,229 |

Each pair compares the same junction in two successive years. The two samples overlap. Only the 2024–25 block has timing in both years. It is also the only block with 10 m crop imagery, so these data cannot distinguish timing coverage from the change in resolution. The counts measure which years have timing evidence, regardless of what grew at a particular junction. The crop comparison groups corn and sorghum together. These nine regional observations provide no sorghum timing.

## Calendar sensitivity

Each cell gives a range of days across all dates consistent with the reviewed reports. For example, of the 92 days from July through September 2025, 64–72 fall inside the regional corn interval and 20–28 fall outside it.

| Year | Calendar | Days inside both | Corn interval days missed by calendar | Calendar days outside corn interval |
| --- | --- | ---: | ---: | ---: |
| 2024 | July–September | 64–76 | 0 | 16–28 |
| 2024 | August–September | 53–59 | 11–17 | 2–8 |
| 2024 | July–October | 64–76 | 0 | 47–59 |
| 2024 | June–August | 42–48 | 22–28 | 44–50 |
| 2025 | July–September | 64–72 | 0–53 | 20–28 |
| 2025 | August–September | 59–61 | 5–64 | 0–2 |
| 2025 | July–October | 64–103 | 0–22 | 20–59 |
| 2025 | June–August | 36–42 | 28–83 | 50–56 |

The [district timing method](seasonal-visibility.md#district-timing-for-crops) counts the silking threshold date and excludes the harvest threshold date. The shortest possible interval gives the minimum overlap and the longest gives the maximum. The order reverses for calendar days outside the interval. The tests enumerate all 49 possible date combinations in 2024 and 392 in 2025. No probability is assigned to any particular combination.

The original crash statistics are unchanged. These bounds cannot establish field heights, visibility, obstruction days or exposure of individual vehicles. Extending the comparison requires district observations for earlier years and separate sorghum stages. A useful first target is 2022–23, which would add the most pairs in the between-approach sample (329) and 278 in the 250 m sample if both years are resolved.

## Offline reproduction

The audit reuses the [eight district records](../safety-preview/research/season-reference.json), [later harvest record](../safety-preview/research/district-late-reference.json) and [matched counts](../safety-preview/research/rotation-reference.json). The [existing workflow](../.github/workflows/annual-safety-check.yml) supplies the crop evidence checkout at `8f7fb64f61c626e8a60092463c09d2d853bd687c`. With that checkout in `../crop-evidence`, run from the research repository root.

```sh
python safety-preview/research/crop_timing_audit.py ../crop-evidence
PROGRESS_DIR=../crop-evidence/safety-preview python -m unittest discover -s safety-preview/research -p test_crop_timing_audit.py
```
