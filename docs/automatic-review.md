# Automatic review of new GRRR observations

After the normal submission checks, GRRR can publish a routine report and its approximate pin immediately. Photos always require moderator review. If the text is already public, use **Approve photo** in [Photos](https://gray-county-road-register.github.io/GRRR/moderator.html). If both are pending, **Approve observation & photo** publishes them together. A person still decides what to share on Facebook or send to the county.

## Which reports qualify

Choose a standard observation and leave the note blank for the quickest report. GRRR also recognizes ordinary descriptions such as “There are several potholes in the road” and “The road is rough and washboarded.” When **Other** clearly describes a single category, GRRR can classify it. For example, “The culvert is plugged” becomes a drainage report.

The [text rules](../backend/migrations/20261219_grrr_text_analysis.sql) check the entire note against known wording and sentence patterns. One or two consistent statements can pass. GRRR publishes standardized wording without copying private details. The submitted wording stays in the private record. Questions, negation, conflicting categories, causes and additional details outside the recognized patterns go to a moderator. If the note mentions today, this morning or this afternoon, the observation date must be today.

- The date must be today or one of the previous six calendar days in Central time.
- The photo GPS, current location or manual pin must be within 35 meters of the chosen active road segment. GRRR projects the location onto that segment and rounds to three decimal places for the public map. A dashed pin shows that the location is approximate. Proximity alone cannot confirm which road the reporter was on at a crossing.
- Updates, other wording, flags, missing or mismatched coordinates, repeated photo digests and possible duplicates go to **Pending**. On the same road segment and observation date, the duplicate check compares categories and shared topics across both pending and published reports. A pipe complaint can match existing culvert work even when the categories differ. Exact resubmissions still receive the existing duplicate response.
- Up to ten reports can publish automatically each UTC day. Later submissions go to moderators under the usual intake limits. Neither enabling nor resuming review changes existing records.

## Moderator checks

In **Pending**, the editor can suggest a category, neutral wording or a published report to compare. Select **Find** to look for that report. Confirm that the location and issue match before merging. The suggestions leave the submitted text untouched. Older pending reports can display the same hints without a new publication decision.

In **Published**, review the first and sixth automatic posts of each UTC day for wording, location and possible duplicates. The site marks these for a spot check. Use the normal correction process if needed. The private log keeps the initial decision and rule version. **Pending** shows the reason a submission needs review when available. An error during automatic review rolls publication back and keeps the submission for review.

Open **Photos** to check for faces, plates, addresses and other identifying details. Check that the picture supports the report. Rejecting a photo leaves the text in place. Correct the text separately if needed.

## Pause and restart

A database administrator can pause automatic publishing without closing intake or changing photo review.

```sql
update public.grrr_intake_control set auto_review_enabled=false where singleton;
```

Apply the migration with the switch off. Before replacing road data, pause and regenerate the road index from the reviewed map snapshot with `node backend/prepare-review-roads.mjs`. Apply the generated upserts to the registry database. Verify that every active segment has a matching line, and run the isolated PostgreSQL tests in the source check workflow. The tests use synthetic submissions and roll back. Never run the test fixtures against the live registry.

Check the public notice, published view, private permissions and match counts before enabling. The administrator can then set `auto_review_enabled=true` on the same singleton row. Watch the private log for errors and the sample labels in **Published**. Pause if any automatic post exposes information beyond the approved fields.
