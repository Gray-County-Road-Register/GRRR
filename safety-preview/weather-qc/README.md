# Offline GHCN-Daily precipitation QC preflight

Scope: #56 WP6; native fixed-width NOAA GHCN-Daily v3.35 only, not CSV or CDO export. [Native codebook](https://www.ncei.noaa.gov/pub/data/ghcn/daily/readme.txt). No acquisition, data, event joins, or public outputs in this change.

```sh
rustc --edition=2021 --test safety-preview/weather-qc/ghcn_daily.rs -o /tmp/grrr-weather-tests
/tmp/grrr-weather-tests
rustc --edition=2021 -O safety-preview/weather-qc/ghcn_daily.rs -o /tmp/grrr-weather-qc
# Only after authorized local source staging and checksum verification:
# /tmp/grrr-weather-qc USC00141522 /private/staging/USC00141522.dly > /private/staging/cimarron-qc.csv
```

The executable inventories calendar days for PRCP and MDPR/DAPR/DWPR by station and year (2008–2025). Missing entire month records count as absent days; calendar padding does not. Raw native integers and all flags stay in the parser's in-memory rows. Each output row has mutually exclusive diagnostic buckets; the order of precedence is explicit in the source. Blank Q is not proof of accuracy. Source flags are retained, not interpreted as independent sources. The case-sensitive source-code marginal columns count every calendar slot independently of the exclusive diagnostic buckets, including QC failures and missing-presumed-zero records; each set of counts sums to the same denominator. Native source `S` (synoptic-derived daily summary) is separated from otherwise eligible numeric candidates because NOAA warns of precipitation differences. Unknown nonblank source codes are withheld from candidate classifications. Neither source counts nor these candidate diagnostics establish qualified wet/dry observations. Positive companion records are **not** distributed across days, and candidate zeros/positives are not qualified wet/dry observations. Partial precipitation periods, trace, occurrence without a quantified amount, no-source and missing-presumed-zero are separate. Unknown measurement flags are conservative. The fixtures are synthetic; the 22/6/3 pattern reproduces counts from the prior January 2008 spot-check, not an independently acquired station record.

Before actual covariate qualification: stage and hash both source station files and codebook in private scratch, check station history and location, compare native and station CSV values/flags and observation-time coverage, reconcile multiday accumulation windows across months/years, count overlapping measurement/quality flag combinations and date-specific source changes, and independently review the entire parser and temporal assignment. No dates may be joined to crashes from these diagnostic counts. Traffic exposure, release, GIS and field holds remain unchanged. No network access, external dependencies, terrain computations, deployment, or intake modification is needed for the synthetic tests.
