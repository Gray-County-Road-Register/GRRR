# Historical crop-progress source evidence

This bounded increment on #61 converts two visually checked USDA reports into
eight dated regional observations. It advances WP1/WP4 in #56. It does not
establish field crop dates, measured heights, obstruction or crash effects.

## Source review and scope

The [coordinator's recorded visual review](https://github.com/Gray-County-Road-Register/GRRR/issues/56#issuecomment-7721734191)
checked the PDF hashes, report dates, ordered column headers and all 44 numeric
cells in the four selected rows. The PDFs were read back from
[artifact 16835181557](https://github.com/Gray-County-Road-Register/GRRR/actions/runs/49443861669/artifacts/16835181557)
at source commit `d5678ff24aa1904c2732416c855ed7cd9d346757`, rendered with
`pdftoppm` at 200 dpi and examined on page 2. This is source transcription
review by the coordinator. Independent code review and release approval are
separate outstanding gates.

The immutable record of that review is
`safety-preview/crop-progress-legacy-review.json`. The converter requires its
exact SHA-256, reopens both original PDF files, verifies their source identities
and hashes through the legacy reconciler, and checks the complete selected
rows again. A digest binds this specific review record; it is not a digital
approval signature. Future reports or revised reviews require an explicit
record and code change rather than automatic admission.

| Week ending | Publication date | Source row | Southwest district % | Kansas state % |
| --- | --- | --- | ---: | ---: |
| 2011-07-10 | 2011-07-11 | Winter Wheat Harvested | 100 | 93 |
| 2011-07-10 | 2011-07-11 | Corn Silked | 11 | 32 |
| 2015-07-12 | 2015-07-13 | Winter Wheat Harvested | 94 | 93 |
| 2015-07-12 | 2015-07-13 | Corn Silking | 16 | 47 |

Sources: USDA [2011 report](https://data.nass.usda.gov/sites/default/files/Statistics_by_State/Kansas/Publications/Crop_Progress_and_Condition/2011/wkly0710.pdf)
and [2015 report](https://data.nass.usda.gov/sites/default/files/Statistics_by_State/Kansas/Publications/Crop_Progress_and_Condition/2015/wkly0713.pdf),
page 2, Crop Progress by District. The 2011 table has **12** columns: the first
nine are districts, the tenth is the current state value, and the final two
are state comparisons for the prior week and prior year. The converter never
emits those comparison values as current observations. The 2015 table has
ten columns. `Corn Silked` and `Corn Silking` map to the existing `corn/silking`
evidence stage under this explicit source review.

The accepted geographies are `US-KS-ASD-30` for Southwest district and `US-KS`
for the state. No output is labeled as Gray County or as an individual field.
Each evidence row retains its crop year, week ending, publication date, source
URL, exact PDF digest and table/row/column locator.

## Reproduce the conversion

Use Python with the existing `pypdf==5.9.0` dependency. From repository root:

```sh
python safety-preview/crop-progress-legacy-evidence.py --test
python safety-preview/crop-progress-legacy-evidence.py --convert \
  /path/to/progress-history-audit.json \
  /path/to/progress-history-raw > /path/to/progress-legacy-evidence.json
```

The input directory must contain the pinned `2011.pdf` and `2015.pdf`. The
audit manifest must identify the expected official URLs and byte hashes. The
CLI has no candidate-only conversion mode: source bytes must be present.

The existing history workflow preserves its original quarantined candidate
JSON with `acceptedEvidenceRows=0`. A separate step creates the reviewed
regional output with eight accepted rows only after every conversion check
passes. Both products are retained in the workflow artifact. A failed
conversion emits no partial JSON. Artifacts remain temporary; download them
before their configured seven-day expiration if needed for later work.

## Limits and verification

Each crop/stage/geography series currently has only one observation per year
in this increment. It cannot yield a two-sided seasonal threshold bracket.
The output explicitly retains false flags for historical coverage, field
dates, measured height, observed obstruction, independent code review and
release approval. The converter checks schema validity using the existing
crop-progress evidence module and leaves its input candidate unchanged.

Regression fixtures cover the eight intended values and stage mapping,
exclusion of the two legacy comparison columns, altered review provenance,
wrong source identity/date/page, missing or duplicate reports, changed row
values/types, extra rows, inappropriate promotion flags and deterministic
output. The history job also runs the converter against the real pinned PDFs.
Check the exact commit's workflow before claiming hosted verification.

Next: add adjacent reviewed report dates within each year, preserving missing
observations and source-layout checks, before computing any regional timing
brackets. Terrain reference, field validation, authoritative raster
comparison, detailed crash/exposure evidence and independent release review
remain separate project gates. The public site and weekly crash refresh are
unchanged by this increment.
