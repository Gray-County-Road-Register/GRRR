# Highway work and crashes in Gray County

On the registry map, enable **Highway work history**, choose a route or project and open **Filter crashes by time**. In Road Safety, open **Filters → Highway work zones** or follow `safety/#work-zones`. Use a project link such as `safety/#work-zones/KA-6631-01` to go directly to that project. On a phone use **Done** to close the filters. The overlay is historical. Use [KanDrive](https://www.kandrive.gov/) for current conditions.

## What the counts mean

**Share during construction** divides distinct nearby crashes during the work by all nearby crashes in the selected comparison. Both counts use identical year, severity, time and distance filters. A crash must match the time and the geometry of the same project. Before one project and during another counts once, as during. Changing the marker selection does not change the denominator. No eligible incidents display a dash. Zero matches among eligible incidents display 0.0%.

- **Before + during** includes projects with an entire preceding window as long as the recorded work. Each project's first and last construction dates count. The prior window ends one day before work starts.
- **Before + during + after** also requires an equally long following window. The first day after work ends starts that period.
- **Custom month range** covers all selected calendar months on the same project lines, including dates without work. It uses projects with both actual dates within the crash record. This view keeps the road network fixed when changing months. Incomplete reporting can affect the latest year.
- Choose 50, 100, 250, 500 or 1,000 meters. The app uses the smallest qualifying distance band at the source point. The default is 100 m. The four six-hour blocks use KDOT's reported hour. Three mapped records have missing or unrecognized hours and contribute only to All hours.
- The KDOT work-zone indicator is independent. The optional full-year flag views retain year and severity filters but ignore the study window, time of day and distance. The comparison itself stays fixed. The heatmap, junctions and selected-road list follow the visible crashes.
- Distances use the source coordinates in a local horizontal approximation. The display rounds locations to 0.001°. A site can be near parallel roads, intersecting highways or several projects. A crash can be in one project's preceding window and another's project window. Do not sum project rows or treat before counts as an independent control group.
- Dates describe a project as a whole. Neither a geographic match nor a flag identifies a specific contractor, construction operation, occupied lane, crew presence or cause. The counts do not account for traffic volume, detours, season, late reports or calendar changes. They cannot establish an increase in crash risk.

## Reviewed evidence

The December 14 county snapshot has 1,007 mapped crashes. On December 16, 2026, the [state-system service](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Accidents_State/MapServer/0) returned 641 Gray County reports. Five were outside the existing road area. Every remaining point fit the county snapshot as a multiset of year, severity and rounded coordinates. Identical display rows are interchangeable. Linking uses no inferred nearest crash and adds no crash records. The initial state supplement was used while the combined service returned HTTP 503.

Of 636 mapped state reports, 19 had a work-zone flag. The [KDOT project service](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Projects_KHUB/MapServer/2) supplied 26 historical projects on US-50, US-56, K-23 and K-144. Twenty had usable dates and 19 also had a prior comparison window. Four lacked one actual date and two began before coverage. There were 27 project associations across 24 unique crashes. Four crashes also had a KDOT work-zone flag.

At the 100 m default on 19 projects with equal comparison periods, there were 24 unique crashes during a project and 16 during a prior period. One was in both groups, giving 24 of 39 (61.5%). Adding the equal post-project period gives 24 of 57 (42.1%). The two percentages answer different questions because the second has a longer observation period. Neither is an exposure-adjusted risk.

### US-50 east of Cimarron

KA-2383-01 has no recorded actual end in this snapshot. The KDOT line has a gap between measures 19.456 and 23.438. A purple line follows the registry's US-50 NG911 centerline across that gap. The same gap affects KA-4454-01 in 2017. That project's comparison uses only the supplied KDOT portions.

The Ford County engineer reported a [traffic shift by July 1, 2024](https://www.fordcounty.net/AgendaCenter/ViewFile/Minutes/_07012024-501#page=3), [Gray County paving on April 7, 2025](https://www.fordcounty.net/AgendaCenter/ViewFile/Minutes/_04072025-540#page=3) and [all four lanes open by July 7, 2025](https://www.fordcounty.net/AgendaCenter/ViewFile/Minutes/_07072025-549#page=3). The separate corridor screen counts 12 crashes within 100 m from July 1, 2024 through July 6, 2025. Eight were flagged. These bounds reflect reporting dates. They do not identify exact opening dates or show continuous restrictions.

A broader 2022–2025 view also shows 12 flags using whole years and rounded points. These are different groups. Neither corridor calculation contributes extra observations to the project overlap count.

## Refresh and validation

The weekly refresh requests local calendar fields and the system and work-zone indicators alongside the [county inventory](https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Accidents/FeatureServer/0). It never adds precise coordinates, crash identifiers or crash dates to the public records. Evidence is linked to the final display order. The comparison stores row indices, crash months, six-hour categories, distance bands and phase categories. Exact dates and times of crashes are excluded. Project dates and geometry are public KDOT attributes. The project query selects Gray route IDs beginning 035 and keeps only the four mapped state routes. Separate path parts are preserved. It ignores bid dates, scheduled dates and projects with no actual date.

Run `node --test safety-preview/*.test.mjs` from the root, then rebuild using the safety preview guide. Validate the generated map and both JSON files together. Inspect unexpected changes in project coverage, dates, route geometry or flags before updating the baseline. The build publishes a project summary for the registry and embeds the comparison in the offline safety map. No live location queries or individual crash lookups are needed by either overlay.

## Offline review

To create a portable copy from the built map, run `node safety-preview/offline-review.mjs ../GRRR-Highway-Work-Zones.html` from the repository root. Open it in a browser and select **Compare projects** to view a table of all included projects, ranked by the number of crashes during the project. Select a project to inspect its limits and switch between the available study periods, time blocks, distances and work-zone flags. The table uses all years and severities independent of the active map filters.
