# Automatic review of new GRRR observations

After the normal submission checks, GRRR can publish a routine report and its approximate pin immediately. A photo waits for separate approval in [Photos](https://gray-county-road-register.github.io/GRRR/moderator.html). A person still decides what to share on Facebook or send to the county.

## Which reports qualify

Use a standard observation type and leave the note blank, or use a matching phrase such as “Potholes” under road damage or “Road graded” under maintenance. The rule checks the whole note against the selected category and condition. It can normalize capitalization and a final period. It never extracts phrases from a longer note. The [versioned rules](../backend/migrations/20261219_grrr_automatic_review.sql) contain the full vocabulary.

- The date must be today or one of the previous six calendar days in Central time.
- The photo GPS, current location or manual pin must be within 35 meters of the chosen active road segment. GRRR projects the location onto that segment and rounds to three decimal places for the public map. A dashed pin shows that the location is approximate. Proximity alone cannot confirm which road the reporter was on at a crossing.
- Updates, other wording, flags, missing or mismatched coordinates, repeated photo digests and possible duplicates go to **Pending**. The duplicate check looks for the same road segment, category and observation date in pending or published records. Exact resubmissions still receive the existing duplicate response.
- Up to ten reports can publish automatically each UTC day. Later submissions go to moderators under the usual intake limits. Neither enabling nor resuming review changes existing records.

## Moderator checks

In **Published**, review the first and sixth automatic posts of each UTC day for wording, location and possible duplicates. The site marks these for a spot check. Use the normal correction process if needed. The private log keeps the initial decision and rule version. **Pending** shows the reason a submission needs review when available. An error during automatic review rolls publication back and keeps the submission for review.

Open **Photos** to check for faces, plates, addresses and other identifying details. Check that the picture supports the report. Rejecting a photo leaves the text in place. Correct the text separately if needed.

## Pause and restart

A database administrator can pause automatic publishing without closing intake or changing photo review.

```sql
update public.grrr_intake_control set auto_review_enabled=false where singleton;
```

Apply the migration with the switch off. Before replacing road data, pause and regenerate the road index from the reviewed map snapshot with `node backend/prepare-review-roads.mjs`. Apply the generated upserts to the registry database. Verify that every active segment has a matching line, and run the isolated PostgreSQL tests in the source check workflow. The tests use synthetic submissions and roll back. Never run the test fixtures against the live registry.

Check the public notice, published view, private permissions and match counts before enabling. The administrator can then set `auto_review_enabled=true` on the same singleton row. Watch the private log for errors and the sample labels in **Published**. Pause if any automatic post exposes information beyond the approved fields.
